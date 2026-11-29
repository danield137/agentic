import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { CanvasError, createCanvas, joinSession } from "@microsoft/copilot-sdk/extension";
import { editInput, loadBacklogUi, mountBacklogUi } from "./backlog-ui.mjs";
import { backlogTasks, findBacklog, parseBacklog, readAdr } from "./backlog.mjs";
import { liveArtifact, liveSnapshot, makeLiveTool, requestLiveControl } from "./live.mjs";
import { LiveError, liveScope } from "./live-store.mjs";
import { makeProgressTool, readProgress } from "./progress.mjs";
import { canvasVersion, renderAdrPage, renderLivePanel, renderPage } from "./render.mjs";

async function loadBundledUi() {
    try {
        return await loadBacklogUi(new URL("./backlog-ui/", import.meta.url));
    } catch (error) {
        process.stderr.write(`Backlog UI unavailable; using read-only backlog details: ${error.message}\n`);
        return null;
    }
}

const [stylesheet, clientScript, liveScript, backlogUi] = await Promise.all([
    readFile(new URL("./backlog.css", import.meta.url), "utf8"),
    readFile(new URL("./canvas.js", import.meta.url), "utf8"),
    readFile(new URL("./live.js", import.meta.url), "utf8"),
    loadBundledUi(),
]);
const servers = new Map();
let session;

function workspaceFor(sessionId) {
    return session && session.sessionId === sessionId ? session.workspacePath : undefined;
}

async function localDirectory(sessionId) {
    if (!session || session.sessionId !== sessionId || !session.rpc?.metadata?.snapshot) {
        throw new LiveError(403, "Live requires the reporting session's local workspace context.");
    }
    const snapshot = await session.rpc.metadata.snapshot();
    if (snapshot.sessionId !== sessionId || snapshot.isRemote !== false || !isAbsolute(snapshot.workingDirectory ?? "")) {
        throw new LiveError(403, "Live requires the reporting session's local workspace context.");
    }
    return snapshot.workingDirectory;
}

