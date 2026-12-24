function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

const groupNames = { quality: "Quality gate", protocol: "Work protocol", response: "Response format" };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });

function time(at) {
    const node = element("time", dateFormat.format(new Date(at)));
    node.dateTime = at;
    return node;
}

// Shows a title's [Tags] in color and its `code` as code.
function titleHeading(title) {
    const [, tags = "", text] = title.match(/^(\[[^\]]+\]\s+)?(.*)$/s);
    const parts = text.split("`");
    const node = element("h3");
    if (tags) node.append(element("span", tags, "live-tags"));
    node.append(...(parts.length % 2 ? parts.map((part, index) => index % 2 ? element("code", part) : part) : [text]));
    return node;
}

function detail(label, key, content) {
    const node = element("details", undefined, "live-detail");
    node.dataset.detail = key;
    node.append(element("summary", label), content);
    return node;
}

function controlIcon(icon) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", {
        pause: "M5 3.5v9 M11 3.5v9",
        play: "M5 3l7 5-7 5z",
        wait: "M8 2a6 6 0 0 1 6 6",
    }[icon]);
    path.setAttribute("fill", icon === "play" ? "currentColor" : "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-linecap", "round");
    svg.append(path);
    return svg;
}

function controlButton(row, request) {
    const button = element("button", undefined, "live-toggle");
    button.type = "button";
    const state = {
        active: ["pause", "Pause work", "pause"],
        paused: ["play", "Resume work", "resume"],
        pausing: ["wait", "Waiting for agent to confirm pause"],
        resuming: ["wait", "Waiting for agent to confirm resume"],
    }[row.state];
    function show(icon, label, action) {
        button.title = label;
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-busy", String(!action));
        button.setAttribute("aria-disabled", String(!action));
        button.replaceChildren(controlIcon(icon));
    }
    show(...state);
    button.addEventListener("click", async () => {
        if (button.getAttribute("aria-disabled") === "true") return;
        show("wait", `Requesting ${state[2]}`);
        if (!await request({ id: row.id, revision: row.revision, action: state[2] })) show(...state);
    });
    return button;
}

function statusStrip(row, request) {
    const update = row.updates.at(-1);
    const strip = element("div", undefined, "live-strip");
    strip.dataset.state = row.state;
    const text = element("p");
    const stage = row.state === "paused" || row.state === "resuming" ? "paused" : update.stage;
    text.append(element("strong", `[${stage}]:`, "live-stage"), ` ${update.step}`);
    strip.append(text);
    if (row.mine) strip.append(controlButton(row, request));
    return strip;
}

function githubLink(value, kind) {
    if (!value) return null;
    const path = value.match(/^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/(pull|commit)\/([a-f0-9]+)$/);
    if (!path || path[1] !== kind) return null;
    const label = kind === "pull" ? `PR #${path[2]}` : path[2].slice(0, 7);
    const link = element("a", `${label} \u2197`);
    link.href = value;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    return link;
}

function metadata(row) {
    const update = row.updates.at(-1);
    const line = element("div", undefined, "live-meta");
    const timestamp = element("span", row.completedAt ? "Completed " : "Updated ");
    timestamp.append(time(row.completedAt ?? update.at));
    line.append(element("code", row.taskId), element("span", row.mine ? "This session" : "Shared session"), timestamp);
    if (!row.completedAt && update.etaMinutes) line.append(element("span", `ETA ${update.etaMinutes} min: ${update.etaReason}`));
    if (row.state === "pausing") line.append(element("span", "Pause requested"));
    if (row.state === "resuming") line.append(element("span", "Resume requested"));
    for (const link of [githubLink(row.pullRequestUrl, "pull"), githubLink(row.commitUrl, "commit")]) {
        if (link) line.append(link);
    }
    return line;
}

function updatesDetail(updates) {
    const list = element("ol");
    list.reversed = true;
    for (const update of updates.slice().reverse()) {
        const item = element("li");
        item.append(time(update.at), ` [${update.stage}]: ${update.step}`);
        list.append(item);
    }
    return detail(`Show updates (${updates.length})`, "updates", list);
}

