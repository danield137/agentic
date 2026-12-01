import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const VERSION = "1.0.0";
export const MAX_BYTES = 2 * 1024 * 1024;
export const storageDirectory = join(
    process.env.COPILOT_HOME || join(homedir(), ".copilot"),
    "extensions", "page-annotator", "artifacts",
);

export function canonicalUrl(value) {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)
        || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        || url.username || url.password) {
        throw new Error("Use an http(s) local preview on localhost, 127.0.0.1 or [::1], without credentials.");
    }
    return url.href;
}

export function drawingPath(url, directory = storageDirectory) {
    return join(directory, `${createHash("sha256").update(canonicalUrl(url)).digest("hex")}.json`);
}

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

export function validateDrawing(drawing, url) {
    assert(drawing && drawing.formatVersion === 1,
        `Unsupported drawing format ${drawing?.formatVersion ?? "(missing)"}; this reader supports v1 only. File left unchanged.`);
    assert(drawing.pageUrl === canonicalUrl(url), "Drawing URL does not match this page.");
    assert(Number.isSafeInteger(drawing.revision) && drawing.revision >= 0, "Invalid drawing revision.");
    assert(drawing.coordinateSystem === "viewport-css-pixels", "Invalid coordinate system.");
    assert(Number.isInteger(drawing.viewport?.width) && drawing.viewport.width >= 240
        && drawing.viewport.width <= 3840 && Number.isInteger(drawing.viewport?.height)
        && drawing.viewport.height >= 200 && drawing.viewport.height <= 2160, "Invalid viewport.");
    assert(Array.isArray(drawing.strokes) && drawing.strokes.length <= 500, "Too many strokes (maximum 500).");
    for (const stroke of drawing.strokes) validateStroke(stroke, drawing.viewport);
    return drawing;
}

function validateStroke(stroke, viewport) {
    assert(stroke && typeof stroke.id === "string" && stroke.id.length <= 80, "Invalid stroke ID.");
    assert(Array.isArray(stroke.points) && stroke.points.length >= 1
        && stroke.points.length <= 5000, "Invalid stroke points (maximum 5000).");
    for (const point of stroke.points) {
        assert(Array.isArray(point) && point.length === 2
            && point.every(Number.isFinite) && point[0] >= 0 && point[1] >= 0
            && point[0] <= viewport.width && point[1] <= viewport.height, "Invalid point coordinates.");
    }
}

export function loadDrawing(url, directory = storageDirectory) {
    let text;
    try {
        text = readFileSync(drawingPath(url, directory), "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
    assert(Buffer.byteLength(text) <= MAX_BYTES, "Drawing exceeds the 2 MiB limit.");
    return validateDrawing(JSON.parse(text), url);
}

export function openDrawing(url, viewport, directory = storageDirectory) {
    return withLock(url, directory, () => {
        const existing = loadDrawing(url, directory);
        if (existing) return existing;
        const drawing = validateDrawing({
            formatVersion: 1, pageUrl: canonicalUrl(url), coordinateSystem: "viewport-css-pixels",
            viewport, revision: 0, strokes: [],
        }, url);
        persistDrawing(drawing, directory);
        return drawing;
    });
}

function withLock(url, directory, action) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const lock = `${drawingPath(url, directory)}.lock`;
    let descriptor;
    try { descriptor = openSync(lock, "wx", 0o600); }
    catch (error) {
        if (error.code === "EEXIST") throw new Error(`Drawing is locked by another writer. Retry; after a crash, remove the stale lock only when no writer is running: ${lock}`);
        throw error;
    }
    try { return action(); }
    finally { closeSync(descriptor); unlinkSync(lock); }
}

function persistDrawing(drawing, directory) {
    const text = JSON.stringify(drawing, null, 2);
    assert(Buffer.byteLength(text) <= MAX_BYTES, "Drawing exceeds the 2 MiB limit.");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const target = drawingPath(drawing.pageUrl, directory);
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
        renameSync(temporary, target);
    } finally {
        if (existsSync(temporary)) unlinkSync(temporary);
    }
}

export function saveStrokes(url, revision, strokes, directory = storageDirectory) {
    return withLock(url, directory, () => {
        const current = loadDrawing(url, directory);
        assert(current, "Drawing does not exist. Reopen the canvas.");
        assert(current.revision === revision, "Drawing changed in another panel. Reload saved marks before editing.");
        const next = validateDrawing({ ...current, revision: current.revision + 1, strokes }, url);
        persistDrawing(next, directory);
        return next;
    });
}
