import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseBacklog } from "../plugins/backlog/com.github.copilot/extensions/backlog-canvas/backlog.mjs";
import { liveBacklog, liveRules } from "../plugins/backlog/com.github.copilot/extensions/backlog-canvas/live-rules.mjs";
import { changeLiveReport, liveKey, readLiveReport } from "../plugins/backlog/com.github.copilot/extensions/backlog-canvas/live-store.mjs";
import { renderPage } from "../plugins/backlog/com.github.copilot/extensions/backlog-canvas/render.mjs";

const source = `# Release backlog

## Quality gate
Use **BRCGBC**: **Benchmark -> Red test -> Change/Fix -> Green test -> Benchmark -> Conformance**.

## Work protocol
1. Find an existing retry helper.
2. Record the test and workload.

## Response format
**Files changed:** Paths and diff.
**Benchmark results:** Before and after.
- Deployment note (optional): mention any infrastructure change.

---

* (current) [ ] **M1:** Deploy
  * [ ] **DEPLOY031:** Verify retries
    * Note: Keep tests on the same input.
`;
const checkpoint = { kind: "checkpoint", taskId: "DEPLOY031" };
const update = { kind: "update", taskId: "DEPLOY031", stage: "validating", step: "Running the regression test." };
const headers = { "X-Backlog-Live": "1" };
const markdownHeaders = { "X-Polr-Markdown": "1" };
const mountedBacklog = "# Full-page trial\n\n* (current) [ ] **M1:** Deploy\n  * [ ] **DEPLOY031:** Verify retries\n";
const pluginRoot = new URL("../plugins/backlog/", import.meta.url);
const shippedEntry = new URL("com.github.copilot/extensions/backlog-canvas/extension.mjs", pluginRoot);

// Only the app transport is replaced. Its registered handlers and HTTP server run unchanged.
const sdk = `export class CanvasError extends Error { constructor(code, message) { super(message); this.code = code; } }
export const createCanvas = (def) => def;
export const joinSession = async (definition) => globalThis.captureBacklogDefinition(definition);`;

async function entryWithoutUi(root) {
    const source = new URL(".", shippedEntry);
    const target = join(root, "canvas");
    await mkdir(target);
    const runtime = (await readdir(source, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && /\.(?:m?js|css)$/.test(entry.name));
    await Promise.all(runtime.map(({ name }) => copyFile(new URL(name, source), join(target, name))));
    return pathToFileURL(join(target, "extension.mjs"));
}

async function setup(t, { shipped = false } = {}) {
    const root = await mkdtemp(join(tmpdir(), "backlog-live-test-"));
    const priorHome = process.env.COPILOT_HOME;
    process.env.COPILOT_HOME = join(root, "copilot-home");
    const project = join(root, "project");
    await Promise.all([mkdir(process.env.COPILOT_HOME), mkdir(project)]);
    await writeFile(join(project, "backlog.md"), source);
    const cleanup = [];
    const hooks = registerHooks({ resolve(specifier, context, next) {
        if (specifier === "@microsoft/copilot-sdk/extension") {
            return { url: `data:text/javascript,${encodeURIComponent(sdk)}`, shortCircuit: true };
        }
        return next(specifier, context);
    } });
    t.after(async () => {
        try {
            for (const close of cleanup) await close();
        } finally {
            hooks.deregister();
            delete globalThis.captureBacklogDefinition;
            if (priorHome === undefined) delete process.env.COPILOT_HOME;
            else process.env.COPILOT_HOME = priorHome;
            await rm(root, { recursive: true, force: true });
        }
    });
    const entryUrl = shipped ? shippedEntry : await entryWithoutUi(root);
    async function open(sessionId, workingDirectory = project, file, beforeSnapshot) {
        let definition;
        const workspacePath = join(root, `session-${sessionId}`);
        await mkdir(workspacePath, { recursive: true });
        globalThis.captureBacklogDefinition = (def) => {
            definition = def;
            return {
                sessionId, workspacePath,
                rpc: { metadata: { snapshot: async () => {
                    await beforeSnapshot?.();
                    return { sessionId, workingDirectory, isRemote: false };
                } } },
            };
        };
        const entry = new URL(entryUrl);
        entry.searchParams.set("instance", randomUUID());
        await import(entry.href);
        const [canvas] = definition.canvases.definitions;
        const tools = Object.fromEntries(definition.tools.definitions.map(({ name, handler }) => [name, handler]));
        const context = { sessionId, instanceId: "test", session: { workingDirectory }, input: file ? { file } : {} };
        const { url } = await canvas.open(context);
        cleanup.push(() => canvas.onClose(context));
        const live = new URL(url);
        live.searchParams.set("view", "live");
        const pane = live.pathname.endsWith("/") ? new URL("live-panel", url) : undefined;
        const page = await fetch(pane ?? live).then((response) => response.text());
        const livePath = page.match(/data-live-url="([^"]+)"/)?.[1];
        const endpoint = livePath && new URL(livePath, url);
        const call = async (tool, input, invocation) => {
            const result = await tools[tool](input, { sessionId, ...invocation });
            return typeof result === "string" ? JSON.parse(result) : result;
        };
        return {
            url, pane, page, endpoint, canvas, context, tools, call,
            report: (input, invocation) => call("report_backlog_task", input, invocation),
            snapshot: async () => {
                const response = await fetch(endpoint, { headers });
                assert.equal(response.status, 200);
                return response.json();
            },
            control: (row, action, origin = endpoint.origin) => fetch(endpoint, {
                method: "POST",
                headers: { ...headers, Origin: origin, "Content-Type": "application/json" },
                body: JSON.stringify({ id: row.id, revision: row.revision, action }),
            }),
        };
    }
    return { root, project, open };
}

async function status(response, expected) {
    const actual = await response;
    assert.equal(actual.status, expected);
    await actual.text();
}

async function json(response, expected) {
    const actual = await response;
    assert.equal(actual.status, expected);
    assert.match(actual.headers.get("content-type"), /^application\/json\b/);
    return actual.json();
}

function chooseFile(url, file, headers = markdownHeaders, origin = new URL(url).origin) {
    return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin, ...headers },
        body: JSON.stringify({ file }),
    });
}

function describeHost(ui) {
    return json(fetch(new URL("host.json", ui), { headers: markdownHeaders }), 200);
}

test("Live recovers a dead writer's lock and preserves a live writer's lock", async (t) => {
    await setup(t);
    const scope = liveKey("lock-fixture");
    const id = liveKey("report-fixture");
    const store = new URL("live-store.mjs", shippedEntry).href;
    const crashed = spawnSync(process.execPath, ["--input-type=module", "-e", `
        import { changeLiveReport } from ${JSON.stringify(store)};
        changeLiveReport(process.argv[1], process.argv[2], () => process.exit(0));
    `, scope, id], { encoding: "utf8", timeout: 5_000 });
    assert.equal(crashed.status, 0, crashed.error?.message ?? crashed.stderr);

    const saved = changeLiveReport(scope, id, () => {
        const competingWrite = () => changeLiveReport(scope, id, () => assert.fail("A live writer still owns the lock."));
        assert.throws(competingWrite, { status: 409 });
        assert.throws(competingWrite, { status: 409 });
        return { updates: [{ stage: "Recovered" }] };
    });
    assert.deepEqual(readLiveReport(scope, id), saved);
});

