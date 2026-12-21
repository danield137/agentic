function revealTarget(hash) {
    const source = hash === "#backlog-source";
    if (!source && !hash.startsWith("#task-")) return;
    const target = document.getElementById(hash.slice(1));
    const disclosure = source ? target : target?.closest("details.archive");
    if (!disclosure || disclosure.open) return;
    disclosure.open = true;
    target.scrollIntoView({ block: "nearest" });
}

document.addEventListener("click", (event) => {
    const link = event.target instanceof Element && event.target.closest("a[href^='#']");
    if (link) revealTarget(link.hash);
});
window.addEventListener("hashchange", () => revealTarget(location.hash));
revealTarget(location.hash);

function progressDetail({ updatedAt, etaMinutes }) {
    const date = new Date(updatedAt);
    const elapsed = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
    const estimate = etaMinutes === undefined ? "No estimate reported"
        : elapsed >= etaMinutes ? "Estimate elapsed" : `About ${etaMinutes - elapsed} min left`;
    const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
    return `${estimate} | Reported ${time}`;
}

async function fetchReport(url) {
    const response = await fetch(url);
    if (response.status === 503) throw new Error("Progress storage is not available in this session.");
    if (!response.ok) throw new Error("Could not load session progress.");
    return response.json();
}

function showProgress(panel) {
    const summary = panel.querySelector("[data-progress-summary]");
    const detail = panel.querySelector("[data-progress-detail]");
    const compact = panel.hasAttribute("data-compact-progress");
    const display = (text, meta = "") => {
        if (summary.textContent !== text) summary.textContent = text;
        if (detail.textContent !== meta) detail.textContent = meta;
        if (compact) panel.hidden = !text;
    };
    let loading = false;
    let lastError;
    async function refresh() {
        if (document.hidden || loading) return;
        loading = true;
        try {
            const report = await fetchReport(panel.dataset.progressUrl);
            lastError = undefined;
            if (report) display(report.summary, progressDetail(report));
            else display(compact ? "" : "No progress reported.");
        } catch (error) {
            if (compact) {
                if (lastError !== error.message) console.warn("Session progress unavailable:", error.message);
                lastError = error.message;
                display("");
            } else display("Session progress unavailable.", error.message);
        } finally {
            loading = false;
        }
    }
    refresh();
    window.setInterval(refresh, 5_000);
    document.addEventListener("visibilitychange", refresh);
}

const progressPanel = document.querySelector("[data-progress-url]");
if (progressPanel) showProgress(progressPanel);
