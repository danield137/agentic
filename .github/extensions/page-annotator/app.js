const byId = (id) => document.getElementById(id);
const svg = byId("drawing");
let state;
let draft;
let drawing = true;
let busy = false;
let failed = false;

async function request(path, body) {
    const response = await fetch(path, body ? {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    } : {});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
}

function showError(error) {
    failed = true;
    byId("error").textContent = error.message;
    byId("error").hidden = false;
    byId("status").textContent = "Not saved. Reload saved marks to recover before editing.";
    updateControls();
}

function updateControls() {
    byId("draw").disabled = !state || busy || failed || Boolean(draft);
    byId("interact").disabled = !state || busy || Boolean(draft);
    byId("undo").disabled = !state?.strokes.length || busy || failed || Boolean(draft);
    byId("reload").disabled = busy || Boolean(draft);
    svg.style.pointerEvents = drawing && !busy && !failed ? "auto" : "none";
}

function renderStroke(stroke) {
    const line = document.createElementNS(svg.namespaceURI, "polyline");
    line.setAttribute("points", stroke.points.map((point) => point.join(",")).join(" "));
    svg.append(line);
    return line;
}

function render() {
    svg.replaceChildren();
    state.strokes.forEach(renderStroke);
    byId("status").textContent = `${state.strokes.length} saved marks. ${state.viewport.width} x ${state.viewport.height} CSS pixels.`;
    updateControls();
}

async function reload() {
    busy = true;
    updateControls();
    try {
        state = await request("state");
        failed = false;
        byId("error").hidden = true;
        byId("page-url").textContent = state.pageUrl;
        byId("viewport").style.width = `${state.viewport.width}px`;
        byId("viewport").style.height = `${state.viewport.height}px`;
        svg.setAttribute("viewBox", `0 0 ${state.viewport.width} ${state.viewport.height}`);
        if (!byId("preview").src) byId("preview").src = state.pageUrl;
        render();
    } catch (error) { showError(error); }
    finally { busy = false; updateControls(); }
}

async function save(strokes) {
    busy = true;
    byId("status").textContent = "Saving...";
    updateControls();
    try {
        state = await request("strokes", { revision: state.revision, strokes });
        render();
    } catch (error) { showError(error); }
    finally { busy = false; updateControls(); }
}

function setMode(draw) {
    drawing = draw;
    svg.classList.toggle("interacting", !draw);
    byId("draw").setAttribute("aria-pressed", String(draw));
    byId("interact").setAttribute("aria-pressed", String(!draw));
    byId("preview").inert = draw;
    updateControls();
}

function point(event) {
    const rect = svg.getBoundingClientRect();
    return [
        Math.max(0, Math.min(state.viewport.width, event.clientX - rect.left)),
        Math.max(0, Math.min(state.viewport.height, event.clientY - rect.top)),
    ].map((value) => Math.round(value * 10) / 10);
}

svg.addEventListener("pointerdown", (event) => {
    if (!drawing || busy || failed || draft || event.button !== 0) return;
    event.preventDefault();
    svg.setPointerCapture(event.pointerId);
    draft = { id: crypto.randomUUID(), points: [point(event)], pointerId: event.pointerId };
    renderStroke(draft);
    updateControls();
});

svg.addEventListener("pointermove", (event) => {
    if (!draft || draft.pointerId !== event.pointerId || draft.points.length >= 5000) return;
    draft.points.push(point(event));
    svg.lastElementChild.setAttribute("points", draft.points.map((p) => p.join(",")).join(" "));
});

svg.addEventListener("pointerup", (event) => {
    if (!draft || draft.pointerId !== event.pointerId) return;
    if (draft.points.length < 5000) draft.points.push(point(event));
    const stroke = { id: draft.id, points: draft.points };
    draft = null;
    save([...state.strokes, stroke]);
});

function cancelStroke() {
    if (!draft) return;
    draft = null;
    render();
}

svg.addEventListener("pointercancel", cancelStroke);
svg.addEventListener("lostpointercapture", cancelStroke);
byId("draw").addEventListener("click", () => setMode(true));
byId("interact").addEventListener("click", () => setMode(false));
byId("undo").addEventListener("click", () => save(state.strokes.slice(0, -1)));
byId("reload").addEventListener("click", reload);
setMode(true);
reload();