test("Live history and real pause/resume acknowledgments survive re-opening", async (t) => {
    const { open, project } = await setup(t);
    const panel = await open("reporter");
    const agent = { agentId: "reporting-agent" };
    assert.match(panel.page, /aria-current="page">Live<\/a>/);
    let report = await panel.report(update, agent);
    for (let i = 1; i <= 5; i++) {
        report = await panel.report({ ...update, revision: report.revision, step: `Test pass ${i}.` }, agent);
    }
    let [active] = (await panel.snapshot()).active;
    assert.equal(active.title, "M1 Deploy / Verify retries");
    assert.deepEqual(active.updates.map(({ step }) => step), [1, 2, 3, 4, 5].map((i) => `Test pass ${i}.`));
    await writeFile(join(project, "backlog.md"), source.replace("Verify retries", "Verify retries after a timeout"));
    await status(panel.control(active, "pause"), 409);
    [active] = (await panel.snapshot()).active;
    assert.equal(active.title, "M1 Deploy / Verify retries after a timeout");
    await status(panel.control(active, "pause", "https://example.net"), 403);
    await status(panel.control(active, "pause"), 200);
    await status(panel.control(active, "pause"), 409);

    const pending = await panel.report(checkpoint, agent);
    assert.equal(pending.state, "pausing");
    assert.equal((await panel.snapshot()).active[0].state, "pausing");
    assert.equal((await panel.report({ ...update, revision: pending.revision }, agent)).resultType, "failure");
    const acknowledge = { kind: "acknowledge", taskId: update.taskId, requestId: pending.request.id };
    assert.equal((await panel.report(acknowledge, { agentId: "different-agent" })).resultType, "failure");
    assert.equal((await panel.report(acknowledge, agent)).state, "paused");
    assert.equal((await panel.report(acknowledge, agent)).resultType, "failure");

    await panel.canvas.onClose(panel.context);
    const reopened = await open("reporter");
    const [paused] = (await reopened.snapshot()).active;
    assert.equal(paused.state, "paused");
    assert.deepEqual(paused.updates, active.updates);
    await status(reopened.control(paused, "resume"), 200);
    const resume = await reopened.report(checkpoint, agent);
    assert.equal(resume.state, "resuming");
    assert.equal(resume.request.action, "resume");
    assert.equal((await reopened.report({ ...acknowledge, requestId: resume.request.id }, agent)).state, "active");
});

test("Live reports survive a device number change but stay with the original workspace", async (t) => {
    const { root, project, open } = await setup(t);
    const workspace = await realpath(project);
    const originalStat = fs.statSync;
    let device = originalStat(workspace).dev;
    const mockedStat = t.mock.method(fs, "statSync", (path, ...args) => {
        const info = originalStat(path, ...args);
        if (path === workspace && typeof info.dev === "number") info.dev = device;
        return info;
    });
    syncBuiltinESMExports();
    try {
        const panel = await open("restart");
        assert.equal((await panel.report(update)).state, "active");
        const { active } = await panel.snapshot();
        assert.equal(active.length, 1);
        await panel.canvas.onClose(panel.context);

        device++;
        const reopened = await open("restart");
        assert.deepEqual((await reopened.snapshot()).active, active);
        await reopened.canvas.onClose(reopened.context);

        await rename(project, join(root, "previous-project"));
        await mkdir(project);
        await writeFile(join(project, "backlog.md"), source);
        const replacement = await open("restart");
        assert.deepEqual((await replacement.snapshot()).active, []);
    } finally {
        mockedStat.mock.restore();
        syncBuiltinESMExports();
    }
});

test("only explicitly shared reports and diffs cross local sessions on the exact file", async (t) => {
    const { open, project, root } = await setup(t);
    const owner = await open("owner");
    const peer = await open("peer");
    const copy = join(root, "other-worktree");
    await mkdir(copy);
    await writeFile(join(copy, "backlog.md"), source);
    await writeFile(join(project, "another.md"), source);

    const diff = "+ Authorized snapshot text.";
    const pullRequestUrl = "https://github.com/nodejs/node/pull/42";
    const commitUrl = `https://github.com/nodejs/node/commit/${"a".repeat(40)}`;
    const publication = { ...update, pullRequestUrl, commitUrl, diff };
    assert.equal((await owner.report({ ...publication, pullRequestUrl: "https://example.net/nodejs/node/pull/42" })).resultType, "failure");
    assert.equal((await owner.report({ ...publication, etaMinutes: 12 })).resultType, "failure");
    assert.equal((await owner.report(publication, { sessionId: "peer" })).resultType, "failure");
    const first = await owner.report(publication);
    const [privateRow] = (await owner.snapshot()).active;
    const peerDiff = `${peer.endpoint}/${privateRow.id}/diff`;
    assert.equal((await peer.snapshot()).active.length, 0);
    await status(fetch(peerDiff, { headers }), 404);

    await owner.report({ ...update, revision: first.revision, share: true, etaMinutes: 12, etaReason: "Two retries remain in the replay." });
    const [shared] = (await peer.snapshot()).active;
    assert.equal(shared.mine, false);
    assert.equal(shared.pullRequestUrl, pullRequestUrl);
    assert.equal(shared.commitUrl, commitUrl);
    assert.equal(shared.updates.at(-1).etaMinutes, 12);
    assert.equal(await fetch(peerDiff, { headers }).then((response) => response.json()), diff);
    await status(peer.control(shared, "pause"), 403);
    assert.equal((await peer.report(checkpoint)).state, "unreported");
    assert.equal((await (await open("other", copy)).snapshot()).active.length, 0);
    assert.equal((await (await open("other-file", project, "another.md")).snapshot()).active.length, 0);

    const changed = new URL(owner.url);
    changed.searchParams.set("file", "another.md");
    await status(fetch(changed), 200);
    await status(owner.control(shared, "pause"), 405);
    await status(fetch(peer.endpoint), 403);
});

test("the backlog template requires evidence only for its six Quality gate steps", async () => {
    const template = await readFile(new URL("skills/backlog/assets/templates/backlog.md", pluginRoot), "utf8");
    const { items } = liveBacklog(template).rules;
    assert.deepEqual(items.map(({ group, prompt }) => [group, prompt]), [
        ["quality", "Step 1: Benchmark"],
        ["quality", "Step 2: Red test"],
        ["quality", "Step 3: Change/Fix"],
        ["quality", "Step 4: Green test"],
        ["quality", "Step 5: Benchmark"],
        ["quality", "Step 6: Conformance"],
    ]);
});

