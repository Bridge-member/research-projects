/* ============================================================================
   Research Projects — hierarchy map
   Live-fetches a public Google Sheet (CSV). Renders one project at a time as
   a column-per-category tree with bezier connector lines. Child categories
   (Sub-questions, Outcomes) stack below their parent in the same column.
   Normal vertical scroll — no pan/zoom transform.
   ========================================================================== */

/* ---- 1. CONFIG --------------------------------------------------------- */
const SHEET_ID = "1ND2pmW1kVnz1hYwR6JuT7xRTkFYKxcxJVRKFZvFxv8k";
const GID = "0";
const CSV_URL =
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${GID}`;
const SHEET_VIEW_URL =
  `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit?gid=${GID}`;

const PALETTE = ["#2563eb", "#0891b2", "#7c3aed", "#db2777",
                 "#ea580c", "#16a34a", "#ca8a04", "#0d9488"];

const CHILD_OF = {
  "sub-questions": "research questions",
  "subquestions":  "research questions",
  "outcomes":      "objectives",
};

/* ---- 2. DOM handles ---------------------------------------------------- */
const board         = document.getElementById("board");
const overlay       = document.getElementById("overlay");
const overlayText   = document.getElementById("overlayText");
const statusEl      = document.getElementById("status");
const projectSelect = document.getElementById("projectSelect");

document.getElementById("sheetLink").href = SHEET_VIEW_URL;

/* ---- 3. CSV parser ------------------------------------------------------ */
function parseCSV(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else if (c === "\r") { /* ignore */ }
      else field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function splitItems(cell) {
  return (cell || "").split("\n").map(s => s.trim()).filter(s => s.length > 0);
}

function rowsToProjects(rows) {
  if (!rows.length) return [];
  const headers = rows[0].map(h => h.trim());
  const projects = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const title = (cells[0] || "").trim();
    if (!title) continue;
    const branches = {};
    for (let c = 1; c < headers.length; c++) {
      const items = splitItems(cells[c]);
      if (items.length) branches[headers[c]] = items;
    }
    projects.push({ title, branches });
  }
  return projects;
}

/* ---- 4. Organize categories -------------------------------------------- */
function organize(branches) {
  const cats = Object.keys(branches);
  const present = new Set(cats.map(c => c.toLowerCase()));
  const childrenOf = {};
  const topLevel = [];
  cats.forEach(cat => {
    const parentKey = CHILD_OF[cat.toLowerCase()];
    if (parentKey && present.has(parentKey)) {
      const parentCat = cats.find(c => c.toLowerCase() === parentKey);
      (childrenOf[parentCat] ||= []).push(cat);
    } else {
      topLevel.push(cat);
    }
  });
  return { topLevel, childrenOf };
}

/* ---- 5. Rendering ------------------------------------------------------ */
let allProjects = [];

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function makeCard(name, items, color, isSub) {
  const el = document.createElement("div");
  el.className = "card" + (isSub ? " sub" : "");
  el.style.setProperty("--accent", color);
  const bullets = items.map(t => `<li>${esc(t)}</li>`).join("");
  el.innerHTML =
    `<div class="card-title"><span>${esc(name)}</span></div>` +
    `<ul>${bullets}</ul>`;
  return el;
}

/* Position of el relative to ancestor (both in normal document flow). */
function relPos(el, ancestor) {
  let top = 0, left = 0;
  let cur = el;
  while (cur && cur !== ancestor) {
    top  += cur.offsetTop;
    left += cur.offsetLeft;
    cur   = cur.offsetParent;
  }
  return { top, left, width: el.offsetWidth, height: el.offsetHeight };
}

function drawConnectors(projEl, titleEl, topLevel, cardMap) {
  const svg = projEl.querySelector(".connectors");
  svg.innerHTML = "";

  const pw = projEl.offsetWidth;
  const ph = projEl.offsetHeight;
  svg.setAttribute("viewBox", `0 0 ${pw} ${ph}`);
  svg.setAttribute("width", pw);
  svg.setAttribute("height", ph);

  const ns = "http://www.w3.org/2000/svg";

  function curve(from, to, color, dashed) {
    const path = document.createElementNS(ns, "path");
    const my = (from.y + to.y) / 2;
    path.setAttribute("d",
      `M ${from.x} ${from.y} C ${from.x} ${my}, ${to.x} ${my}, ${to.x} ${to.y}`);
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-opacity", dashed ? "0.55" : "0.4");
    path.setAttribute("fill", "none");
    if (dashed) path.setAttribute("stroke-dasharray", "5 4");
    svg.appendChild(path);
  }

  const tr = relPos(titleEl, projEl);
  const titleBottom = { x: tr.left + tr.width / 2, y: tr.top + tr.height };

  topLevel.forEach(cat => {
    const { cardEl, childEls, color } = cardMap.get(cat);
    const cr = relPos(cardEl, projEl);
    const cardTop    = { x: cr.left + cr.width / 2, y: cr.top };
    const cardBottom = { x: cr.left + cr.width / 2, y: cr.top + cr.height };

    curve(titleBottom, cardTop, color, false);

    childEls.forEach(childEl => {
      const xr = relPos(childEl, projEl);
      curve(cardBottom, { x: xr.left + xr.width / 2, y: xr.top }, color, true);
    });
  });
}

/* Build a single project block. `fixedCols` gives each column a fixed width
   (used on the pan/zoom canvas so projects don't stretch); otherwise columns
   share the available width via 1fr. Returns the element + a redraw fn. */
function buildProject(proj, fixedCols) {
  const { topLevel, childrenOf } = organize(proj.branches);

  const projEl = document.createElement("div");
  projEl.className = "project" + (fixedCols ? " project--fixed" : "");

  const titleEl = document.createElement("div");
  titleEl.className = "proj-title";
  titleEl.innerHTML = `<h2>${esc(proj.title)}</h2>`;
  projEl.appendChild(titleEl);

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "connectors");
  projEl.appendChild(svg);

  const colsEl = document.createElement("div");
  colsEl.className = "columns";
  colsEl.style.gridTemplateColumns =
    `repeat(${topLevel.length}, ${fixedCols ? "300px" : "1fr"})`;

  const cardMap = new Map();

  topLevel.forEach((cat, ci) => {
    const color = PALETTE[ci % PALETTE.length];
    const colEl = document.createElement("div");
    colEl.className = "col";

    const cardEl = makeCard(cat, proj.branches[cat], color, false);
    colEl.appendChild(cardEl);

    const childEls = [];
    (childrenOf[cat] || []).forEach(childCat => {
      const childEl = makeCard(childCat, proj.branches[childCat], color, true);
      colEl.appendChild(childEl);
      childEls.push(childEl);
    });

    cardMap.set(cat, { cardEl, childEls, color });
    colsEl.appendChild(colEl);
  });

  projEl.appendChild(colsEl);

  const redraw = () => drawConnectors(projEl, titleEl, topLevel, cardMap);
  return { projEl, redraw };
}

/* state shared by both render modes */
let mode = "scroll";          // "scroll" | "canvas"
let redrawFns = [];           // connector redraw callbacks for current view
let canvasEl = null;          // the pan/zoom layer (canvas mode only)

function clearBoard() {
  Array.from(board.children).forEach(ch => { if (ch !== overlay) ch.remove(); });
  redrawFns = [];
  canvasEl = null;
}

/* SCROLL MODE — one project, normal vertical scroll. */
function renderScroll(proj) {
  mode = "scroll";
  board.classList.remove("canvas-mode");
  clearBoard();
  const { projEl, redraw } = buildProject(proj, false);
  board.appendChild(projEl);
  redrawFns.push(redraw);
  requestAnimationFrame(redraw);
}

/* CANVAS MODE — all projects on a pannable / zoomable board. */
function renderCanvas(projects) {
  mode = "canvas";
  board.classList.add("canvas-mode");
  clearBoard();

  canvasEl = document.createElement("div");
  canvasEl.className = "canvas";

  projects.forEach(proj => {
    const { projEl, redraw } = buildProject(proj, true);
    canvasEl.appendChild(projEl);
    redrawFns.push(redraw);
  });

  board.appendChild(canvasEl);

  /* draw connectors, then fit everything into view */
  requestAnimationFrame(() => {
    redrawFns.forEach(fn => fn());
    fitView();
  });
}

/* Redraw connectors on resize. */
window.addEventListener("resize", () => {
  requestAnimationFrame(() => redrawFns.forEach(fn => fn()));
});

/* ---- 5b. Pan & zoom (canvas mode) -------------------------------------- */
const view = { x: 0, y: 0, scale: 1 };
const MIN_SCALE = 0.08, MAX_SCALE = 2;

function applyView() {
  if (canvasEl) {
    canvasEl.style.transform =
      `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  }
}