function send(res, status, type, body) {
    res.writeHead(status, {
        "Content-Type": `${type}; charset=utf-8`,
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src 'self'; base-uri 'none'; form-action 'self'",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
}

function sendJson(res, status, body) {
    return send(res, status, "application/json", JSON.stringify(body));
}

function backlogReadFailure({ code, message }) {
    if (code === "ENOENT") {
        return { status: 404, error: "The selected Markdown file was not found in this workspace." };
    }
    if (code) return { status: 500, error: `Could not read the backlog (${code}).` };
    return { status: 422, error: message };
}

function uiMount(context, backlog, current) {
    if (!backlog || !backlogUi) return null;
    if (current?.path === backlog.path && current.name === backlog.name && current.root === backlog.root) {
        return current;
    }
    const basePath = `${context.route}/${randomBytes(24).toString("hex")}`;
    return mountBacklogUi(backlogUi, basePath, backlog, (mount) => !context.selecting && context.view?.mount === mount);
}

function liveMount(context, backlog, previous) {
    if (!backlog) return null;
    const scope = liveScope(backlog);
    if (previous?.scope === scope && previous.file === backlog.name) return previous;
    return { scope, file: backlog.name, route: `${context.route}/${randomBytes(24).toString("hex")}/live` };
}

function createView(context, backlog, selection, previous) {
    const view = { backlog, selection, status: 200, live: liveMount(context, backlog, previous?.live) };
    try {
        view.mount = uiMount(context, backlog, previous?.mount);
    } catch (error) {
        if (!(error instanceof backlogUi.MarkdownBacklogError)) throw error;
        view.notice = `The backlog UI could not open this file: ${error.message}`;
    }
    return view;
}

async function loadView(context, selection) {
    const request = ++context.request;
    context.selecting = true;
    let view;
    try {
        const backlog = await findBacklog(context.directory, selection);
        view = createView(context, backlog, selection, context.view);
    } catch (failure) {
        view = { ...backlogReadFailure(failure), selection };
    }
    if (request === context.request) {
        context.view = view;
        context.selecting = false;
    }
    return view;
}

function uiPageUrl(mount, mode) {
    if (!mount) return undefined;
    if (!backlogUi.canvasLive) return `${mount.basePath}/`;
    const params = new URLSearchParams({ canvas: "1" });
    if (backlogUi.canvasFullPage) params.set("fullPage", "1");
    if (mode === "live") params.set("view", "live");
    return `${mount.basePath}/?${params}`;
}

function openedCanvasUrl({ context, origin }) {
    const { mount, selection } = context.view;
    if (mount && backlogUi.canvasFullPage) return new URL(uiPageUrl(mount), origin).href;
    const entry = new URL(context.route, origin);
    if (selection) entry.searchParams.set("file", selection);
    return entry.href;
}

function serveFullPage(res, mount, mode) {
    if (mode === "details") return send(res, 404, "text/plain", "Backlog details moved into the backlog UI.");
    res.setHeader("Location", uiPageUrl(mount, mode));
    return send(res, 302, "text/plain", "");
}

async function servePage(res, context, selection, mode) {
    const currentMount = backlogUi?.canvasFullPage && context.view?.mount;
    if (context.switchingFile || (currentMount && context.selecting)) {
        return send(res, 409, "text/plain", "A backlog file switch is already in progress.");
    }
    if (currentMount) return serveFullPage(res, currentMount, mode);
    const view = await loadView(context, selection);
    if (view !== context.view) return send(res, 409, "text/plain", "The selected backlog changed. Refresh the canvas.");
    if (view.mount && backlogUi.canvasFullPage) return serveFullPage(res, view.mount, mode);
    return send(res, view.status, "text/html", renderPage(context.route, {
        backlog: view.backlog,
        selection,
        error: view.error,
        notice: view.notice ?? (view.backlog && !backlogUi ? "The backlog UI is unavailable. Showing read-only backlog details." : undefined),
        uiUrl: uiPageUrl(view.mount, mode),
        uiLive: Boolean(view.mount && backlogUi.canvasLive),
        liveUrl: view.live?.route,
        details: mode === "details",
        live: mode === "live",
    }));
}

function linkedAdr(backlog, token) {
    return backlog && backlogTasks(parseBacklog(backlog.source)).flatMap((task) => task.adrs)
        .find(({ destination }) => encodeURIComponent(destination) === token);
}

function adrReadFailure(error) {
    if (error.code === "ENOENT") return [404, "The linked Markdown file was not found."];
    return [422, error.code ? `Could not read the ADR (${error.code}).` : error.message];
}

async function serveAdr(res, directory, route, token, selection, details) {
    let backlog;
    try {
        backlog = await findBacklog(directory, selection);
    } catch (failure) {
        const { status, error } = backlogReadFailure(failure);
        return send(res, status, "text/html", renderAdrPage(route, {
            label: "Backlog unavailable", error, selection, details,
        }));
    }
    const adr = linkedAdr(backlog, token);
    if (!adr) {
        return send(res, 404, "text/html", renderAdrPage(route, {
            label: "ADR not linked", error: "This decision record is not linked from the current backlog.", selection, details,
        }));
    }
    try {
        const file = await readAdr(directory, backlog.name, adr.destination);
        return send(res, 200, "text/html", renderAdrPage(route, { label: adr.label, file, selection, details }));
    } catch (error) {
        const [status, message] = adrReadFailure(error);
        return send(res, status, "text/html", renderAdrPage(route, { label: adr.label, error: message, selection, details }));
    }
}

async function serveProgress(res, sessionId, assertSelected = () => {}) {
    const workspacePath = workspaceFor(sessionId);
    if (!workspacePath) {
        return send(res, 503, "application/json", JSON.stringify({ error: "Progress storage is not available in this session." }));
    }
    const report = await readProgress(workspacePath);
    assertSelected();
    return send(res, 200, "application/json", JSON.stringify(report));
}

async function serveBacklogUi(req, res, target, mount) {
    if (mount.handle(req, res)) return;
    if (req.method !== "GET") return send(res, 405, "text/plain", "Unsupported backlog UI request.");
    const asset = await backlogUi.asset(target.pathname.slice(mount.basePath.length + 1));
    if (!asset) return send(res, 404, "text/plain", "Backlog UI asset not found.");
    return send(res, 200, asset.type, asset.body);
}

function requireSameOriginJson(req, origin, label) {
    if (req.headers.origin !== origin || req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
        throw new LiveError(403, `${label} requires a same-origin JSON request.`);
    }
}

async function jsonBody(req, label, limit = 1024) {
    if (Number(req.headers["content-length"]) > limit) throw new LiveError(413, `${label} input is too large.`);
    let size = 0;
    const chunks = [];
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > limit) throw new LiveError(413, `${label} input is too large.`);
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new LiveError(400, `${label} input is not valid JSON.`);
    }
}