test("a # heading ends the quality gate, and only a changed rule changes the rules revision", () => {
    const rules = (gate, box) => liveBacklog(`# Plan\n\n## Quality gate\n\n${gate}\n# Phase 1: Start\n\n- [${box}] **APP-1** One\n`).rules;
    const { items, revision } = rules("Run the tests.\n", " ");
    assert.deepEqual(items.map(({ prompt }) => prompt), ["Run the tests."]);
    assert.equal(rules("Run the tests.\n\n\n", "x").revision, revision);
    assert.notEqual(rules("Run every test.\n", " ").revision, revision);
});

test("backlog headings and tables handle long spacing without delaying rendering", () => {
    const padding = " ".repeat(40_000);
    const title = `Release${padding}notes`;
    const rows = ["| Field | Expected result |", "| --- | --- |", `|${padding}Tests | Passed |`];
    const details = `Review${padding}retry coverage`;
    const areas = `## Task areas\n\n| \`DEPLOY\` | ${details} |\n`;
    const start = performance.now();
    const parsed = parseBacklog(`## ${padding}\n## ${title}  \nOne paragraph.\n`);
    assert.deepEqual(parsed.sections.map((section) => section.title), [title]);
    assert.deepEqual(liveRules([{ title: "Response format", body: rows }]).items.map(({ prompt }) => prompt), ["Tests - Passed"]);
    assert.ok(renderPage("/fixture", { backlog: { name: "backlog.md", source: areas } }).includes(`<dd>${details}</dd>`));
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 400, `Headings and tables took ${Math.round(elapsed)} ms to process.`);
});

test("completion enforces current protocol and report fields without touching Markdown", async (t) => {
    const { open, project } = await setup(t);
    const panel = await open("owner");
    const file = join(project, "backlog.md");
    const first = await panel.report(update);
    assert.deepEqual(first.missing, [
        "quality-1", "quality-2", "quality-3", "quality-4", "quality-5", "quality-6",
        "protocol-1", "protocol-2", "response-1", "response-2",
    ]);
    const completion = {
        kind: "complete", taskId: update.taskId, revision: first.revision,
        summary: "Reused the retry helper, fixing a dropped update.",
        evidence: { revision: first.requirements.revision, entries: [{ key: "protocol-1", value: "Reused retryDelay in retry.ts." }] },
    };
    const missing = await panel.report(completion);
    assert.equal(missing.resultType, "failure");
    assert.match(missing.textResultForLlm, /quality-6.*Conformance/);
    assert.match(missing.textResultForLlm, /response-2.*Benchmark results/);
    const placeholder = await panel.report({
        ...completion, evidence: { ...completion.evidence, entries: [{ key: "response-2", value: "Before 52 ms; after: pending." }] },
    });
    assert.equal(placeholder.resultType, "failure");
    assert.match(placeholder.textResultForLlm, /needs a concrete result/);
    assert.equal((await panel.snapshot()).completed.length, 0);

    const changed = source.replace("Find an existing retry helper.", "Find and reuse an existing retry helper.");
    await writeFile(file, changed);
    assert.match((await panel.report(completion)).textResultForLlm, /rules changed/i);
    const current = await panel.report(checkpoint);
    const results = [
        "100 retries replayed in 52 ms p95.", "RetryCase failed on one dropped update.",
        "Reused retryDelay and preserved the pending update.", "RetryCase passed after the change.",
        "Same 100 retries replayed in 51 ms p95.", "Existing protocol suite: 21 cases passed.",
        "Used retryDelay from retry.ts.", "Ran RetryCase on the same 100 retries.",
        "retry.ts preserves the update; retry.test.ts covers the regression.", "Same replay, p95: 52 ms before, 51 ms after.",
    ];
    const evidence = current.requirements.items.map(({ key }, i) => ({ key, value: results[i] }));
    const partial = await panel.report({ ...update, revision: current.revision, evidence: { revision: current.requirements.revision, entries: evidence.slice(0, 7) } });
    assert.equal((await panel.snapshot()).active[0].evidence.length, 7);
    const done = await panel.report({ ...completion, revision: partial.revision, evidence: { revision: current.requirements.revision, entries: evidence.slice(7) } });
    assert.equal(done.state, "completed");
    assert.equal(done.markdownChanged, false);
    assert.equal(await readFile(file, "utf8"), changed);
    const reopened = await open("owner");
    const state = await reopened.snapshot();
    assert.deepEqual(state.active, []);
    assert.equal(state.completed.length, 1);
    const report = await fetch(`${reopened.endpoint}/${state.completed[0].id}/completion`, { headers }).then((response) => response.json());
    assert.equal(report.summary, completion.summary);
    assert.deepEqual(report.proof.map(({ value }) => value), results);
});

test("legacy read-only details and session progress still work without the bundled UI", async (t) => {
    const { open, project } = await setup(t);
    const panel = await open("legacy");
    const html = await fetch(panel.url).then((response) => response.text());
    assert.match(html, /Showing read-only backlog details/);
    assert.match(html, /Verify retries/);
    assert.match(html, /id="completion-reports"/);
    assert.doesNotMatch(html, /<iframe/);
    assert.match((await panel.call("backlog_read", {})).textResultForLlm, /isn't available in this install/);
    const report = panel.tools.report_backlog_progress;
    const invocation = { sessionId: panel.context.sessionId };
    const progress = new URL(html.match(/data-progress-url="([^"]+)"/)[1], panel.url);
    await report({ summary: "Running smoke checks", etaMinutes: 2 }, invocation);
    assert.equal((await fetch(progress).then((response) => response.json())).summary, "Running smoke checks");
    await report({ summary: null }, invocation);
    assert.equal(await fetch(progress).then((response) => response.json()), null);
    assert.equal(await readFile(join(project, "backlog.md"), "utf8"), source);

    const simple = "# Existing backlog\n\n* (current) [ ] **M1:** Deploy\n  * [ ] **DEPLOY031:** Verify retries\n";
    await writeFile(join(project, "simple.md"), simple);
    const started = await panel.report({ ...update, file: "simple.md" });
    const done = await panel.report({
        kind: "complete", taskId: update.taskId, file: "simple.md", revision: started.revision,
        summary: "Recorded one retry verification and kept the existing backlog format.",
        evidence: { revision: started.requirements.revision, entries: [] },
    });
    assert.equal(done.markdownChanged, false);
    assert.equal(await readFile(join(project, "simple.md"), "utf8"), simple);

    await writeFile(join(project, "legend.md"), '---\nlegend:\n  milestone: "## {title}"\n  task: "- [ ] {id}: {title}"\n---\n\n## Start\n\n- [ ] APP-1: Pick a name\n');
    const unread = await panel.report({ ...update, file: "legend.md", taskId: "APP-1" });
    assert.match(unread.textResultForLlm, /This backlog has a legend.*isn't available in this install/);
});

test("the read-only view is still available when the adapter cannot open a file", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    await writeFile(join(project, "notes.md"), "# Notes\n\nThere are no milestones here.\n");
    const panel = await open("unsupported", project, "notes.md");
    const response = await fetch(panel.url, { redirect: "manual" });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /The backlog UI could not open this file/);
    assert.match(html, /There are no milestones here/);
    assert.match((await panel.call("backlog_read", { file: "notes.md" })).textResultForLlm, /No supported backlog milestones/);
});

