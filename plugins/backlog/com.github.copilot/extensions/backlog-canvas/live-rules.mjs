import { parseBacklog } from "./backlog.mjs";
import { LiveError, liveKey } from "./live-store.mjs";

const ruleSections = new Map([
    ["quality gate", "quality"],
    ["work protocol", "protocol"],
    ["response format", "response"],
]);
export const maxRules = 48;
const maxPromptLength = 1400;
const listMarker = /^\s*(?:[-+*]|\d{1,4}[.)])\s+(?:\[[ xX-]\]\s+)?/;
const fieldLabel = /^(?:\*\*)?[\p{L}][\p{L}\p{N}\s_()-]{0,72}(?:\*\*)?:(?:\*\*)?(?:\s|$)/u;
const tableSeparator = /^\|[-:|\s]+$/;

function markdownBlocks(lines, group) {
    const blocks = [];
    let parts = [];
    let fence;
    function flush() {
        if (parts.length) blocks.push(parts.join(" "));
        parts = [];
    }
    for (const [index, line] of lines.entries()) {
        const marker = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
        if (marker) {
            if (!fence) fence = marker[1];
            else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
            continue;
        }
        const text = line.trim();
        if (!text) {
            if (!fence) flush();
            continue;
        }
        if (text.startsWith("|")) {
            flush();
            if (!tableSeparator.test(text) && !tableSeparator.test(lines[index + 1]?.trim() ?? "")) {
                blocks.push(text.slice(1).replace(/\|$/, "").split("|").map((cell) => cell.trim()).filter(Boolean).join(" - "));
            }
            continue;
        }
        const prefix = line.match(listMarker)?.[0] ?? line.match(/^\s*#{3,6}\s+/)?.[0];
        if (prefix || (group === "response" && fieldLabel.test(text))) flush();
        parts.push(prefix ? line.slice(prefix.length).trim() : text);
    }
    flush();
    return blocks.filter(Boolean);
}

function qualityChainSteps(blocks) {
    const prompts = [];
    for (const text of blocks) {
        for (const [, bold] of text.matchAll(/\*\*([^*]+)\*\*/g)) {
            const steps = bold.split(" -> ").map((step) => step.trim());
            if (steps.length < 2 || !steps.every(Boolean)) continue;
            for (const [index, step] of steps.entries()) prompts.push(`Step ${index + 1}: ${step}`);
        }
    }
    return prompts;
}

function requirementTexts(blocks, group) {
    if (group === "quality") {
        const steps = qualityChainSteps(blocks);
        if (steps.length) return steps;
    }
    if (group !== "response") return blocks;
    return blocks.filter((text) => !/^optional:|\(optional\)(?:\s*[:–-]|\s*$)/i.test(text.replace(/\*\*/g, "")));
}

export function liveRules(sections) {
    const counts = new Map();
    const items = [];
    const relevant = [];
    for (const { title, body } of sections) {
        const group = ruleSections.get(title.trim().toLowerCase());
        if (!group) continue;
        // Finishing the last active milestone leaves an extra blank line here, which doesn't change a rule.
        relevant.push([group, body.filter((line) => line.trim())]);
        for (const prompt of requirementTexts(markdownBlocks(body, group), group)) {
            const number = (counts.get(group) ?? 0) + 1;
            counts.set(group, number);
            items.push({ key: `${group}-${number}`, group, prompt });
        }
    }
    if (items.length > maxRules || items.some(({ prompt }) => prompt.length > maxPromptLength)) {
        throw new LiveError(422, "Backlog rules exceed Live's evidence limits. No completion can be accepted for this file.");
    }
    // Evidence keys are ordinal, so a change in how rules are interpreted must invalidate them too.
    return { revision: liveKey(relevant, items), items };
}

export function liveBacklog(source, legendMilestones) {
    const doc = { ...parseBacklog(source), ...(legendMilestones && { active: legendMilestones, archive: [] }) };
    const tasks = new Map();
    for (const [milestones, active] of [[doc.active, true], [doc.archive, false]]) {
        for (const milestone of milestones) {
            for (const task of milestone.tasks) {
                tasks.set(task.id, tasks.has(task.id) ? null : {
                    title: `${milestone.id} ${milestone.title} / ${task.title}`.trimStart(),
                    open: active && milestone.phase !== "done" && milestone.status === "planned" && task.status === "planned",
                    skipped: task.status === "skipped",
                });
            }
        }
    }
    return { tasks, rules: liveRules(doc.sections) };
}

function hasResult(value, prompt = "") {
    const text = value.trim();
    const normalize = (input) => input.trim().replace(/[\s.!?*`:_-]+$/g, "").toLowerCase();
    const normalized = normalize(text);
    return /[\p{L}\p{N}]/u.test(normalized) && normalized !== normalize(prompt) &&
        !/^(?:n\/a|none|pending|todo|tbd|unknown|done|complete|completed|pass|passed|fail|failed|yes|no|ok|not yet|not run)$/.test(normalized) &&
        !/(?:[:=]\s*|\b(?:after|result|output)\s+)(?:pending|todo|tbd|unknown|n\/a)(?:$|[.,;\n])/i.test(text);
}

export function updateEvidence(rules, saved, incoming) {
    const prior = saved?.revision === rules.revision ? saved.entries : [];
    if (!incoming) return { revision: rules.revision, entries: prior };
    if (incoming.revision !== rules.revision) throw new LiveError(409, "Backlog rules changed. Read the checkpoint and supply evidence for the current rules.");
    const prompts = new Map(rules.items.map(({ key, prompt }) => [key, prompt]));
    const results = new Map(prior.map(({ key, value }) => [key, value]));
    const seen = new Set();
    for (const { key, value } of incoming.entries) {
        if (!prompts.has(key) || seen.has(key)) throw new LiveError(422, `Unknown or duplicate evidence key: ${key}. Read the current checkpoint.`);
        if (!hasResult(value, prompts.get(key))) throw new LiveError(422, `${key} needs a concrete result: ${prompts.get(key)}`);
        results.set(key, value.trim());
        seen.add(key);
    }
    return { revision: rules.revision, entries: [...results].map(([key, value]) => ({ key, value })) };
}

export function completeLiveReport(rules, record, input, task, at) {
    const evidence = updateEvidence(rules, record.evidence, input.evidence);
    const results = new Map(evidence.entries.map(({ key, value }) => [key, value]));
    const missing = rules.items.filter(({ key }) => !results.has(key));
    const summary = input.summary.trim();
    if (missing.length || !hasResult(summary)) {
        const labels = missing.map(({ key, prompt }) => `${key}: ${prompt}`);
        if (!hasResult(summary)) labels.unshift("summary: state what changed and the result");
        throw new LiveError(422, `Completion needs evidence for:\n${labels.join("\n")}`);
    }
    const proof = rules.items.map((item) => ({ ...item, value: results.get(item.key) }));
    return { title: task.title, summary, at, proof };
}