function fitView() {
  if (!canvasEl) return;
  const vw = board.clientWidth, vh = board.clientHeight;
  const cw = canvasEl.scrollWidth, ch = canvasEl.scrollHeight;
  const scale = Math.min(vw / cw, vh / ch) * 0.92;
  view.scale = Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE);
  view.x = (vw - cw * view.scale) / 2;
  view.y = (vh - ch * view.scale) / 2;
  applyView();
}

function zoomAt(px, py, factor) {
  const ns = Math.min(Math.max(view.scale * factor, MIN_SCALE), MAX_SCALE);
  view.x = px - (px - view.x) * (ns / view.scale);
  view.y = py - (py - view.y) * (ns / view.scale);
  view.scale = ns;
  applyView();
}

/* drag to pan */
let dragging = false, lastX = 0, lastY = 0;
board.addEventListener("pointerdown", e => {
  if (mode !== "canvas") return;
  // dragging on a card selects its text; everywhere else pans
  if (e.target.closest(".card")) return;
  e.preventDefault();
  dragging = true; lastX = e.clientX; lastY = e.clientY;
  board.classList.add("grabbing");
  board.setPointerCapture(e.pointerId);
});
board.addEventListener("pointermove", e => {
  if (!dragging) return;
  view.x += e.clientX - lastX;
  view.y += e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  applyView();
});
function endDrag() { dragging = false; board.classList.remove("grabbing"); }
board.addEventListener("pointerup", endDrag);
board.addEventListener("pointercancel", endDrag);

