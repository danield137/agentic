import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { canonicalUrl, loadDrawing, MAX_BYTES, saveStrokes } from "./storage.mjs";

const assets = new Map([
    ["", ["index.html", "text/html; charset=utf-8"]],
    ["app.js", ["app.js", "text/javascript; charset=utf-8"]],
    ["style.css", ["style.css", "text/css; charset=utf-8"]],
]);

async function readJson(request) {
    if (request.headers["content-type"] !== "application/json") throw new Error("Expected application/json.");
    let size = 0;
    const chunks = [];
    for await (const chunk of request) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new Error("Request exceeds the 2 MiB limit.");
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function json(response, status, value) {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(value));
}

async function route(request, response, context) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    const path = request.url?.split("?")[0];
    if (request.headers.host !== new URL(context.url).host || !path?.startsWith(context.prefix)) {
        return json(response, 404, { error: "Not found." });
    }
    const resource = path.slice(context.prefix.length);
    if (request.method === "GET" && resource === "state") {
        const drawing = loadDrawing(context.pageUrl, context.directory);
        if (!drawing) throw new Error("Saved drawing is missing. Reopen the canvas.");
        return json(response, 200, drawing);
    }
    if (request.method === "POST" && resource === "strokes") {
        if (request.headers.origin !== new URL(context.url).origin) {
            return json(response, 403, { error: "Origin rejected." });
        }
        const { revision, strokes } = await readJson(request);
        return json(response, 200, saveStrokes(context.pageUrl, revision, strokes, context.directory));
    }
    const asset = assets.get(resource);
    if (request.method !== "GET" || !asset) return json(response, 404, { error: "Not found." });
    response.setHeader("Content-Security-Policy", [
        "default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'",
        "frame-src http://localhost:* https://localhost:* http://127.0.0.1:* https://127.0.0.1:* http://[::1]:* https://[::1]:*",
        "base-uri 'none'", "form-action 'none'",
    ].join("; "));
    response.writeHead(200, { "Content-Type": asset[1] });
    response.end(readFileSync(new URL(asset[0], import.meta.url)));
}

export async function startServer(pageUrl, directory) {
    const context = {
        pageUrl: canonicalUrl(pageUrl), directory,
        prefix: `/${randomBytes(24).toString("hex")}/`, url: "",
    };
    const server = createServer((request, response) => {
        route(request, response, context).catch((error) => {
            if (!response.headersSent) json(response, 400, { error: error.message });
            else response.destroy(error);
        });
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    context.url = `http://127.0.0.1:${server.address().port}${context.prefix}`;
    return { server, url: context.url, pageUrl: context.pageUrl };
}