test("nested backlog names use forward slashes with Windows path separators", async (t) => {
    const { project } = await setup(t);
    await mkdir(join(project, "docs"));
    await writeFile(join(project, "docs", "backlog.md"), mountedBacklog);
    const entry = new URL("backlog.mjs?path-style=win32", shippedEntry);
    const windowsRelative = `export * from "node:path";
        import { win32 } from "node:path";
        export const relative = win32.relative;
        export const sep = win32.sep;`;
    const hooks = registerHooks({ resolve(specifier, context, next) {
        if (specifier === "node:path" && context.parentURL === entry.href) {
            return { url: `data:text/javascript,${encodeURIComponent(windowsRelative)}`, shortCircuit: true };
        }
        return next(specifier, context);
    } });
    try {
        const { findBacklog } = await import(entry.href);
        const file = await findBacklog(project, "docs/backlog.md");
        assert.equal(await readFile(file.path, "utf8"), mountedBacklog);
        assert.equal(file.name, "docs/backlog.md");
    } finally {
        hooks.deregister();
    }
});

test("the mounted host describes the file picker, Live tab, and Copilot theme", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    await mkdir(join(project, "docs"));
    await writeFile(join(project, "backlog.md"), mountedBacklog);
    await writeFile(join(project, "docs", "work.md"), mountedBacklog);
    const panel = await open("described", project, "docs/work.md");
    const description = new URL("host.json", panel.url);

    await json(fetch(description), 403);
    await json(fetch(description, { headers: { ...markdownHeaders, Origin: "https://example.net" } }), 403);
    await json(fetch(description, { headers: { ...markdownHeaders, "Sec-Fetch-Site": "cross-site" } }), 403);
    const { label, changeFile, tabs, stylesheet } = await describeHost(panel.url);
    assert.match(label, /^Backlog Canvas \d+\.\d+\.\d+/);
    const { autoDetected, ...selection } = changeFile;
    assert.deepEqual(selection, { url: "./file", current: "docs/work.md", explicit: true });
    assert.match(autoDetected, /^backlog\.md$/i);
    assert.deepEqual(tabs, [{ id: "live", name: "Live", url: "./live-panel" }]);
    assert.equal(new URL(tabs[0].url, panel.url).href, panel.pane.href);
    assert.equal(stylesheet, "./copilot-theme.css");

    const theme = await fetch(new URL(stylesheet, panel.url));
    assert.equal(theme.status, 200);
    assert.match(theme.headers.get("content-type"), /^text\/css\b/);
    assert.equal(await theme.text(), await readFile(new URL("copilot-theme.css", shippedEntry), "utf8"));
});

test("the full-page UI opens directly and presents progress and completed reports inside Live", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    await writeFile(join(project, "backlog.md"), mountedBacklog);
    const panel = await open("full-page", project, "backlog.md");
    const ui = new URL(panel.url);
    assert.equal(ui.search, "");
    assert.ok(ui.pathname.endsWith("/"));
    const native = await fetch(ui, { redirect: "manual" });
    assert.equal(native.status, 200);
    assert.equal(native.headers.get("location"), null);
    assert.equal(native.headers.get("cache-control"), "no-store");
    const app = await native.text();
    assert.doesNotMatch(app, /PROJECT BACKLOG|data-progress-url|backlog-ui-frame|class="backlog-tabs"|Backlog Canvas/);
    assert.match(panel.page, /data-live-mode="active"/);
    assert.match(panel.page, /<details class="live-detail" data-live-completed>\s+<summary>Completed \(0\)<\/summary>/);
    assert.match(panel.page, /data-compact-progress hidden/);
    assert.doesNotMatch(panel.page, /Backlog details/);
    const fileApi = new URL("__polr/markdown", ui);
    assert.equal((await json(fetch(fileApi, { headers: markdownHeaders }), 200)).source, mountedBacklog);
    const entry = new URL("..", ui);
    entry.pathname = entry.pathname.slice(0, -1);
    entry.searchParams.set("file", "missing.md");
    entry.searchParams.set("view", "details");
    await status(fetch(entry, { redirect: "manual" }), 404);
    await status(fetch(new URL("backlog-details", ui)), 404);
    entry.searchParams.set("view", "live");
    const deepLink = await fetch(entry);
    assert.equal(deepLink.url, `${ui.href}?view=live`);
    await deepLink.text();

    const progress = new URL(panel.page.match(/data-progress-url="([^"]+)"/)[1], ui);
    assert.equal(progress.href, new URL("progress", ui).href);
    assert.equal(await json(fetch(progress), 200), null);
    const reportProgress = panel.tools.report_backlog_progress;
    const invocation = { sessionId: panel.context.sessionId };
    await reportProgress({ summary: "Running smoke checks", etaMinutes: 2 }, invocation);
    assert.equal((await json(fetch(progress), 200)).summary, "Running smoke checks");
    await reportProgress({ summary: null }, invocation);
    assert.equal(await json(fetch(progress), 200), null);

    await panel.report(update);
    const [active] = (await panel.snapshot()).active;
    assert.equal(active.title, "M1 Deploy / Verify retries");
    await status(panel.control(active, "pause"), 200);
    const pause = await panel.report(checkpoint);
    assert.equal((await panel.report({ kind: "acknowledge", taskId: update.taskId, requestId: pause.request.id })).state, "paused");
    await status(panel.control((await panel.snapshot()).active[0], "resume"), 200);
    const resume = await panel.report(checkpoint);
    const resumed = await panel.report({ kind: "acknowledge", taskId: update.taskId, requestId: resume.request.id });
    const completion = await panel.report({
        kind: "complete", taskId: update.taskId, revision: resumed.revision, summary: "Verified retry handling.",
        evidence: { revision: resumed.requirements.revision, entries: [] },
    });
    assert.equal(completion.markdownChanged, false);
    const { active: remaining, completed } = await panel.snapshot();
    assert.deepEqual(remaining, []);
    assert.equal(completed.length, 1);
    const saved = await json(fetch(`${panel.endpoint}/${completed[0].id}/completion`, { headers }), 200);
    assert.equal(saved.summary, "Verified retry handling.");
    assert.equal(await readFile(join(project, "backlog.md"), "utf8"), mountedBacklog);
});

