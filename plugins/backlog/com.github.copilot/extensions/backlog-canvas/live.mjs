import { findBacklog } from "./backlog.mjs";
import { completeLiveReport, liveBacklog, maxRules, updateEvidence } from "./live-rules.mjs";
import { changeLiveReport, listLiveReports, LiveError, liveKey, liveRevision, liveScope, readLiveReport } from "./live-store.mjs";

const text = (maxLength, pattern = "\\S") => ({ type: "string", minLength: 1, maxLength, pattern });
const choice = (...values) => ({ type: "string", enum: values });
const object = (properties, required) => ({ type: "object", properties, required, additionalProperties: false });
const sha = text(64, "^[0-9a-f]{64}$");
const revision = text(32, "^[0-9a-f]{32}$");
const githubRepo = String.raw`https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\.\.?/)[A-Za-z0-9_.-]{1,100}`;
const pullRequestUrl = text(240, `^${githubRepo}/pull/[1-9][0-9]{0,14}$`);
const commitUrl = text(240, `^${githubRepo}/commit/[0-9a-f]{40}$`);
const evidence = object({
    revision: sha,
    entries: {
        type: "array", maxItems: maxRules,
        items: object({ key: text(32, "^(quality|protocol|response)-[1-9][0-9]?$"), value: text(1600) }, ["key", "value"]),
    },
}, ["revision", "entries"]);

function operation(kind, properties, required) {
    return object({
        kind: choice(kind),
        file: text(400),
        taskId: text(200, "^\\S+$"),
        ...properties,
    }, ["kind", "taskId", ...required]);
}

const operations = {
    checkpoint: operation("checkpoint", {}, []),
    update: operation("update", {
        revision,
        stage: text(32, "^[A-Za-z][A-Za-z0-9-]*$"),
        step: text(400),
        etaMinutes: { type: "integer", minimum: 1, maximum: 10080 },
        etaReason: text(200),
        pullRequestUrl,
        commitUrl,
        diff: text(12000),
        share: { type: "boolean" },
        evidence,
    }, ["stage", "step"]),
    acknowledge: operation("acknowledge", { requestId: revision }, ["requestId"]),
    complete: operation("complete", { revision, summary: text(1600), evidence }, ["revision", "summary", "evidence"]),
};
const controlInput = object({ id: sha, revision, action: choice("pause", "resume") }, ["id", "revision", "action"]);

function validString(value, schema) {
    return typeof value === "string" && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) &&
        (!schema.enum || schema.enum.includes(value)) &&
        (!schema.pattern || (value.length >= schema.minLength && value.length <= schema.maxLength &&
            new RegExp(schema.pattern).test(value)));
}

function validate(value, schema, name) {
    if (schema.type === "object" && value && typeof value === "object" && !Array.isArray(value)) {
        for (const key of schema.required) {
            if (!Object.hasOwn(value, key)) throw new LiveError(422, `${name}.${key} is required.`);
        }
        for (const [key, field] of Object.entries(value)) {
            if (!Object.hasOwn(schema.properties, key)) throw new LiveError(422, `${name} has an unexpected field.`);
            validate(field, schema.properties[key], `${name}.${key}`);
        }
        return;
    }
    if (schema.type === "array" && Array.isArray(value) && value.length <= schema.maxItems) {
        value.forEach((item, index) => validate(item, schema.items, `${name}[${index}]`));
        return;
    }
    if (schema.type === "string" && validString(value, schema)) return;
    if (schema.type === "integer" && Number.isSafeInteger(value) && value >= schema.minimum && value <= schema.maximum) return;
    if (schema.type === "boolean" && typeof value === "boolean") return;
    throw new LiveError(422, `${name} is invalid or exceeds its limit.`);
}

const ownerKey = (sessionId) => liveKey("session", sessionId);
const workState = (record) => ({ pause: "pausing", resume: "resuming" })[record?.request?.action] ?? record?.state ?? "unreported";
const visibleTo = (record, owner) => record && (record.owner === owner || record.shared === true);
const controlRevision = (record, title) => liveKey(record.revision, title).slice(0, 32);

function taskFor(tasks, id) {
    const task = tasks.get(id);
    if (!task || task.skipped) throw new LiveError(422, `${id} must identify one non-skipped task in the selected backlog.`);
    return task;
}

