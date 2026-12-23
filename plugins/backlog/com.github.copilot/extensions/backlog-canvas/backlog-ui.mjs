import { realpathSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { portableFileName, status } from "./backlog.mjs";

const mediaTypes = new Map([
    [".html", "text/html"],
    [".js", "text/javascript"],
    [".css", "text/css"],
    [".png", "image/png"],
    [".svg", "image/svg+xml"],
    [".ico", "image/x-icon"],
    [".txt", "text/plain"],
    [".woff2", "font/woff2"],
]);

async function indexAssets(directory, assets = new Map(), prefix = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        const key = `${prefix}${entry.name}`;
        if (entry.isDirectory()) {
            await indexAssets(path, assets, `${key}/`);
        } else if (entry.isFile()) {
            const type = mediaTypes.get(extname(entry.name));
            if (type) assets.set(key, { path, type });
        }
    }
    return assets;
}

export async function loadBacklogUi(bundle) {
    const assets = await indexAssets(fileURLToPath(new URL("web/", bundle)));
    if (!assets.has("index.html")) throw new Error("The backlog UI is missing index.html.");
    const backend = await import(new URL("markdown-backlog.mjs", bundle).href);
    for (const name of ["createMarkdownBacklog", "createMarkdownHandler", "MarkdownBacklogError"]) {
        if (typeof backend[name] !== "function") throw new Error(`The backlog UI is missing ${name}.`);
    }
    return {
        ...backend,
        async asset(key) {
            const entry = assets.get(key || "index.html");
            if (!entry) return null;
            return { type: entry.type, body: await readFile(entry.path) };
        },
    };
}

function assertLocation(file, StaleError) {
    let unchanged;
    try {
        unchanged = realpathSync(file.root) === file.root && realpathSync(file.path) === file.path;
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
    if (!unchanged) throw new StaleError(409, "The selected file moved. Select it again before editing.");
}

export function mountBacklogUi(ui, basePath, file, isCurrent) {
    const { MarkdownBacklogError } = ui;
    assertLocation(file, MarkdownBacklogError);
    const backlog = ui.createMarkdownBacklog(file.path, { root: file.root });
    backlog.read();
    const mount = { basePath, name: file.name, path: file.path, root: file.root };
    function assertSelected() {
        if (!isCurrent(mount)) throw new MarkdownBacklogError(409, "This canvas is no longer showing that file.");
        assertLocation(file, MarkdownBacklogError);
    }
    const guarded = {
        read() {
            assertSelected();
            return backlog.read();
        },
        edit(revision, intent) {
            assertSelected();
            return backlog.edit(revision, intent);
        },
        readAdr(destination) {
            assertSelected();
            const adr = backlog.readAdr(destination);
            return { ...adr, name: portableFileName(adr.name) };
        },
    };
    return Object.assign(mount, guarded, {
        handle: ui.createMarkdownHandler(guarded, { basePath }),
    });
}

// Live's own parser knows only the backlog skill's format, so it takes a backlog with a legend from the adapter.
// The adapter reads a file more slowly, so files without a legend don't go through it.
export function readLegendMilestones(ui, file, mount) {
    if (!/^\uFEFF?---\s/.test(file.source) || !/^legend:/m.test(file.source)) return undefined;
    const { hasLegend, milestones } = (mount ?? ui.createMarkdownBacklog(file.path, { root: file.root })).read();
    if (!hasLegend) return undefined;
    return milestones.map((milestone) => ({
        ...milestone, status: status(milestone.checkbox),
        tasks: milestone.tasks.map((task) => ({ ...task, status: status(task.checkbox) })),
    }));
}