test("the full-page filename menu validates selection before rotating the mount", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    await writeFile(join(project, "backlog.md"), mountedBacklog);
    const panel = await open("file-menu", project, "backlog.md");
    const ui = new URL(panel.url);
    const info = await describeHost(ui);
    const file = new URL(info.changeFile.url, ui);
    const fileApi = new URL("__polr/markdown", ui);
    await json(fetch(file, { headers: markdownHeaders }), 405);
    await json(chooseFile(file, "missing.md", {}), 403);
    await json(chooseFile(file, "missing.md", markdownHeaders, "https://example.net"), 403);
    await json(fetch(file, {
        method: "POST", headers: { ...markdownHeaders, "Content-Type": "application/json" }, body: "{}",
    }), 403);
    await json(fetch(file, {
        method: "POST", headers: { ...markdownHeaders, Origin: file.origin, "Content-Type": "text/plain" }, body: "{}",
    }), 403);
    await json(chooseFile(`${file}?file=other.md`, "other.md"), 400);
    await json(chooseFile(file, null), 400);
    await json(chooseFile(file, "missing.md"), 404);
    await json(chooseFile(file, "../outside.md"), 422);
    await writeFile(join(project, "unsupported.md"), "# Unsupported backlog\n");
    assert.match((await json(chooseFile(file, "unsupported.md"), 422)).error, /No supported backlog milestones/);
    assert.deepEqual(await describeHost(ui), info);
    assert.equal((await json(fetch(fileApi, { headers: markdownHeaders }), 200)).fileName, "backlog.md");
    await status(fetch(panel.pane), 200);

    await writeFile(join(project, "other.md"), mountedBacklog.replace("Verify retries", "Review timeouts"));
    const switched = await json(chooseFile(file, "other.md"), 200);
    const otherUi = new URL(switched.url, ui);
    assert.equal(otherUi.origin, ui.origin);
    assert.equal(otherUi.search, "");
    assert.ok(otherUi.pathname.endsWith("/"));
    assert.notEqual(otherUi.pathname, ui.pathname);
    assert.equal((await describeHost(otherUi)).changeFile.current, "other.md");
    const reopened = await panel.canvas.open(panel.context);
    assert.equal(reopened.url, otherUi.href);
    await status(fetch(reopened.url, { redirect: "manual" }), 200);
    assert.match((await json(fetch(new URL("__polr/markdown", otherUi), { headers: markdownHeaders }), 200)).source, /Review timeouts/);
    for (const old of [ui, file, fileApi, panel.pane, panel.endpoint, new URL("progress", ui), new URL("host.json", ui)]) {
        await status(fetch(old, { headers: { ...headers, ...markdownHeaders }, redirect: "manual" }), 404);
    }
    await json(chooseFile(file, "backlog.md"), 404);

    const otherFile = new URL("file", otherUi);
    const reset = new URL((await json(chooseFile(otherFile, ""), 200)).url, ui);
    assert.notEqual(reset.pathname, otherUi.pathname);
    const { changeFile: auto } = await describeHost(reset);
    assert.equal(auto.current, auto.autoDetected);
    assert.equal(auto.explicit, false);
    const again = new URL((await json(chooseFile(new URL("file", reset), "other.md"), 200)).url, ui);
    await rm(join(project, "backlog.md"));
    const againFile = new URL("file", again);
    assert.equal((await describeHost(again)).changeFile.autoDetected, null);
    await json(chooseFile(againFile, ""), 404);
    assert.equal((await describeHost(again)).changeFile.current, "other.md");
    await rm(join(project, "other.md"));
    const missing = await panel.canvas.open(panel.context);
    const fallback = await fetch(missing.url, { redirect: "manual" });
    assert.equal(fallback.status, 404);
    assert.match(await fallback.text(), /Change file/);
    await status(fetch(again, { redirect: "manual" }), 404);
});

test("the canvas keeps what the page shows, for every backlog and session of this user", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    await writeFile(join(project, "other.md"), mountedBacklog);
    const first = await open("first", project, "backlog.md");
    const settings = async ({ url }) => (await describeHost(url)).settings;
    const save = (body, extra) => fetch(new URL("settings", first.url), {
        method: "POST", headers: { "Content-Type": "application/json", Origin: new URL(first.url).origin, ...markdownHeaders, ...extra }, body: JSON.stringify(body),
    });
    assert.deepEqual(await settings(first), { url: "./settings", saved: {} });
    await json(save({ completed: true, other: 1 }), 200);
    const second = await open("second", project, "other.md");
    assert.deepEqual((await settings(second)).saved, { completed: true, other: 1 });
    // The page sends only what changed, and the others stay.
    await json(save({ archived: false }), 200);
    assert.deepEqual((await settings(second)).saved, { completed: true, other: 1, archived: false });

    await status(save({ completed: false }, { Origin: "https://example.net" }), 403);
    await status(save({ completed: false }, { "X-Polr-Markdown": "0" }), 403);
    for (const body of [[], "text", { note: "x".repeat(2_000) }]) await status(save(body), 400);
    assert.deepEqual((await settings(second)).saved, { completed: true, other: 1, archived: false });

    // A damaged file doesn't keep a backlog from opening.
    const [file] = (await readdir(process.env.COPILOT_HOME, { recursive: true })).filter((name) => name.endsWith("settings.json"));
    await writeFile(join(process.env.COPILOT_HOME, file), "{");
    assert.deepEqual((await settings(second)).saved, {});
    await json(save({ archived: true }), 200);
    assert.deepEqual((await settings(second)).saved, { archived: true });
});

test("the file menu can switch away from a deleted backlog", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    const oldFile = join(project, "backlog.md");
    await writeFile(oldFile, mountedBacklog);
    await writeFile(join(project, "replacement.md"), mountedBacklog);
    const panel = await open("deleted-backlog", project, "backlog.md");
    const file = new URL((await describeHost(panel.url)).changeFile.url, panel.url);
    await rm(oldFile);
    assert.equal((await describeHost(panel.url)).changeFile.current, "backlog.md");

    const result = await json(chooseFile(file, "replacement.md"), 200);
    const replacement = new URL(result.url, panel.url);
    assert.equal((await describeHost(replacement)).changeFile.current, "replacement.md");
    await status(fetch(panel.url, { redirect: "manual" }), 404);
    await status(fetch(panel.endpoint, { headers }), 404);
});

test("an overlapping file switch gets 409 while the old mount still serves the current file", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    await writeFile(join(project, "backlog.md"), mountedBacklog);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    let hold = false;
    const panel = await open("switch-conflict", project, "backlog.md", async () => {
        if (!hold) return;
        hold = false;
        entered.resolve();
        await release.promise;
    });
    const file = new URL("file", panel.url);
    await writeFile(join(project, "other.md"), mountedBacklog);
    hold = true;
    const pending = chooseFile(file, "other.md");
    try {
        await Promise.race([entered.promise, pending.then((response) => assert.fail(`File switch returned ${response.status} before locking`))]);
        await json(chooseFile(file, "backlog.md"), 409);
        assert.equal((await json(fetch(new URL("__polr/markdown", panel.url), { headers: markdownHeaders }), 200)).fileName, "backlog.md");
    } finally {
        release.resolve();
    }
    const next = new URL((await json(pending, 200)).url, panel.url);
    assert.equal((await describeHost(next)).changeFile.current, "other.md");
});

