import { adrPath, backlogTasks, parseBacklog } from "./backlog.mjs";

export const canvasVersion = "0.1.0+20261127.1145";
const phaseNames = { current: "Current", next: "Next", future: "Future", done: "Past milestone" };
const statusNames = { planned: "Planned", done: "Done", skipped: "Skipped" };
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escape(text) {
    return text.replace(/[&<>"']/g, (character) => entities[character]);
}

function selectedUrl(path, selection, details, live = false) {
    const query = new URLSearchParams();
    if (selection) query.set("file", selection);
    if (live || details) query.set("view", live ? "live" : "details");
    return query.size ? `${path}?${escape(query.toString())}` : path;
}

function renderLink(label, destination) {
    const safeLabel = escape(label);
    const safeDestination = escape(destination);
    if (!/^https?:\/\/\S+$/i.test(destination)) {
        return `${safeLabel} <code>${safeDestination}</code>`;
    }
    return `<a href="${safeDestination}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`;
}

function inline(text) {
    let html = "";
    let index = 0;
    for (const match of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\n]+)\)/g)) {
        const [, code, bold, label, destination] = match;
        html += escape(text.slice(index, match.index));
        if (code) html += `<code>${escape(code)}</code>`;
        else if (bold) html += `<strong>${escape(bold)}</strong>`;
        else html += renderLink(label, destination);
        index = match.index + match[0].length;
    }
    return html + escape(text.slice(index));
}

function renderText(lines) {
    return lines.join("\n").trim().split(/\n\s*\n/).filter(Boolean).map((block) => {
        const rows = block.split("\n");
        if (rows.every((row) => /^[-*] /.test(row.trim()))) {
            return `<ul>${rows.map((row) => `<li>${inline(row.trim().slice(2))}</li>`).join("")}</ul>`;
        }
        return `<p>${inline(rows.join(" "))}</p>`;
    }).join("");
}

function renderAreas(body) {
    const rows = body.flatMap((line) => {
        const match = line.match(/^\|\s*`([A-Z_]+)`\s*\|\s*([^|]+?)\s*\|\s*$/);
        return match ? [`<dt><code>${escape(match[1])}</code></dt><dd>${inline(match[2])}</dd>`] : [];
    });
    return rows.length ? `<dl class="areas">${rows.join("")}</dl>` : renderText(body);
}

function renderGuidance({ title, body }) {
    const areaTable = title === "Task areas";
    return `<details class="guidance"${areaTable ? "" : " open"}>
        <summary>${escape(title)}</summary>
        <div class="detail-body">${areaTable ? renderAreas(body) : renderText(body)}</div>
    </details>`;
}

function badge(status) {
    return `<span class="badge ${status}">${statusNames[status]}</span>`;
}

function indexTasks(doc, route, selection, details) {
    const tasks = backlogTasks(doc);
    const byId = new Map(), requiredBy = new Map();
    for (const task of tasks) byId.set(task.id, byId.has(task.id) ? null : task);
    for (const task of tasks) {
        if (byId.get(task.id) !== task) continue;
        for (const predecessor of task.dependsOn) {
            if (predecessor === task.id || !byId.get(predecessor)) continue;
            if (!requiredBy.has(predecessor)) requiredBy.set(predecessor, []);
            requiredBy.get(predecessor).push(task.id);
        }
    }
    return { byId, requiredBy, route, selection, details };
}

function taskLink(id, sourceId, byId) {
    const label = `<code>${escape(id)}</code>`;
    if (!byId.has(id)) return `${label} (not found)`;
    if (!byId.get(id)) return `${label} (duplicate ID)`;
    if (id === sourceId) return `${label} (same task)`;
    return `<a href="#task-${id}">${label}</a>`;
}

function renderReferences(task, { byId, requiredBy, route, selection, details }) {
    const links = (ids) => ids.map((id) => taskLink(id, task.id, byId));
    const adrs = task.adrs.map(({ label, destination }) =>
        adrPath(destination) ? `<a href="${selectedUrl(`${route}/adr/${encodeURIComponent(destination)}`, selection, details)}">${escape(label)}</a>`
            : `${escape(label)} (not a relative Markdown link)`);
    const rows = [
        ["Depends on", links(task.dependsOn)],
        ["Required by", links(requiredBy.get(task.id) ?? [])],
        ["ADR", adrs],
    ];
    return rows.filter(([, refs]) => refs.length).map(([label, refs]) =>
        `<p class="references"><strong>${label}:</strong> ${refs.join(", ")}</p>`).join("");
}

