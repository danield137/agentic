import { realpathSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { portableFileName } from "./backlog.mjs";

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

const id = { type: "string", minLength: 1, maxLength: 200 };

export const editInput = {
    type: "object",
    properties: {
        file: { type: "string", minLength: 1 },
        revision: { type: "string", pattern: "^[0-9a-f]{64}$" },
        edit: {
            oneOf: [
                {
                    type: "object",
                    properties: {
                        kind: { type: "string", const: "update" },
                        id,
                        title: { type: "string", maxLength: 8000 },
                        completed: { type: "boolean" },
                    },
                    required: ["kind", "id"],
                    additionalProperties: false,
                },
                {
                    type: "object",
                    properties: {
                        kind: { type: "string", const: "move-task" },
                        id,
                        milestoneId: id,
                        afterId: { type: ["string", "null"], minLength: 1, maxLength: 200 },
                    },
                    required: ["kind", "id", "milestoneId", "afterId"],
                    additionalProperties: false,
                },
            ],
        },
    },
    required: ["file", "revision", "edit"],
    additionalProperties: false,
};