test("closing the canvas ends an active connection without waiting for its handler", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    await writeFile(join(project, "backlog.md"), mountedBacklog);
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    let hold = false;
    const panel = await open("closing", project, "backlog.md", async () => {
        if (!hold) return;
        entered.resolve();
        await release.promise;
    });
    hold = true;
    const response = fetch(new URL("host.json", panel.url), { headers: markdownHeaders }).catch(() => null);
    await Promise.race([entered.promise, response.then(() => assert.fail("Request completed before the handler was held."))]);

    const deadline = new AbortController();
    const closing = panel.canvas.onClose(panel.context);
    try {
        const closed = await Promise.race([closing.then(() => true), delay(1_000, false, { signal: deadline.signal })]);
        assert.ok(closed, "Closing did not finish before the handler was released.");
        assert.equal(await response, null);
    } finally {
        deadline.abort();
        release.resolve();
        await closing;
        await (await response)?.text();
    }
});

test("the adapter reads only the Markdown files that tasks link to, within the workspace root", async (t) => {
    const { open, project, root } = await setup(t, { shipped: true });
    const docs = join(project, "docs");
    const adr = "# Retry decision\n\nRetain raw **Markdown**.\n";
    await mkdir(join(docs, "adr"), { recursive: true });
    await writeFile(join(docs, "adr", "retry decision.md"), adr);
    await writeFile(join(docs, "adr", "unlinked.md"), "# Unlinked\n");
    await writeFile(join(project, "decision(root).md"), "# Shared root decision\n");
    await writeFile(join(root, "outside.md"), "# Outside workspace\n");
    await symlink(join(root, "outside.md"), join(docs, "adr", "redirected.md"));
    await writeFile(join(docs, "work.md"), mountedBacklog +
        "    * ADR: [Retry decision](adr/retry%20decision.md)\n" +
        "    * Note: See the [shared decision](../decision%28root%29.md#why).\n" +
        "    * ADR: [Missing decision](adr/missing.md)\n" +
        "    * ADR: [Outside workspace](../../outside.md)\n" +
        "    * ADR: [Redirected](adr/redirected.md)\n");
    const panel = await open("linked-adr", project, "docs/work.md");
    const url = (destination, mount = panel.url) => {
        const endpoint = new URL("__polr/markdown/linked", mount);
        endpoint.searchParams.set("destination", destination);
        return endpoint;
    };
    const linked = url("adr/retry%20decision.md");
    await json(fetch(linked), 403);
    await json(fetch(linked, { headers: { ...markdownHeaders, Origin: "https://example.net" } }), 403);
    assert.deepEqual(await json(fetch(linked, { headers: markdownHeaders }), 200), { name: "docs/adr/retry decision.md", source: adr });
    assert.deepEqual(await json(fetch(url("../decision%28root%29.md"), { headers: markdownHeaders }), 200),
        { name: "decision(root).md", source: "# Shared root decision\n" });
    await json(fetch(url("adr/unlinked.md"), { headers: markdownHeaders }), 404);
    await json(fetch(url("adr/missing.md"), { headers: markdownHeaders }), 404);
    await json(fetch(url("../../outside.md"), { headers: markdownHeaders }), 422);
    await json(fetch(url("adr/redirected.md"), { headers: markdownHeaders }), 422);
    await status(fetch(new URL(`adr/${encodeURIComponent("adr/retry%20decision.md")}`, panel.url), { headers: markdownHeaders }), 404);
    await writeFile(join(project, "backlog.md"), mountedBacklog);
    const next = await json(chooseFile(new URL("file", panel.url), "backlog.md"), 200);
    await status(fetch(linked, { headers: markdownHeaders }), 404);
    const newAdr = url("adr/retry%20decision.md", new URL(next.url, panel.url));
    await json(fetch(newAdr, { headers: markdownHeaders }), 404);
});

test("the marketplace lists the plugin folder, and its manifest matches the entry", async () => {
    const catalog = JSON.parse(await readFile(new URL("../.github/plugin/marketplace.json", import.meta.url), "utf8"));
    const manifest = JSON.parse(await readFile(new URL("plugin.json", pluginRoot), "utf8"));
    const listed = catalog.plugins.find(({ name }) => name === manifest.name);
    assert.ok(listed && catalog.owner?.name, "The Copilot CLI requires a marketplace owner and a matching plugin entry.");
    assert.equal(new URL(`../${listed.source.replace(/\/*$/, "/")}`, import.meta.url).href, pluginRoot.href);
    assert.equal(`${manifest.name}@${catalog.name}`, "backlog@agentic");
    assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
    for (const field of ["version", "description"]) assert.equal(listed[field], manifest[field], `${field} differs`);
    assert.match(await readFile(new URL("skills/backlog/SKILL.md", pluginRoot), "utf8"), /^---\nname: backlog\n/);
});

test("the canvas icon and the plugin logo are PNGs inside their folders", async (t) => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const { open } = await setup(t, { shipped: true });
    const { canvas } = await open("icon");
    const icon = new URL(canvas.icon, shippedEntry);
    assert.ok(icon.href.startsWith(new URL(".", shippedEntry).href), "The runtime rejects an icon outside the extension folder.");
    assert.match(canvas.icon, /\.png$/);
    assert.deepEqual([...(await readFile(icon)).subarray(0, 8)], png);
    const manifest = JSON.parse(await readFile(new URL("plugin.json", pluginRoot), "utf8"));
    const logoPath = manifest.extensions?.["com.github.copilot"]?.logo;
    assert.ok(logoPath, "The app shows the plugin's logo on the canvas tab, not the canvas icon.");
    const logo = new URL(logoPath, pluginRoot);
    assert.ok(logo.href.startsWith(pluginRoot.href), "The logo must stay inside the plugin folder.");
    assert.deepEqual([...(await readFile(logo)).subarray(0, 8)], png);
});

test("every canvas file is below the repo-folder install size limit", async () => {
    const root = fileURLToPath(new URL(".", shippedEntry));
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const oversized = [];
    for (const entry of entries) {
        if (!entry.isFile()) continue;
        const path = join(entry.parentPath, entry.name);
        const { size } = await stat(path);
        if (size >= 1_000_000) oversized.push(`${relative(root, path)} (${size} bytes)`);
    }
    assert.deepEqual(oversized.sort(), [], "Repo-folder install requires files smaller than 1,000,000 bytes.");
});