function renderTask(task, index) {
    const notes = task.notes.map((note) => `<p class="note"><strong>Note:</strong> ${inline(note)}</p>`).join("");
    const anchor = index.byId.get(task.id) === task ? ` id="task-${task.id}" tabindex="-1"` : "";
    return `<li class="task"${anchor}>
        <div class="task-meta"><code>${escape(task.id)}</code>${badge(task.status)}</div>
        <p class="task-title">${inline(task.title)}</p>${notes}${renderReferences(task, index)}
    </li>`;
}

function milestoneCount(tasks) {
    const done = tasks.filter((task) => task.status === "done").length;
    const skipped = tasks.filter((task) => task.status === "skipped").length;
    return `${done} of ${tasks.length} done${skipped ? ` &middot; ${skipped} skipped` : ""}`;
}

function renderMilestone(milestone, index) {
    const { id, phase, status, tasks, title } = milestone;
    return `<section class="milestone ${phase}">
        <div class="milestone-meta"><span class="phase">${phaseNames[phase]}</span>${badge(status)}</div>
        <h2><code>${escape(id)}</code> ${inline(title)}</h2>
        ${tasks.length ? `<p class="count">${milestoneCount(tasks)}</p><ul class="tasks">${tasks.map((task) => renderTask(task, index)).join("")}</ul>` :
            '<p class="count">No tasks listed.</p>'}
    </section>`;
}

function renderBacklog(doc, source, route, selection, details) {
    const hasMilestones = doc.active.length + doc.archive.length > 0;
    const index = indexTasks(doc, route, selection, details);
    return `${renderText(doc.intro)}
        ${doc.sections.map(renderGuidance).join("")}
        ${doc.active.map((item) => renderMilestone(item, index)).join("")}
        ${doc.archive.length ? `<details class="archive"><summary>Archive <span class="count">(${doc.archive.length})</span></summary>
            <div class="detail-body">${renderText(doc.archiveIntro)}${doc.archive.map((item) => renderMilestone(item, index)).join("")}</div>
        </details>` : ""}
        ${hasMilestones ? "" : '<p class="notice">No milestones in the current backlog format. The original file is shown below.</p>'}
        <details class="source" id="backlog-source"${hasMilestones ? "" : " open"}>
            <summary>Original Markdown</summary><pre>${escape(source)}</pre>
        </details>`;
}

function renderDocument(route, title, body, {
    interactive = false, embedded = false, liveScript = false, pane = false, transparent = false,
} = {}) {
    return `<!doctype html>
<html lang="en"${transparent ? ' class="live-transparent"' : ""}>
<head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escape(title)}</title><link rel="stylesheet" href="${route}/backlog.css">
    ${interactive ? `<script defer src="${route}/canvas.js"></script>` : ""}
    ${liveScript ? `<script defer src="${route}/live.js"></script>` : ""}
</head>
<body>
<main${pane ? ' class="live-pane"' : embedded ? ' class="backlog-ui-shell"' : ""}>
    ${body}
    ${pane ? "" : `<footer>Backlog Canvas ${canvasVersion}</footer>`}
</main>
</body>
</html>`;
}

function renderFilePicker(route, { backlog, selection, live }) {
    return `<details class="file-picker"${backlog ? "" : " open"}>
        <summary>Change file</summary>
        <form class="detail-body" action="${route}" method="get">
            ${live ? '<input type="hidden" name="view" value="live">' : ""}
            <div class="file-row">
                <label for="backlog-file">Project-relative Markdown path
                    <input id="backlog-file" name="file" value="${escape(selection || backlog?.name || "")}"
                        placeholder="docs/backlog.md" autocomplete="off" spellcheck="false" required>
                </label>
                <button class="refresh" type="submit">Open file</button>
            </div>
            ${selection ? `<a class="file-reset" href="${selectedUrl(route, "", false, live)}">Use auto-detected file</a>` : ""}
        </form>
    </details>`;
}

function renderLive(liveUrl, completionUrl, live, progressUrl) {
    if (!liveUrl) return live ? '<p class="notice">Select a workspace backlog to see Live work.</p>' : "";
    if (!live) return `<section id="completion-reports" class="live-panel" aria-label="Completion reports"
        data-live-url="${escape(liveUrl)}" data-live-mode="completed" hidden>
        <h2>Completion reports</h2><p data-live-feedback role="status"></p><ul class="live-rows" data-live-rows></ul>
    </section>`;
    const progress = progressUrl ? `<p class="count" data-progress-url="${escape(progressUrl)}" data-compact-progress hidden>
        <strong>Session progress:</strong> <span data-progress-summary role="status"></span> &middot;
        <span data-progress-detail></span></p>` : "";
    const completion = progressUrl ? `<details class="live-detail" data-live-completed>
        <summary>Completed (0)</summary><p data-live-completed-empty>No completed reports for this backlog.</p>
        <ul class="live-rows" data-live-completed-rows></ul></details>` : "";
    return `<section class="live-panel" aria-label="Live work" data-live-url="${escape(liveUrl)}" data-live-mode="active">
        ${progress}
        <h2>Live work</h2>
        <p class="count">Active and paused reports for this backlog.</p>
        <details class="live-rules" data-live-rules hidden><summary>Backlog rules</summary><ul></ul></details>
        ${completionUrl
        ? `<a data-completion-link href="${completionUrl}#completion-reports" hidden>Completion reports in Backlog details</a>`
        : progressUrl ? "" : '<p class="count" data-completion-link hidden>Completed reports are in Backlog details above the tabs.</p>'}
        <p data-live-feedback role="status">Loading Live work...</p>
        <ul class="live-rows" data-live-rows></ul>
        ${completion}
    </section>`;
}