async function resolveLiveSelection(context, mount) {
    const directory = await localDirectory(context.sessionId);
    let backlog;
    try {
        backlog = await findBacklog(directory, mount.file);
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    if (!backlog || liveScope(backlog) !== mount.scope || context.selecting || context.view?.live !== mount) {
        throw new LiveError(409, "The selected backlog changed. Reopen this view to use Live.");
    }
    return backlog;
}

function isCanvasOrigin(req, origin) {
    return req.socket.remoteAddress === "127.0.0.1" &&
        (!req.headers.origin || req.headers.origin === origin);
}

function assertCurrentMount(context, view) {
    if (context.selecting || context.view?.mount !== view.mount || context.view?.live !== view.live) {
        throw new LiveError(409, "The selected backlog changed. Reopen this view.");
    }
}

async function mountedBacklog(context, view) {
    const backlog = await resolveLiveSelection(context, view.live);
    assertCurrentMount(context, view);
    return backlog;
}

async function serveMountPage(req, res, target, origin, context, view, page) {
    if (!isCanvasOrigin(req, origin)) return send(res, 403, "text/plain", "Only the local canvas can open this page.");
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return send(res, 405, "text/plain", "Use GET to open this page.");
    }
    if (target.search) return send(res, 400, "text/plain", "This page does not accept query parameters.");
    try {
        await mountedBacklog(context, view);
        if (page === "progress") return await serveProgress(res, context.sessionId, () => assertCurrentMount(context, view));
        const progressUrl = backlogUi.canvasFullPage ? `${view.mount.basePath}/progress` : undefined;
        return send(res, 200, "text/html", renderLivePanel(context.route, view.live.route, progressUrl));
    } catch (error) {
        if (!(error instanceof LiveError)) throw error;
        return send(res, error.status, "text/plain", error.message);
    }
}

async function findCanvasBacklog(directory, selection) {
    try {
        return await findBacklog(directory, selection);
    } catch (failure) {
        const { status, error } = backlogReadFailure(failure);
        if (["EACCES", "EPERM", "ELOOP", "ENOTDIR", "ENAMETOOLONG"].includes(failure.code)) {
            throw new LiveError(422, error);
        }
        if (status === 500) throw failure;
        throw new LiveError(status, error);
    }
}

async function fileMenu(context, view) {
    const backlog = await mountedBacklog(context, view);
    let autoDetected = null;
    try {
        autoDetected = (await findCanvasBacklog(backlog.root))?.name ?? null;
    } catch (error) {
        if (!(error instanceof LiveError) || error.status !== 422) throw error;
        process.stderr.write("Auto-detected backlog could not be opened.\n");
    }
    assertCurrentMount(context, view);
    return { current: backlog.name, explicit: Boolean(context.view.selection), autoDetected, canvasVersion };
}

async function switchFile(req, origin, context, view) {
    requireSameOriginJson(req, origin, "File selection");
    if (context.selecting || context.switchingFile) throw new LiveError(409, "A backlog file switch is already in progress.");
    context.switchingFile = true;
    try {
        const input = await jsonBody(req, "File selection", 4096);
        if (!input || typeof input.file !== "string" || Object.keys(input).length !== 1) {
            throw new LiveError(400, "Send a file path or an empty string for auto-detection.");
        }
        const current = await mountedBacklog(context, view);
        const backlog = await findCanvasBacklog(current.root, input.file);
        if (!backlog) throw new LiveError(404, "No auto-detected Markdown backlog was found.");
        const next = createView(context, backlog, input.file);
        if (!next.mount) throw new LiveError(422, next.notice);
        assertCurrentMount(context, view);
        context.view = next;
        return { url: uiPageUrl(next.mount) };
    } finally {
        context.switchingFile = false;
    }
}

async function mountedAdr(context, view, token) {
    const backlog = await mountedBacklog(context, view);
    const adr = linkedAdr(backlog, token);
    if (!adr) throw new LiveError(404, "This decision record is not linked from the current backlog.");
    let file;
    try {
        file = await readAdr(backlog.root, backlog.name, adr.destination);
    } catch (error) {
        throw new LiveError(...adrReadFailure(error));
    }
    assertCurrentMount(context, view);
    const name = relative(backlog.root, resolve(backlog.root, dirname(backlog.name), file.name));
    return { label: adr.label, name, source: file.source };
}