test("agents plan, change, and finish a backlog through the tools while the canvas is closed", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    const file = join(project, "backlog.md");
    const areas = "# Plan\n\n## Task areas\n\n| Area | Covers |\n| --- | --- |\n| `DEPLOY` | Releases |\n";
    const gate = "\n## Quality gate\n\nCheck the result.\n\n---\n\n";
    await writeFile(file, `${areas}${gate}* (current) [ ] **M1:** Deploy\n  * [ ] **DEPLOY031:** Verify retries\n`);
    const panel = await open("planner");
    await panel.canvas.onClose(panel.context);
    let { revision } = await panel.call("backlog_read", {});
    for (const [tool, input, id] of [
        ["backlog_milestone", { op: "add", phase: "next", title: "Tune" }, "M2"],
        ["backlog_task", { op: "add", milestone: "M2", area: "CACHE", covers: "Caching", title: "Size it", note: "Stay under 1 GB." }, "CACHE001"],
        ["backlog_task", { op: "done", id: "DEPLOY031" }, "DEPLOY031"],
        ["backlog_milestone", { op: "done", id: "M1" }, "M1"],
    ]) {
        const saved = await panel.call(tool, { ...input, revision });
        assert.equal(saved.id, id, saved.textResultForLlm);
        assert.match(saved.revision, /^[0-9a-f]{12}$/);
        revision = saved.revision;
    }
    const saved = `${areas}| \`CACHE\` | Caching |\n${gate}* (next) [ ] **M2:** Tune\n  * [ ] **CACHE001:** Size it\n    * Note: Stay under 1 GB.\n` +
        "\n---\n\n## Archive\n\n* (done) [x] **M1:** Deploy\n  * [x] **DEPLOY031:** Verify retries\n";
    assert.equal(await readFile(file, "utf8"), saved);

    for (const [tool, input, message] of [
        ["backlog_milestone", { op: "delete", id: "M2" }, /Only an empty milestone/],
        ["backlog_task", { op: "add", milestone: "M2", area: "OTHER", title: "Uncovered" }, /OTHER is a new area/],
        ["backlog_task", { op: "delete", id: "M2" }, /M2 is not in this backlog/],
        ["backlog_task", { op: "delete", id: "M2", kind: "milestone" }, /doesn't take kind/],
        ["backlog_task", { op: "done", id: "CACHE001", file: "../outside.md" }, /outside this workspace/],
        ["backlog_task", { op: "done", id: "CACHE001", file: "missing.md" }, /not found/],
        ["backlog_task", { op: "done", id: "CACHE001", revision: revision.slice(1) }, /isn't its revision\. Call backlog_read/],
        ["backlog_read", { milestone: "M9" }, /no milestone M9\. Use one of: M2, M1/],
        ["backlog_read", { id: "M2" }, /no task M2\. Pass milestone to read a milestone/],
        ["backlog_read", { taskId: "CACHE001" }, /doesn't take taskId\. Use file, milestone, id\./],
    ]) {
        const refused = await panel.call(tool, tool === "backlog_read" ? input : { revision, ...input });
        assert.equal(refused.resultType, "failure");
        assert.match(refused.textResultForLlm, message);
    }
    const cancelled = await panel.call("backlog_task", { op: "done", id: "CACHE001", revision }, { signal: AbortSignal.abort() });
    assert.match(cancelled.textResultForLlm, /cancelled/);
    assert.equal(await readFile(file, "utf8"), saved);

    const hiddenTask = "* (current) [ ] **M1:** Deploy\n  * [x] **SYNC001:** Queue changes\n  * [ ] Write the docs\n";
    await writeFile(file, hiddenTask);
    const { warnings, revision: latest } = await panel.call("backlog_read", {});
    assert.match(warnings[0], /aren't shown: 3\./);
    assert.match((await panel.call("backlog_milestone", { op: "done", id: "M1", revision: latest })).textResultForLlm, /still has an open checkbox.*: 3\./);
    assert.equal(await readFile(file, "utf8"), hiddenTask);
});

test("a backlog with a legend opens, takes Live reports, and is shortened step by step when long", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    const file = join(project, "backlog.md");
    const lines = ["---", "legend:", '  milestone: "## {id} - {title}"', '  task: "- [ ] **{id}** {title} {details}"', "  needs-person: 🧑",
        "  current: Release 2", "---", "", "# Team backlog", "", "## Release 1 - Start", "", "- [ ] 🧑 **APP-1** Pick a name. Ask the owner.", "",
        "## Release 2 - Speed", "", "- [ ] **APP-2** Load faster: measure first.", "- [x] **APP-3** Cache pages", "", "## Later", "", "- [ ] **APP-4** Someday", ""];
    const initial = lines.join("\n");
    await writeFile(file, initial);
    const panel = await open("legend", project, "backlog.md");
    assert.ok(panel.pane, "The backlog opens in the full-page UI.");
    const whole = await panel.call("backlog_read", {});
    assert.equal(whole.hasLegend, true);
    assert.deepEqual(whole.milestones.map(({ id, title, phase, open, done }) => [id, title, phase, open, done]),
        [["Release 1", "Start", "future", 1, 0], ["Release 2", "Speed", "current", 1, 1], ["", "Later", "future", 1, 0]]);
    const [task] = whole.milestones[0].tasks;
    assert.deepEqual([task.title, task.needsPerson, task.fields.notes], ["Pick a name", true, ["Ask the owner."]]);

    const step = { kind: "update", stage: "building", step: "Measuring page loads." };
    await panel.report({ ...step, taskId: "APP-2" });
    await panel.report({ ...step, taskId: "APP-4" });
    assert.deepEqual((await panel.snapshot()).active.map(({ title }) => title).sort(), ["Later / Someday", "Release 2 Speed / Load faster"]);
    assert.equal((await panel.report({ ...step, taskId: "APP-3" })).resultType, "failure");
    assert.match((await panel.report({ ...step, taskId: "A".repeat(200) })).textResultForLlm, /must identify one/);
    const badLegend = /The legend in this file's front matter can't be used: task must look like/;
    await writeFile(file, initial.replace("{title} {details}", "{name}"));
    assert.match((await panel.report({ ...step, taskId: "APP-2" })).textResultForLlm, badLegend);
    assert.match((await json(fetch(panel.endpoint, { headers }), 422)).error, badLegend);
    await writeFile(file, initial);

    const { revision } = await panel.call("backlog_task", { op: "done", id: "APP-2", revision: whole.revision });
    assert.equal(await readFile(file, "utf8"), initial.replace("[ ] **APP-2**", "[x] **APP-2**"));
    const added = { op: "add", milestone: "Release 1", area: "APP", title: "New", revision };
    assert.match((await panel.call("backlog_task", added)).textResultForLlm, /Edit the file/);
    assert.deepEqual((await panel.snapshot()).active.map(({ taskId }) => taskId), ["APP-4"]);

    const many = Array.from({ length: 400 }, (_, i) => `- [ ] **BIG-${i}** Task ${i}. ${"More about it. ".repeat(10)}`).join("\n");
    await writeFile(file, initial.replace("## Later\n", `## Release 3 - Big\n\n### Loading\n\n${many}\n\n## Later\n`));
    const overview = await panel.call("backlog_read", {});
    assert.ok(JSON.stringify(overview).length < 2_000);
    assert.match(overview.omitted, /^Tasks.*Pass milestone/);
    assert.deepEqual(overview.milestones.map(({ id, open, tasks }) => [id, open, tasks]),
        [["Release 1", 1, undefined], ["Release 2", 1, undefined], ["Release 3", 400, undefined], ["", 1, undefined]]);
    const release = await panel.call("backlog_read", { milestone: "Release 3" });
    assert.match(release.omitted, /^Notes, dependencies, and ADR links.*Pass id/);
    assert.deepEqual(release.milestones[0].tasks[399], { id: "BIG-399", title: "Task 399", checkbox: " " });
    const one = await panel.call("backlog_read", { id: "BIG-7" });
    assert.deepEqual(one.milestones.map(({ id, open, tasks }) => [id, open, tasks.map((item) => item.id)]), [["Release 3", 400, ["BIG-7"]]]);
    assert.match(one.milestones[0].tasks[0].fields.notes[0], /^More about it\./);
    // Only the page needs the headings inside a milestone. Without them, agents' answers stay short.
    assert.equal(Object.hasOwn(one.milestones[0].tasks[0], "group"), false);

    const russian = Array.from({ length: 100 }, (_, i) => `- [ ] **RU-${i}** Задача ${i}. ${"Подробности. ".repeat(6)}`).join("\n");
    await writeFile(file, initial.replace("## Later\n", `## Release 3 - Big\n\n${russian}\n\n## Later\n`));
    const answer = JSON.stringify(await panel.call("backlog_read", {}));
    assert.ok(Buffer.byteLength(answer) <= 20_480, "Copilot moves an answer over 20,480 bytes to a file.");
});

test("tasks marked in another local copy show in Live and backlog_read without changing this file", async (t) => {
    const { root, open, project } = await setup(t, { shipped: true });
    const file = join(project, "backlog.md");
    await writeFile(file, mountedBacklog);
    const git = (...args) => {
        const settings = ["user.name=Test", "user.email=test@example.com", "commit.gpgsign=false", "core.autocrlf=false"];
        const { status: exit, stderr } = spawnSync("git", [...settings.flatMap((setting) => ["-c", setting]), ...args], { cwd: project });
        assert.equal(exit, 0, String(stderr));
    };
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "Start");
    git("worktree", "add", "-q", "-b", "retry", join(root, "copy"));

    const panel = await open("reader", project, "backlog.md");
    assert.match(panel.page, /data-live-marked/);
    assert.deepEqual((await panel.snapshot()).marked, []);
    assert.equal(Object.hasOwn(await panel.call("backlog_read", {}), "inProgressElsewhere"), false);

    // An agent there marks this file's task, and one that only its copy has.
    const added = "  * [ ] 🚧 **DEPLOY032:** Log each retry\n  * [ ] **DEPLOY033:** Later\n";
    await writeFile(join(root, "copy", "backlog.md"), mountedBacklog.replace("[ ] **DEPLOY031", "[ ] 🚧 **DEPLOY031") + added);
    const { marked, active } = await panel.snapshot();
    assert.deepEqual(marked.map(({ id, title, copy, savedAt }) => [id, title, copy, Number.isFinite(savedAt)]),
        [["DEPLOY031", "Verify retries", "retry", true], ["DEPLOY032", "Log each retry", "retry", true]]);
    assert.deepEqual(active, []);
    const { inProgressElsewhere, revision } = await panel.call("backlog_read", {});
    assert.deepEqual(inProgressElsewhere,
        [{ copy: "retry", id: "DEPLOY031", title: "Verify retries" }, { copy: "retry", id: "DEPLOY032", title: "Log each retry" }]);
    assert.equal(await readFile(file, "utf8"), mountedBacklog);

    // A task that this file has as done isn't in progress anymore, whatever the copy says.
    await panel.call("backlog_task", { op: "done", id: "DEPLOY031", revision });
    assert.deepEqual((await panel.snapshot()).marked.map(({ id }) => id), ["DEPLOY032"]);
    assert.deepEqual((await panel.call("backlog_read", {})).inProgressElsewhere.map(({ id }) => id), ["DEPLOY032"]);
});

test("a marked task keeps its Live reports, even when the adapter can't open the file", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    const file = join(project, "backlog.md");
    const marked = mountedBacklog.replace("[ ] **DEPLOY031", "[ ] 🚧 **DEPLOY031");
    await writeFile(file, marked);
    const panel = await open("worker", project, "backlog.md");
    assert.equal((await panel.report(update)).state, "active");
    const live = async () => {
        const { active, marked: tasks } = await panel.snapshot();
        return { reports: active.map(({ taskId }) => taskId), marked: tasks.map(({ id }) => id) };
    };
    assert.deepEqual(await live(), { reports: ["DEPLOY031"], marked: ["DEPLOY031"] });
    await writeFile(file, `${marked}  * [ ] **DEPLOY032:** One\n  * [ ] **DEPLOY032:** Its ID again\n`);
    assert.deepEqual(await live(), { reports: ["DEPLOY031"], marked: [] });
});