function proofList(items, results) {
    const proof = element("dl", undefined, "live-proof");
    for (const { key, prompt } of items) {
        proof.append(element("dt", prompt), element("dd", results.get(key) ?? "Evidence missing"));
    }
    return proof;
}

function activeEvidence(row, rules) {
    const results = new Map(row.evidence.map(({ key, value }) => [key, value]));
    const details = [];
    for (const [label, items] of [
        ["Work protocol", rules.filter(({ group }) => group !== "response")],
        ["Completion report", rules.filter(({ group }) => group === "response")],
    ]) {
        if (!items.length) continue;
        const done = items.filter(({ key }) => results.has(key)).length;
        details.push(detail(`${label} (${done}/${items.length})`, label, proofList(items, results)));
    }
    return details;
}

function completionContents(report) {
    const node = element("div");
    node.append(element("p", report.summary), element("p", "Live handoff saved. This did not edit the Markdown file.", "count"));
    for (const [group, name] of Object.entries(groupNames)) {
        const items = report.proof.filter((item) => item.group === group);
        if (!items.length) continue;
        node.append(element("h4", name), proofList(items, new Map(items.map(({ key, value }) => [key, value]))));
    }
    return node;
}

function artifactDetail(row, key, label, fetchArtifact) {
    const output = element("div", "Loading...");
    const node = detail(label, key, output);
    let loading = false;
    let loaded = false;
    node.addEventListener("toggle", async () => {
        if (!node.open || loading || loaded) return;
        loading = true;
        try {
            const result = await fetchArtifact(`/${row.id}/${key}`);
            output.replaceChildren(key === "diff" ? element("pre", result) : completionContents(result));
            loaded = true;
        } catch (error) {
            output.textContent = error.message;
        } finally {
            loading = false;
        }
    });
    return node;
}

function liveItem(row, rules, fetchArtifact, request) {
    const node = element("li", undefined, "live-task");
    node.append(titleHeading(row.title));
    if (!row.completedAt) node.append(statusStrip(row, request));
    node.append(metadata(row));
    const extras = element("div", undefined, "live-extras");
    if (row.hasDiff) extras.append(artifactDetail(row, "diff", "Show diff", fetchArtifact));
    extras.append(updatesDetail(row.updates));
    if (row.completedAt) extras.append(artifactDetail(row, "completion", "Completion report", fetchArtifact));
    else extras.append(...activeEvidence(row, rules));
    node.append(extras);
    return node;
}

function replaceItem(previous, next) {
    if (!previous) return;
    const expanded = new Set([...previous.querySelectorAll("details[open]")].map((node) => node.dataset.detail));
    for (const node of next.querySelectorAll("details")) node.open = expanded.has(node.dataset.detail);
    const focused = document.activeElement;
    const focusIndex = [...previous.querySelectorAll("button, summary, a")].indexOf(focused);
    previous.replaceWith(next);
    if (focusIndex >= 0) next.querySelectorAll("button, summary, a")[focusIndex]?.focus({ preventScroll: true });
}

function reportList(list, fetchArtifact, request) {
    const cache = new Map();
    return {
        render(rows, rules, rulesStamp = "") {
            const ids = new Set(rows.map(({ id }) => id));
            for (const [id, item] of cache) {
                if (ids.has(id)) continue;
                item.node.remove();
                cache.delete(id);
            }
            for (const [index, row] of rows.entries()) {
                const stamp = JSON.stringify(row) + rulesStamp;
                const previous = cache.get(row.id);
                if (previous?.stamp !== stamp) {
                    const node = liveItem(row, rules, fetchArtifact, request);
                    replaceItem(previous?.node, node);
                    cache.set(row.id, { stamp, node });
                }
                const { node } = cache.get(row.id);
                if (list.children[index] !== node) list.insertBefore(node, list.children[index] ?? null);
            }
        },
        clear() {
            cache.clear();
            list.replaceChildren();
        },
    };
}