export function renderLivePanel(route, liveUrl, progressUrl) {
    return renderDocument(route, "Live work", renderLive(liveUrl, null, true, progressUrl), {
        interactive: Boolean(progressUrl), liveScript: true, pane: true, transparent: Boolean(progressUrl),
    });
}

export function renderPage(route, {
    backlog, error, notice, selection = "", uiUrl, uiLive = false,
    liveUrl, details = false, live = false,
}) {
    const doc = backlog && parseBacklog(backlog.source);
    const embedded = Boolean(uiUrl && !details && (!live || uiLive));
    const standaloneLive = live && !embedded;
    const completions = !embedded && renderLive(liveUrl, selectedUrl(route, selection, true), standaloneLive);
    const body = standaloneLive ? completions
        : embedded ? `<iframe class="backlog-ui-frame" title="Backlog workspace" src="${escape(uiUrl)}"></iframe>`
        : doc ? renderBacklog(doc, backlog.source, route, selection, details)
        : error ? `<p class="notice" role="alert">${escape(error)}</p>`
        : '<div class="notice"><h2>No backlog found</h2><p>Use Change file to choose a project Markdown file. By default, the canvas looks for <code>backlog.md</code> in the project root or <code>docs/</code>.</p></div>';
    const sourceUrl = embedded || standaloneLive ? `${selectedUrl(route, selection, true)}#backlog-source` : "#backlog-source";
    const sourceLink = backlog
        ? `<a href="${sourceUrl}" title="View Markdown source" aria-label="View source: ${escape(backlog.name)}"><code>${escape(backlog.name)}</code></a> <span class="separation">&middot;</span> `
        : "";
    const viewLink = uiUrl && !standaloneLive
        ? `<a class="refresh" href="${selectedUrl(route, selection, embedded)}">${embedded ? "Backlog details" : "Open backlog UI"}</a>`
        : "";
    const tabs = uiLive ? "" : `<nav class="backlog-tabs" aria-label="Backlog views">
        <a href="${selectedUrl(route, selection, details)}"${live ? "" : ' aria-current="page"'}>Backlog</a>
        <a href="${selectedUrl(route, selection, false, true)}"${live ? ' aria-current="page"' : ""}>Live</a>
    </nav>`;
    return renderDocument(route, "Backlog", `
    <header class="page-header">
        <p class="kicker">PROJECT BACKLOG</p>
        <h1>${inline(doc?.title ?? "Backlog")}</h1>
        <div class="toolbar">
            <span>${sourceLink}${embedded ? "Backlog" : standaloneLive ? "Live" : "Read-only"}</span>
            <div class="toolbar-actions">
                ${viewLink}
                <a class="refresh" href="${selectedUrl(route, selection, details, live)}">Refresh</a>
            </div>
        </div>
        ${renderFilePicker(route, { backlog, selection, live })}
    </header>
    ${tabs}
    <section class="progress" aria-labelledby="progress-heading" data-progress-url="${route}/progress">
        <h2 id="progress-heading">Session progress</h2>
        <p data-progress-summary role="status">Loading session progress...</p>
        <p data-progress-detail class="count"></p>
    </section>
    ${notice && !live ? `<p class="notice" role="alert">${escape(notice)}</p>` : ""}
    ${body}${!standaloneLive && !embedded ? completions : ""}`, { interactive: true, embedded, liveScript: Boolean(liveUrl && !embedded) });
}

export function renderAdrPage(route, { label, file, error, selection = "", details = false }) {
    return renderDocument(route, label, `
    <header class="page-header">
        <p class="kicker">ARCHITECTURE DECISION RECORD</p>
        <h1>${escape(label)}</h1>
        <div class="toolbar">
            <span>${file ? `<code>${escape(file.name)}</code>` : "Read-only"}</span>
            <a class="refresh" href="${selectedUrl(route, selection, details)}">Back to backlog</a>
        </div>
    </header>
    ${file ? `<pre class="adr-source">${escape(file.source)}</pre>` : `<p class="notice" role="alert">${escape(error)}</p>`}`);
}
