import { LiveError } from "./live-store.mjs";

// Copilot moves an answer over 20,480 bytes to a file, and the agent sees only its start.
const maxResultBytes = 20_000;
const string = (description) => ({ type: "string", description });
const nullable = (description) => ({ type: ["string", "null"], description });
const choice = (...values) => ({ type: "string", enum: values });
const file = string("Workspace-relative Markdown file. Omit it only for the project's default backlog. "
    + "The tools don't know which file the canvas shows, so pass that file here.");
const revision = string("The revision from your last backlog_read or edit of this file.");

// Agents make mistakes when they copy the adapter's 64 characters, so they get the first 12.
const shorten = (full) => full.slice(0, 12);

function failureText(name, { status, message, code, name: type }) {
    if (!status) {
        process.stderr.write(`${name} failed: ${code ?? type}\n`);
        return "Could not read or change the selected backlog.";
    }
    return status === 409 ? `${message} Call backlog_read for the current revision.` : message;
}

function tool(name, description, properties, required, run) {
    const fields = ["file", ...Object.keys(properties)];
    return {
        name,
        description,
        parameters: { type: "object", properties: { file, ...properties }, required, additionalProperties: false },
        async handler(input, invocation) {
            try {
                const unknown = Object.keys(input).find((key) => !fields.includes(key));
                if (unknown) throw new LiveError(422, `${name} doesn't take ${unknown}. Use ${fields.join(", ")}.`);
                return JSON.stringify(await run(input, invocation));
            } catch (error) {
                return { resultType: "failure", textResultForLlm: failureText(name, error) };
            }
        },
    };
}

function selectMilestones(milestones, { milestone, id }) {
    if (id !== undefined) {
        const owner = milestones.find(({ tasks }) => tasks.some((task) => task.id === id));
        if (!owner) throw new LiveError(422, `This backlog has no task ${id}. Pass milestone to read a milestone.`);
        return [{ ...owner, shown: owner.tasks.filter((task) => task.id === id) }];
    }
    const name = (item) => item.id || item.title;
    const selected = milestones.filter((item) => milestone === undefined || name(item) === milestone);
    if (!selected.length) throw new LiveError(422, `This backlog has no milestone ${milestone}. Use one of: ${milestones.map(name).join(", ")}.`);
    return selected.map((item) => ({ ...item, shown: item.tasks }));
}

function describeMilestone({ id, title, phase, checkbox, tasks, shown }, describeTask) {
    const count = (state) => tasks.filter((task) => task.checkbox === state).length;
    return {
        id, title, phase, checkbox, open: count(" "), done: count("x"), skipped: count("-"),
        ...(describeTask && { tasks: shown.map(describeTask) }),
    };
}

// Drops the tasks' notes, dependencies, and links, and then the tasks, until the answer is short enough.
function readResult({ revision, hasLegend, warnings, areas, milestones, inProgressElsewhere }, { milestone, id }) {
    const selected = selectMilestones(milestones, { milestone, id });
    const describe = (describeTask, omitted) => ({
        revision: shorten(revision), hasLegend, warnings, areas, omitted,
        ...(inProgressElsewhere.length && {
            inProgressElsewhere: inProgressElsewhere.map(({ copy, task }) => ({ copy, id: task.id, title: task.title })),
        }),
        milestones: selected.map((item) => describeMilestone(item, describeTask)),
    });
    const fits = (result) => Buffer.byteLength(JSON.stringify(result)) <= maxResultBytes;
    // Only the page needs the headings that tasks are under.
    const full = describe(({ group, ...task }) => task);
    if (id !== undefined || fits(full)) return full;
    const titles = describe(({ fields, group, ...task }) => task, "Notes, dependencies, and ADR links, to keep this short. Pass id to read one task in full.");
    if (milestone !== undefined || fits(titles)) return titles;
    return describe(null, "Tasks, to keep this short. Pass milestone to list its tasks, or id to read one task in full.");
}

export function makeBacklogTools(openBacklog) {
    const edit = (kind) => async ({ file, revision, ...change }, { sessionId, signal }) => {
        const backlog = await openBacklog(sessionId, file);
        if (signal?.aborted) throw new LiveError(409, "The call was cancelled, so nothing changed.");
        const current = backlog.read().revision;
        if (revision !== shorten(current)) throw new LiveError(409, "The file changed, or this isn't its revision.");
        const saved = backlog.edit(current, { ...change, kind });
        return { file: backlog.name, id: saved.id, revision: shorten(saved.revision) };
    };
    return [
        tool("backlog_read",
            "Read a Markdown backlog's milestones and tasks, and the revision that edits need. Pass milestone or id to read only that part. "
            + "The answer for a long backlog is shortened, and omitted says what was left out. "
            + "warnings lists lines that have a checkbox but can't be shown, such as a task without a valid ID: fix them in the file. "
            + "Someone is already working on tasks with inProgress, and on those in inProgressElsewhere, which other local copies of the repository mark: pick another.",
            {
                milestone: string("A milestone's ID, or its title if it has no ID. Lists that milestone's tasks."),
                id: string("A task's ID. Returns that task in full, with its notes."),
            }, [], async ({ file, ...selection }, { sessionId }) => {
                const backlog = await openBacklog(sessionId, file);
                return { file: backlog.name, ...readResult(backlog.read(), selection) };
            }),
        tool("backlog_milestone",
            "Add, change, finish, or delete a milestone in a Markdown backlog. add needs phase and title. update needs id with a new title or phase. "
            + "done needs every task done or skipped, and moves the milestone to the Archive, where these tools can't change it. "
            + "delete needs an empty milestone. Returns the milestone's id and the new revision. "
            + "If hasLegend is true, this tool doesn't work: edit the file itself.",
            {
                op: choice("add", "update", "done", "delete"), revision,
                id: string("The milestone's ID, such as M2. For every op but add."),
                phase: choice("current", "next", "future"),
                title: string("One line, without the ID."),
            }, ["op", "revision"], edit("milestone")),
        tool("backlog_task",
            "Add, change, complete, reopen, skip, or delete a task in a Markdown backlog. add needs milestone, area, and title, and covers if the area is new. "
            + "The tool chooses the new task's ID. update needs id and what changes. done, reopen, skip, and delete take only id. "
            + "Skip work that isn't happening, and delete only a task added by mistake: its ID can be given to another task. "
            + "Returns the task's id and the new revision. "
            + "If hasLegend is true, only done, reopen, skip, and a new title work: edit the file itself for anything else.",
            {
                op: choice("add", "update", "done", "reopen", "skip", "delete"), revision,
                id: string("The task's ID, such as SYNC004. For every op but add."),
                milestone: string("add or update: the ID of the milestone to put the task in."),
                area: string("add: the task's area code, such as SYNC."),
                covers: string("add: what a new area covers. Only for an area that isn't in use yet."),
                title: string("add or update: one line, without the ID."),
                note: nullable("add or update: the task's one note, on one line. In update, null removes it."),
                dependsOn: { type: "array", items: { type: "string" }, description: "add or update: the IDs of the tasks it depends on. An empty list removes them." },
                after: nullable("update: the ID of the task to put it after, in the milestone it ends up in. null puts it first."),
            }, ["op", "revision"], edit("task")),
    ];
}