function postedUpdate(input, at) {
    const { stage, step, etaMinutes, etaReason } = input;
    if (/[\r\n]/.test(step) || (etaReason && /[\r\n]/.test(etaReason))) {
        throw new LiveError(422, "Live steps and ETA reasons must each fit on one line.");
    }
    if ((etaMinutes !== undefined) !== Boolean(etaReason)) throw new LiveError(422, "Post ETA minutes and a reason together.");
    return { stage, step: step.trim(), at, ...(etaReason && { etaMinutes, etaReason: etaReason.trim() }) };
}

function reportUpdate(current, input, task, rules, owner, reporter) {
    if (!task.open) throw new LiveError(422, "Start or update Live work only on an open backlog task.");
    const note = postedUpdate(input, new Date().toISOString());
    for (const url of [input.pullRequestUrl, input.commitUrl]) {
        if (url && new URL(url).href !== url) throw new LiveError(422, "Use a canonical GitHub PR or published commit URL.");
    }
    return {
        ...current, owner, reporter, taskId: input.taskId, state: "active",
        shared: input.share ?? current?.shared ?? false,
        pullRequestUrl: input.pullRequestUrl ?? current?.pullRequestUrl,
        commitUrl: input.commitUrl ?? current?.commitUrl,
        diff: input.diff ?? current?.diff,
        updates: [...(current?.updates ?? []), note].slice(-5),
        evidence: updateEvidence(rules, current?.evidence, input.evidence),
    };
}

function acknowledge(current, requestId) {
    if (!current.request || current.request.id !== requestId) {
        throw new LiveError(409, "That control request is no longer pending. Read the checkpoint.");
    }
    const state = current.request.action === "pause" ? "paused" : "active";
    return { ...current, state, request: undefined };
}

function requireCurrent(record, owner, reporter) {
    if (!record || record.owner !== owner || record.reporter !== reporter) {
        throw new LiveError(record ? 403 : 404, "Only the reporting agent can change this Live report.");
    }
    return record;
}

function changeFromTool(current, input, task, rules, owner, reporter) {
    if (current || input.kind !== "update") requireCurrent(current, owner, reporter);
    if (input.kind === "acknowledge") return acknowledge(current, input.requestId);
    if (current?.revision !== input.revision) throw new LiveError(409, "The Live report changed. Read the checkpoint before retrying.");
    if (current && (current.state !== "active" || current.request)) {
        throw new LiveError(409, "This report is completed or waiting on pause/resume. Read the checkpoint.");
    }
    if (input.kind === "update") return reportUpdate(current, input, task, rules, owner, reporter);
    return { ...current, state: "completed", evidence: undefined, completion: completeLiveReport(rules, current, input, task, new Date().toISOString()) };
}

function checkpointResult(backlog, taskId, task, rules, report) {
    const keys = new Set((report?.evidence?.revision === rules.revision ? report.evidence.entries : []).map(({ key }) => key));
    const next = {
        pausing: "At a safe checkpoint, acknowledge the pending pause. Then stop working on this task.",
        paused: "Stay paused. Check again when asked to continue; acknowledge the pending resume before doing more work.",
        resuming: "Acknowledge this exact resume request at a checkpoint before continuing.",
    }[workState(report)];
    return {
        file: backlog.name, taskId, title: task.title, state: workState(report),
        revision: report?.revision, request: report?.request, next,
        requirements: rules,
        missing: report?.completion ? [] : rules.items.filter(({ key }) => !keys.has(key)).map(({ key }) => key),
        ...(report?.completion && { markdownChanged: false, summary: report.completion.summary }),
    };
}

async function reportTask(input, invocation, localDirectory, loadLegendMilestones) {
    if (!input || !Object.hasOwn(operations, input.kind)) throw new LiveError(422, "Choose checkpoint, update, acknowledge, or complete.");
    validate(input, operations[input.kind], "report");
    const directory = await localDirectory(invocation.sessionId);
    let backlog;
    try {
        backlog = await findBacklog(directory, input.file);
    } catch (error) {
        if (error.code === "ENOENT") throw new LiveError(404, "The selected Markdown backlog does not exist in this workspace.");
        if (error.code) throw error;
        throw new LiveError(422, error.message);
    }
    if (!backlog) throw new LiveError(404, "No workspace Markdown backlog was found.");
    if (invocation.signal?.aborted) throw new LiveError(409, "The report call is no longer active.");
    const { tasks, rules } = liveBacklog(backlog.source, loadLegendMilestones(backlog));
    const task = taskFor(tasks, input.taskId);
    const scope = liveScope(backlog);
    const owner = ownerKey(invocation.sessionId);
    const reporter = liveKey(invocation.agentId ?? "root");
    const id = liveKey(owner, input.taskId);
    let report;
    if (input.kind === "checkpoint") {
        report = readLiveReport(scope, id);
        if (report) requireCurrent(report, owner, reporter);
    } else {
        report = changeLiveReport(scope, id, (current) => changeFromTool(current, input, task, rules, owner, reporter));
    }
    return checkpointResult(backlog, input.taskId, task, rules, report);
}

