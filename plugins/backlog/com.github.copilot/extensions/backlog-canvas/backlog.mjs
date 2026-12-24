import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

const filenames = ["Backlog.md", "BACKLOG.md", "backlog.md", "docs/backlog.md", "docs/Backlog.md"];
const maxBytes = 4 * 1024 * 1024;

async function readSource(path, name) {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const info = await file.stat();
        if (!info.isFile()) throw new Error(`${name} is not a regular file.`);
        if (info.size > maxBytes) throw new Error(`${name} exceeds the 4 MiB read limit.`);

        const buffer = Buffer.alloc(info.size + 1);
        let length = 0;
        while (length < buffer.length) {
            const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
            if (!bytesRead) return buffer.toString("utf8", 0, length);
            length += bytesRead;
        }
        throw new Error(`${name} changed while it was being read or exceeds the read limit. Refresh to try again.`);
    } finally {
        await file.close();
    }
}

function insideWorkspace(root, path, name) {
    const location = relative(root, path);
    if (!location || isAbsolute(location) || location === ".." || location.startsWith(`..${sep}`)) {
        throw new Error(`${name} points outside this workspace.`);
    }
    return path;
}

function relativeMarkdownPath(path) {
    if (isAbsolute(path) || /[\\:#?\u0000-\u001f\u007f]/.test(path) || !/\.md$/i.test(path)) return null;
    return path;
}

async function resolveWorkspacePath(root, path, name) {
    return insideWorkspace(root, await realpath(insideWorkspace(root, path, name)), name);
}

export function portableFileName(name) {
    return sep === "/" ? name : name.replaceAll(sep, "/");
}

async function readSelectedBacklog(root, name) {
    if (!relativeMarkdownPath(name)) throw new Error("Choose a project-relative Markdown path ending in .md.");
    const requested = resolve(root, name);
    const path = await resolveWorkspacePath(root, requested, name);
    if (!/\.md$/i.test(path)) throw new Error("The selected path does not point to a Markdown file.");
    return { name: portableFileName(relative(root, requested)), source: await readSource(path, name), path, root };
}

export async function findBacklog(directory, selection = "") {
    const root = await realpath(directory);
    if (selection) return readSelectedBacklog(root, selection);
    for (const name of filenames) {
        let path;
        try {
            path = await resolveWorkspacePath(root, resolve(root, name), name);
        } catch (error) {
            if (error.code === "ENOENT") continue;
            throw error;
        }
        return { name, source: await readSource(path, name), path, root };
    }
    return null;
}

export function adrPath(destination) {
    let path;
    try {
        path = decodeURIComponent(destination);
    } catch (error) {
        if (error instanceof URIError) return null;
        throw error;
    }
    return relativeMarkdownPath(path);
}

export async function readAdr(directory, backlogName, destination) {
    const name = adrPath(destination);
    if (!name) throw new Error("An ADR must link to a relative Markdown path.");
    const root = await realpath(directory);
    const path = await resolveWorkspacePath(root, resolve(root, dirname(backlogName), name), name);
    return { name, source: await readSource(path, name) };
}

const milestoneLine = /^[-*+] +\((current|next|future|done)\) +\[([ xX-])\] +\*\*(M\d+):\*\* +(.+)$/;
const taskId = "[A-Z]+(?:_[A-Z]+)*[0-9]{3}";
// A 🚧 after the checkbox marks work in progress.
const taskLine = new RegExp(String.raw`^ {2}[-*+] +\[([ xX-])\] +(?:🚧 +)?\*\*(${taskId}):\*\* +(.+)$`);
const taskRef = new RegExp("^`(" + taskId + ")`$");
const taskField = /^ {4}[-*+] +(Note|Depends on|ADR): +(.+)$/;
const adrLink = /^\[([^\]]+)\]\(([^)]+)\)$/;

export function status(check) {
    if (check === "-") return "skipped";
    return check.toLowerCase() === "x" ? "done" : "planned";
}

function addTaskField(task, field, value) {
    if (field === "Note") {
        task.notes.push(value);
    } else if (field === "Depends on") {
        const refs = value.split(",").map((part) => part.trim().match(taskRef)?.[1]);
        if (refs.every(Boolean)) task.dependsOn = [...new Set([...task.dependsOn, ...refs])];
    } else {
        const link = value.trim().match(adrLink);
        if (link) task.adrs.push({ label: link[1], destination: link[2] });
    }
}

function addTaskLine(milestone, task, line) {
    const item = line.match(taskLine);
    if (item) {
        const [, check, id, title] = item;
        const next = { id, title, status: status(check), notes: [], dependsOn: [], adrs: [] };
        milestone.tasks.push(next);
        return next;
    }
    if (!task || (line.trim() && !line.startsWith("    "))) return undefined;
    const field = line.match(taskField);
    if (field) addTaskField(task, field[1], field[2]);
    return task;
}

export function backlogTasks(doc) {
    return [...doc.active, ...doc.archive].flatMap((milestone) => milestone.tasks);
}

export function parseBacklog(source) {
    const doc = { title: "Backlog", intro: [], sections: [], active: [], archive: [], archiveIntro: [] };
    const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
    const first = lines.findIndex((line) => line.trim());
    const title = lines[first]?.match(/^# +(.+)$/);
    if (title) doc.title = title[1];

    let body = doc.intro;
    let milestone;
    let task;
    let archived = false;
    let fence;
    for (const line of lines.slice(title ? first + 1 : 0)) {
        const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
        if (fence || marker) {
            if (!fence) fence = marker[1];
            else if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
            body?.push(line);
            continue;
        }
        // A legend's milestones can be # headings, which end a section too.
        const heading = /^##? /.test(line) && /^##? +(.+)$/.exec(line.trimEnd());
        if (heading) {
            milestone = undefined;
            task = undefined;
            archived = heading[1].toLowerCase() === "archive";
            body = archived ? doc.archiveIntro : [];
            if (!archived) doc.sections.push({ title: heading[1], body });
            continue;
        }
        const item = line.match(milestoneLine);
        if (item) {
            const [, phase, check, id, title] = item;
            milestone = { phase, status: status(check), id, title, tasks: [] };
            (archived ? doc.archive : doc.active).push(milestone);
            body = undefined;
            task = undefined;
        } else if (milestone) {
            task = addTaskLine(milestone, task, line);
        } else if (line.trim() !== "---") {
            body.push(line);
        }
    }
    return doc;
}
