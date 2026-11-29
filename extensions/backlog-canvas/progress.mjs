import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const summaryLimit = 160;

function normalizeReport({ summary, etaMinutes }) {
    if (summary === null && etaMinutes === undefined) return null;
    if (typeof summary !== "string" || !summary.trim() || /[\u0000-\u001f\u007f\u2028\u2029]/.test(summary)
        || [...summary].length > summaryLimit) {
        throw new Error(`Use a single line of up to ${summaryLimit} characters, or null by itself to clear.`);
    }
    if (etaMinutes !== undefined && (!Number.isSafeInteger(etaMinutes) || etaMinutes < 1)) {
        throw new Error("Estimated minutes must be a positive whole number. Omit it if unknown.");
    }
    return etaMinutes === undefined ? { summary: summary.trim() } : { summary: summary.trim(), etaMinutes };
}

async function reportPath(workspacePath, create = false) {
    if (!workspacePath) throw new Error("Progress storage is not available in this session.");
    const root = await realpath(workspacePath);
    const files = join(root, "files");
    if (create) await mkdir(files, { recursive: true, mode: 0o700 });
    if (await realpath(files) !== files) throw new Error("The session's files directory is redirected.");
    return join(files, "backlog-canvas-progress.json");
}

export async function readProgress(workspacePath) {
    let text;
    try {
        const path = await reportPath(workspacePath);
        text = await readFile(path, { encoding: "utf8", flag: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK });
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
    const saved = JSON.parse(text);
    const report = normalizeReport(saved);
    if (!report || typeof saved.updatedAt !== "string" || !Number.isFinite(Date.parse(saved.updatedAt))) {
        throw new Error("The saved progress report is invalid.");
    }
    return { ...report, updatedAt: saved.updatedAt };
}

async function clearProgress(workspacePath) {
    try {
        await rm(await reportPath(workspacePath), { force: true });
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
    }
}

async function saveProgress(workspacePath, report) {
    const path = await reportPath(workspacePath, true);
    const temporary = `${path}.${randomUUID()}.tmp`;
    const updatedAt = new Date().toISOString();
    try {
        await writeFile(temporary, JSON.stringify({ ...report, updatedAt }) + "\n", { flag: "wx", mode: 0o600 });
        await rename(temporary, path);
    } finally {
        await rm(temporary, { force: true });
    }
}

export function makeProgressTool(workspaceFor) {
    return {
        name: "report_backlog_progress",
        description: "When doing backlog work, report current work to this session's Backlog canvas at start and meaningful changes, even if it is closed. Give a brief summary and estimate only if you have a basis for it. Clear with a null summary when finishing or stopping. Does not edit the backlog.",
        parameters: {
            type: "object",
            properties: {
                summary: { type: ["string", "null"], maxLength: summaryLimit, description: "One line of work, or null to clear." },
                etaMinutes: { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description: "Estimated minutes remaining, if known." },
            },
            required: ["summary"],
            additionalProperties: false,
        },
        handler: async (args, { sessionId }) => {
            try {
                const workspacePath = workspaceFor(sessionId);
                const report = normalizeReport(args);
                if (!report) {
                    await clearProgress(workspacePath);
                    return "Backlog progress cleared.";
                }
                await saveProgress(workspacePath, report);
                return "Backlog progress reported.";
            } catch (error) {
                return { resultType: "failure", textResultForLlm: `Could not report backlog progress: ${error.message}` };
            }
        },
    };
}