export function makeLiveTool(localDirectory, loadLegendMilestones) {
    return {
        name: "report_backlog_task",
        description: "Report Live work on one task in this local backlog. Checkpoint before starting and at safe boundaries; acknowledge the exact pause or resume request and honor it. Complete only with concrete evidence for the current rules. Share only when explicitly authorized.",
        parameters: { type: "object", oneOf: Object.values(operations) },
        async handler(input, invocation) {
            try {
                return JSON.stringify(await reportTask(input, invocation, localDirectory, loadLegendMilestones));
            } catch (error) {
                if (error instanceof LiveError) return { resultType: "failure", textResultForLlm: error.message };
                process.stderr.write(`Backlog Live report failed: ${error.code ?? error.name}\n`);
                return { resultType: "failure", textResultForLlm: "Could not read the selected backlog or save the Live report." };
            }
        },
    };
}

function liveRow(report, title, owner, rules) {
    return {
        id: report.id, taskId: report.taskId, title, mine: report.owner === owner,
        state: workState(report), revision: controlRevision(report, title), updates: report.updates,
        pullRequestUrl: report.pullRequestUrl, commitUrl: report.commitUrl,
        hasDiff: Boolean(report.diff), completedAt: report.completion?.at,
        evidence: report.evidence?.revision === rules.revision ? report.evidence.entries : [],
    };
}

export function liveSnapshot(backlog, scope, sessionId) {
    const owner = ownerKey(sessionId);
    const { tasks, rules } = liveBacklog(backlog.source, backlog.legendMilestones);
    const active = [];
    const completed = [];
    for (const report of listLiveReports(scope)) {
        if (!visibleTo(report, owner)) continue;
        const task = tasks.get(report.taskId);
        if (report.completion) completed.push(liveRow(report, report.completion.title, owner, rules));
        else if (task?.open) active.push(liveRow(report, task.title, owner, rules));
    }
    active.sort((a, b) => b.updates.at(-1).at.localeCompare(a.updates.at(-1).at));
    completed.sort((a, b) => b.completedAt.localeCompare(a.completedAt));
    return { active, completed, rules: rules.items, rulesRevision: rules.revision };
}

export function liveArtifact(scope, sessionId, id, artifact) {
    const report = readLiveReport(scope, id);
    const value = visibleTo(report, ownerKey(sessionId)) && report[artifact];
    if (!value) throw new LiveError(404, "That Live artifact is not available in this backlog.");
    return value;
}

function requestCommand(current, input, tasks, owner) {
    if (!visibleTo(current, owner)) throw new LiveError(404, "That Live report is not available in this backlog.");
    if (current.owner !== owner) throw new LiveError(403, "Shared reports are view-only in this session.");
    const task = tasks.get(current.taskId);
    if (!task?.open || controlRevision(current, task.title) !== input.revision) {
        throw new LiveError(409, "The Live report or selected task changed. Refresh before requesting control.");
    }
    const expected = input.action === "pause" ? "active" : "paused";
    if (workState(current) !== expected) throw new LiveError(409, "That operation is no longer available.");
    return { ...current, request: { id: liveRevision(), action: input.action } };
}

export function requestLiveControl(backlog, scope, sessionId, input) {
    validate(input, controlInput, "control");
    const owner = ownerKey(sessionId);
    if (!visibleTo(readLiveReport(scope, input.id), owner)) throw new LiveError(404, "That Live report is not available in this backlog.");
    const { tasks } = liveBacklog(backlog.source, backlog.legendMilestones);
    const record = changeLiveReport(scope, input.id, (current) => requestCommand(current, input, tasks, owner));
    return { state: workState(record), revision: controlRevision(record, tasks.get(record.taskId).title) };
}
