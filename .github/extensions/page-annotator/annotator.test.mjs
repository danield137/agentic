import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { canonicalUrl, drawingPath, loadDrawing, openDrawing, saveStrokes } from "./storage.mjs";
import { startServer } from "./server.mjs";

const pageUrl = "http://localhost:3000/example?theme=dark#hero";
const viewport = { width: 800, height: 600 };
const strokes = [{ id: "mark-1", points: [[10, 20], [100, 200]] }];

function directory(t) {
    const path = mkdtempSync(join(tmpdir(), "page-annotator-test-"));
    t.after(() => rmSync(path, { recursive: true }));
    return path;
}

test("only canonical local preview URLs are accepted", () => {
    assert.equal(canonicalUrl("http://LOCALHOST:80"), "http://localhost/");
    assert.equal(canonicalUrl("https://[::1]:444/"), "https://[::1]:444/");
    for (const url of ["https://example.com", "file:///tmp/test.html", "http://localhost.evil.test",
        "http://user:password@localhost", "http://192.168.1.1", "javascript:alert(1)"]) {
        assert.throws(() => canonicalUrl(url));
    }
});

test("drawings persist by URL, retain viewport and reject stale edits", (t) => {
    const dir = directory(t);
    openDrawing(pageUrl, viewport, dir);
    const saved = saveStrokes(pageUrl, 0, strokes, dir);
    assert.deepEqual(loadDrawing(pageUrl, dir), saved);
    assert.deepEqual(openDrawing(pageUrl, { width: 1024, height: 640 }, dir), saved);
    assert.throws(() => saveStrokes(pageUrl, 0, [], dir), /another panel/);
    assert.equal(loadDrawing("http://localhost:3000/other", dir), null);
    assert.deepEqual(saveStrokes(pageUrl, 1, [], dir).strokes, []);
});

test("newer or corrupt drawings are never replaced", (t) => {
    const dir = directory(t);
    const initial = openDrawing(pageUrl, viewport, dir);
    const path = drawingPath(pageUrl, dir);
    for (const text of [JSON.stringify({ ...initial, formatVersion: 2 }), "{broken"]) {
        writeFileSync(path, text);
        assert.throws(() => openDrawing(pageUrl, viewport, dir));
        assert.throws(() => saveStrokes(pageUrl, 0, [], dir));
        assert.equal(readFileSync(path, "utf8"), text);
    }
});

test("invalid points and concurrent writer locks cannot overwrite saved marks", (t) => {
    const dir = directory(t);
    openDrawing(pageUrl, viewport, dir);
    assert.throws(() => saveStrokes(pageUrl, 0, [{ id: "bad", points: [[801, 20]] }], dir), /coordinates/);
    assert.equal(loadDrawing(pageUrl, dir).revision, 0);
    const lock = `${drawingPath(pageUrl, dir)}.lock`;
    writeFileSync(lock, "");
    assert.throws(() => saveStrokes(pageUrl, 0, strokes, dir), /locked/);
    assert.equal(loadDrawing(pageUrl, dir).revision, 0);
});

test("HTTP serves assets, saves/undoes marks and rejects foreign writes", async (t) => {
    const dir = directory(t);
    openDrawing(pageUrl, viewport, dir);
    const { server, url } = await startServer(pageUrl, dir);
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const origin = new URL(url).origin;
    assert.match(await (await fetch(url)).text(), /Page Annotator/);
    assert.match(await (await fetch(`${url}app.js`)).text(), /pointerdown/);
    assert.equal((await fetch(`${origin}/state`)).status, 404);
    const post = (body, from = origin) => fetch(`${url}strokes`, {
        method: "POST", headers: { "Content-Type": "application/json", Origin: from },
        body: JSON.stringify(body),
    });
    assert.equal((await post({ revision: 0, strokes }, "http://evil.test")).status, 403);
    assert.equal((await post({ revision: 0, strokes })).status, 200);
    assert.equal((await post({ revision: 0, strokes: [] })).status, 400);
    assert.deepEqual((await (await fetch(`${url}state`)).json()).strokes, strokes);
    assert.equal((await post({ revision: 1, strokes: [] })).status, 200);
    assert.deepEqual(loadDrawing(pageUrl, dir).strokes, []);
    rmSync(drawingPath(pageUrl, dir));
    const missing = await fetch(`${url}state`);
    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /missing/);
});