async function serveMountData(req, res, target, origin, context, view, page) {
    if (!isCanvasOrigin(req, origin) || req.headers["x-backlog-canvas"] !== "1") {
        return sendJson(res, 403, { error: "Only the local canvas can access this backlog." });
    }
    const fileRoute = page === "file";
    if (target.search) return sendJson(res, fileRoute ? 400 : 422, { error: "This endpoint does not accept query parameters." });
    const switching = req.method === "POST" && fileRoute;
    if (!switching && req.method !== "GET") {
        res.setHeader("Allow", fileRoute ? "GET, POST" : "GET");
        return sendJson(res, 405, { error: "Unsupported backlog request method." });
    }
    try {
        const result = switching ? await switchFile(req, origin, context, view)
            : fileRoute ? await fileMenu(context, view) : await mountedAdr(context, view, page.slice("adr/".length));
        if (!switching) assertCurrentMount(context, view);
        return sendJson(res, 200, result);
    } catch (error) {
        if (error instanceof LiveError) {
            if (error.status === 413) res.setHeader("Connection", "close");
            return sendJson(res, error.status === 413 ? 400 : error.status, { error: error.message });
        }
        process.stderr.write(`Backlog file request failed: ${error.code ?? error.name}\n`);
        return sendJson(res, 500, { error: "Could not read the requested backlog content." });
    }
}

async function serveLive(req, res, target, origin, context, mount) {
    try {
        if (!isCanvasOrigin(req, origin) || req.headers["x-backlog-live"] !== "1") {
            throw new LiveError(403, "Only the local canvas can access Live reports.");
        }
        if (target.search) throw new LiveError(400, "Live does not accept a file or session in its URL.");
        const path = target.pathname.slice(mount.route.length);
        let input;
        if (req.method === "POST" && !path) {
            requireSameOriginJson(req, origin, "Live controls");
            input = await jsonBody(req, "Live control");
        }
        const backlog = await resolveLiveSelection(context, mount);
        const scope = mount.scope;
        const sessionId = context.sessionId;
        let response;
        if (req.method === "GET" && !path) response = liveSnapshot(backlog, scope, sessionId);
        else if (req.method === "POST" && !path) response = requestLiveControl(backlog, scope, sessionId, input);
        else if (req.method === "GET") {
            const artifact = path.match(/^\/([0-9a-f]{64})\/(diff|completion)$/);
            if (!artifact) throw new LiveError(404, "Live artifact not found.");
            response = liveArtifact(scope, sessionId, artifact[1], artifact[2]);
        } else throw new LiveError(405, "This Live operation is not supported.");
        return send(res, 200, "application/json", JSON.stringify(response));
    } catch (error) {
        if (!(error instanceof LiveError)) throw error;
        if (error.status === 413) res.setHeader("Connection", "close");
        return send(res, error.status, "application/json", JSON.stringify({ error: error.message }));
    }
}

async function serveRequest(req, res, authority, context) {
    if (req.headers.host !== authority) {
        return send(res, 403, "text/plain", "Only the local canvas can open this page.");
    }
    const origin = `http://${authority}`;
    const target = new URL(req.url, origin);
    if (target.origin !== origin) {
        return send(res, 400, "text/plain", "Choose one Markdown file in this canvas.");
    }
    const { directory, route, sessionId, view } = context;
    const mount = view?.mount;
    if (mount && target.pathname.startsWith(`${mount.basePath}/`)) {
        const page = target.pathname.slice(mount.basePath.length + 1);
        if ((page === "live-panel" && backlogUi.canvasLive) || (page === "progress" && backlogUi.canvasFullPage)) {
            return serveMountPage(req, res, target, origin, context, view, page);
        }
        if (backlogUi.canvasFullPage && (page === "file" || page.startsWith("adr/"))) {
            return serveMountData(req, res, target, origin, context, view, page);
        }
        return serveBacklogUi(req, res, target, mount);
    }
    if (backlogUi?.canvasFullPage && target.pathname.startsWith(`${route}/`) &&
        /^[^/]+\/(?:file|adr\/[^/]+)$/.test(target.pathname.slice(route.length + 1))) {
        return sendJson(res, 404, { error: "This backlog mount is no longer available." });
    }
    const live = view?.live;
    if (live && (target.pathname === live.route || target.pathname.startsWith(`${live.route}/`))) {
        return serveLive(req, res, target, origin, context, live);
    }
    if (target.searchParams.getAll("file").length > 1) {
        return send(res, 400, "text/plain", "Choose one Markdown file in this canvas.");
    }
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return send(res, 405, "text/plain", "Use a named edit on the selected backlog.");
    }
    const selection = target.searchParams.get("file") ?? "";
    const mode = target.searchParams.get("view");
    switch (target.pathname) {
        case route: return servePage(res, context, selection, mode);
        case `${route}/backlog.css`: return send(res, 200, "text/css", stylesheet);
        case `${route}/canvas.js`: return send(res, 200, "text/javascript", clientScript);
        case `${route}/live.js`: return send(res, 200, "text/javascript", liveScript);
        case `${route}/progress`: return serveProgress(res, sessionId);
    }
    const adrPrefix = `${route}/adr/`;
    if (target.pathname.startsWith(adrPrefix)) {
        return serveAdr(res, directory, route, target.pathname.slice(adrPrefix.length), selection, mode === "details");
    }
    return send(res, 404, "text/plain", "Canvas page not found.");
}