function showLive(panel) {
    const url = panel.dataset.liveUrl;
    const active = panel.dataset.liveMode === "active";
    const list = reportList(panel.querySelector("[data-live-rows]"), fetchLive, request);
    const feedback = panel.querySelector("[data-live-feedback]");
    const rulesPanel = panel.querySelector("[data-live-rules]");
    const completionLink = panel.querySelector("[data-completion-link]");
    const completedPanel = panel.querySelector("[data-live-completed]");
    const completedList = completedPanel && reportList(completedPanel.querySelector("[data-live-completed-rows]"), fetchLive, request);
    const markedList = panel.querySelector("[data-live-marked]");
    let markedStamp;
    let reading = false;
    let rulesStamp;
    let controlError;

    async function fetchLive(path = "", body) {
        const response = await fetch(`${url}${path}`, {
            credentials: "same-origin", referrerPolicy: "same-origin",
            ...(body && { method: "POST", body: JSON.stringify(body) }),
            headers: { "X-Backlog-Live": "1", ...(body && { "Content-Type": "application/json" }) },
        });
        if (!response.ok) {
            const error = response.headers.get("content-type")?.startsWith("application/json") && await response.json();
            throw new Error(error?.error ?? "The Live view is unavailable. Reopen or refresh the canvas.");
        }
        return response.json();
    }

    async function request(input) {
        controlError = undefined;
        try {
            await fetchLive("", input);
            await refresh();
            return true;
        } catch (error) {
            controlError = error.message;
            feedback.textContent = controlError;
            await refresh();
            return false;
        }
    }

    function renderCompleted(rows) {
        const summary = completedPanel.querySelector("summary");
        const label = `Completed (${rows.length})`;
        if (summary.textContent !== label) summary.textContent = label;
        completedPanel.querySelector("[data-live-completed-empty]").hidden = Boolean(rows.length);
        completedPanel.hidden = false;
        completedList.render(rows);
    }

    // Tasks marked in the Markdown file itself, by agents that may not use the Live tool.
    function renderMarked(rows) {
        const stamp = JSON.stringify(rows);
        if (stamp === markedStamp) return;
        markedStamp = stamp;
        markedList.replaceChildren(...rows.map(({ id, title, copy, savedAt }) => {
            const node = element("li", undefined, "live-task");
            const line = element("div", undefined, "live-meta");
            line.append(element("code", id), element("span", copy ? `\u{1F6A7} In progress in ${copy}` : "\u{1F6A7} In progress"));
            if (savedAt) {
                const saved = element("span", "File saved ");
                saved.append(time(new Date(savedAt).toISOString()));
                line.append(saved);
            }
            node.append(titleHeading(title), line);
            return node;
        }));
    }

    function render(snapshot) {
        const rows = active ? snapshot.active : snapshot.completed;
        if (active) {
            if (rulesStamp !== snapshot.rulesRevision) {
                rulesStamp = snapshot.rulesRevision;
                rulesPanel.querySelector("ul").replaceChildren(...snapshot.rules.map(({ group, prompt }) => element("li", `${groupNames[group]}: ${prompt}`)));
            }
            rulesPanel.hidden = !snapshot.rules.length;
            if (completionLink) completionLink.hidden = !snapshot.completed.length;
        } else {
            panel.hidden = !rows.length;
        }
        list.render(rows, snapshot.rules, active ? rulesStamp : "");
        if (markedList) renderMarked(snapshot.marked);
        if (completedPanel) renderCompleted(snapshot.completed);
        const message = controlError ?? (!rows.length && active && !snapshot.marked.length ? "Nothing is in progress in this backlog." : "");
        if (feedback.textContent !== message) feedback.textContent = message;
    }

    async function refresh() {
        if (reading || document.hidden) return;
        reading = true;
        try {
            render(await fetchLive());
        } catch (error) {
            list.clear();
            markedList?.replaceChildren();
            markedStamp = undefined;
            if (completionLink) completionLink.hidden = true;
            if (completedPanel) {
                completedList.clear();
                completedPanel.hidden = true;
            }
            feedback.textContent = error.message;
        } finally {
            reading = false;
        }
    }
    refresh();
    window.setInterval(refresh, 2_500);
    document.addEventListener("visibilitychange", refresh);
}

const livePanel = document.querySelector("[data-live-url]");
if (livePanel) showLive(livePanel);