test("the shipped backlog UI opens full-page with Live and the real Markdown adapter", async (t) => {
    const { open, project } = await setup(t, { shipped: true });
    const note = "Keep the retry evidence.";
    const initial = `${mountedBacklog}    * Note: ${note}\n`;
    await writeFile(join(project, "backlog.md"), initial);
    const panel = await open("shipped", project, "backlog.md");
    const ui = new URL(panel.url);
    assert.equal(ui.search, "");
    assert.ok(ui.pathname.endsWith("/"));
    const response = await fetch(ui, { redirect: "manual" });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.doesNotMatch(html, /polr-canvas-(?:live|full-page)|class="backlog-ui-frame"/);
    assert.match(panel.page, /data-live-mode="active"/);
    await status(fetch(new URL("brand/polr-icon.png", ui)), 404);
    for (const [, asset] of html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)) {
        await status(fetch(new URL(asset, ui)), 200);
    }

    const endpoint = new URL("__polr/markdown", ui);
    const snapshot = await json(fetch(endpoint, { headers: markdownHeaders }), 200);
    const backlog = await panel.call("backlog_read", { file: "backlog.md" });
    assert.equal(backlog.file, "backlog.md");
    assert.equal(backlog.revision, snapshot.revision.slice(0, 12));
    assert.equal(snapshot.source, initial);
    const [task] = backlog.milestones[0].tasks;
    assert.deepEqual(task.fields.notes, [note]);
    assert.equal(Object.hasOwn(task, "note"), false);
    const rename = { op: "update", id: update.taskId, title: "Verify revision checks", revision: backlog.revision };
    await panel.call("backlog_task", rename);
    assert.match((await panel.call("backlog_task", rename)).textResultForLlm, /The file changed.* Call backlog_read/);
    const { revision } = await json(fetch(endpoint, { headers: markdownHeaders }), 200);
    const complete = () => fetch(endpoint, {
        method: "PATCH",
        headers: { ...markdownHeaders, Origin: ui.origin, "Content-Type": "application/json" },
        body: JSON.stringify({ revision, edit: { kind: "task", op: "done", id: update.taskId } }),
    });
    const source = initial.replace("[ ] **DEPLOY031:** Verify retries", "[x] **DEPLOY031:** Verify revision checks");
    assert.equal((await json(complete(), 200)).source, source);
    await json(complete(), 409);
    assert.equal(await readFile(join(project, "backlog.md"), "utf8"), source);
});