async function startServer(directory, sessionId, selection) {
    const route = `/${randomBytes(24).toString("hex")}`;
    const context = { directory, route, sessionId, request: 0 };
    await loadView(context, selection);
    const server = createServer((req, res) => {
        serveRequest(req, res, `127.0.0.1:${server.address()?.port}`, context).catch((error) => {
            process.stderr.write(`Backlog canvas request failed: ${error.message}\n`);
            send(res, 500, "text/plain", "Could not read the requested backlog content.");
        });
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            server.off("error", reject);
            resolve();
        });
    });
    return { server, context, origin: `http://127.0.0.1:${server.address().port}` };
}

async function openCanvas(ctx) {
    const directory = ctx.session?.workingDirectory;
    if (!directory || !isAbsolute(directory)) {
        throw new CanvasError("backlog_workspace_unavailable", "Open Backlog from a local project session.");
    }
    const key = ctx.instanceId;
    const existing = servers.get(key);
    const pending = existing ?? startServer(directory, ctx.sessionId, ctx.input?.file ?? "");
    servers.set(key, pending);
    let panel;
    try {
        panel = await pending;
    } catch (error) {
        if (servers.get(key) === pending) servers.delete(key);
        throw new CanvasError("backlog_server_failed", `Could not start the Backlog canvas: ${error.message}`);
    }
    const { context } = panel;
    if (context.sessionId !== ctx.sessionId || context.directory !== directory) {
        throw new CanvasError("backlog_workspace_unavailable", "Open a new Backlog canvas for this workspace.");
    }
    if (!context.view || context.selecting || context.switchingFile) {
        throw new CanvasError("backlog_stale", "The selected backlog is changing. Reopen the canvas.");
    }
    if (existing && backlogUi?.canvasFullPage) {
        const view = await loadView(context, context.view.selection);
        if (context.selecting || view !== context.view) {
            throw new CanvasError("backlog_stale", "The selected backlog is changing. Reopen the canvas.");
        }
    }
    return { title: "Backlog", url: openedCanvasUrl(panel) };
}

async function closeCanvas(ctx) {
    const pending = servers.get(ctx.instanceId);
    if (!pending) return;
    servers.delete(ctx.instanceId);
    const { server, context } = await pending;
    context.view = null;
    context.request++;
    await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
}

async function selectedMount(ctx) {
    const panel = await servers.get(ctx.instanceId);
    const mount = panel?.context.sessionId === ctx.sessionId && !panel.context.selecting && panel.context.view?.mount;
    if (!mount) throw new CanvasError("backlog_not_editable", "Open a supported workspace Markdown backlog in this canvas first.");
    return mount;
}

async function withBacklog(ctx, run) {
    const mount = await selectedMount(ctx);
    try {
        return { file: mount.name, ...run(mount) };
    } catch (error) {
        if (!(error instanceof backlogUi.MarkdownBacklogError)) throw error;
        throw new CanvasError(error.status === 409 ? "backlog_stale" : "backlog_edit_failed", error.message);
    }
}

session = await joinSession({
    tools: { definitions: [makeProgressTool(workspaceFor), makeLiveTool(localDirectory)] },
    canvases: { definitions: [createCanvas({
        id: "backlog-canvas",
        displayName: "Backlog",
        description: "Open the current project's Markdown backlog and Live task reports, with named edits when available.",
        inputSchema: {
            type: "object",
            properties: { file: { type: "string", minLength: 1, description: "Workspace-relative Markdown file; omit to auto-detect." } },
            additionalProperties: false,
        },
        actions: [
            {
                name: "read_backlog",
                description: "Read the selected file's milestone and task snapshot and revision before editing it.",
                handler: (ctx) => withBacklog(ctx, (mount) => mount.read()),
            },
            {
                name: "edit_backlog",
                description: "Apply one requested title, task completion/reopen, or task move using the selected file and revision from read_backlog. Do not retry stale edits without reading again.",
                inputSchema: editInput,
                handler: (ctx) => withBacklog(ctx, (mount) => {
                    const { file, revision, edit } = ctx.input;
                    if (file !== mount.name) throw new CanvasError("backlog_stale", "The canvas selected a different file. Read it again before editing.");
                    return mount.edit(revision, edit);
                }),
            },
        ],
        open: openCanvas,
        onClose: closeCanvas,
    })] },
});