/* scroll to zoom (canvas mode only) */
board.addEventListener("wheel", e => {
  if (mode !== "canvas") return;
  e.preventDefault();
  const rect = board.getBoundingClientRect();
  const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
  zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
}, { passive: false });

document.getElementById("zoomIn").onclick  = () =>
  zoomAt(board.clientWidth / 2, board.clientHeight / 2, 1.2);
document.getElementById("zoomOut").onclick = () =>
  zoomAt(board.clientWidth / 2, board.clientHeight / 2, 1 / 1.2);
document.getElementById("fitView").onclick = fitView;

/* ---- 6. Project picker ------------------------------------------------- */
function buildProjectMenu(projects) {
  projectSelect.innerHTML = "";
  projects.forEach((p, i) => {
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = p.title;
    projectSelect.appendChild(opt);
  });
  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = "All projects";
  projectSelect.appendChild(allOpt);

  const entIdx = projects.findIndex(p => /entrepreneur/i.test(p.title));
  projectSelect.value = entIdx >= 0 ? String(entIdx) : "0";
}

function renderSelection() {
  const v = projectSelect.value;
  if (v === "all") {
    renderCanvas(allProjects);
  } else {
    renderScroll(allProjects[Number(v)]);
    board.scrollTop = 0;
  }
}

projectSelect.addEventListener("change", renderSelection);

/* ---- 7. Load data ------------------------------------------------------ */
function setStatus(text, cls) {
  statusEl.textContent = text;
  statusEl.className = "status" + (cls ? " " + cls : "");
}

async function load() {
  overlay.classList.remove("hidden");
  overlayText.textContent = "Loading research data…";
  setStatus("Loading…");
  try {
    const res = await fetch(CSV_URL + "&_=" + Date.now());
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    const projects = rowsToProjects(parseCSV(text));
    if (!projects.length) throw new Error("No projects found in the sheet.");
    allProjects = projects;
    buildProjectMenu(projects);
    renderSelection();
    overlay.classList.add("hidden");
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    setStatus("Updated " + now, "ok");
  } catch (err) {
    overlayText.innerHTML =
      `Couldn't load the sheet.<br><small>${esc(String(err.message || err))}</small>` +
      `<br><br>Make sure the sheet is shared as "Anyone with the link can view".`;
    setStatus("Load failed", "error");
  }
}

document.getElementById("refresh").onclick = load;
load();
