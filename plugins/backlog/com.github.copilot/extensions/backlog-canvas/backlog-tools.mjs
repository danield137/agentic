import { LiveError } from "./live-store.mjs";

const resultLimit = 20_000;
const string = (description) => ({ type: "string", description });
const nullable = (description) => ({ type: ["string", "null"], description });
const choice = (...values) => ({ type: "string", enum: values });
const revision = string("The revision from your last backlog_read or edit of this file.");

// Agents make mistakes when they copy the adapter's 64 characters, so they get the first 12.
const shorten = (full) => full.slice(0, 12);

function failureText(name, { status, message, code, name: type }) {
    if (!status) {
        process.stderr.write(`${name} failed: ${code ?? type}\n`);
        return "Could not read or change the selected backlog.";
    }
    return status === 409 ? `${message} Call backlog_read for its current revision.` : message;
}

function tool(name, description, properties, required, run) {
    return {
        name,
        description,
        parameters: {
            type: "object",
            properties: { file: string("Workspace-relative Markdown file. Omit it for the project's default backlog."), ...properties },
            required,
            additionalProperties: false,
        },
        async handler(input, { sessionId }) {
            try {
                return JSON.stringify(await run(input, sessionId));
            } catch (error) {
                return { resultType: "failure", textResultForLlm: failureText(name, error) };
            }
        },
    };
}

function selectMilestones(milestones, { milestone, id }) {
    if (id !== undefined) {
        const owner = milestones.find(({ tasks }) => tasks.some((task) => task.id === id));
        if (!owner) throw new LiveError(422, `${id} is not in this backlog.`);
        return [{ ...owner, shown: owner.tasks.filter((task) => task.id === id) }];
    }
    const name = (item) => item.id || item.title;
    const selected = milestones.filter((item) => milestone === undefined || name(item) === milestone);
    if (!selected.length) throw new LiveError(422, `There is no milestone ${milestone}. Use one of: ${milestones.map(name).join(", ")}.`);
    return selected.map((item) => ({ ...item, shown: item.tasks }));
}

function describeMilestone({ id, title, phase, checkbox, tasks, shown }, describeTask) {
    const count = (state) => tasks.filter((task) => task.checkbox === state).length;
    return {
        id, title, phase, checkbox, open: count(" "), done: count("x"), skipped: count("-"),
        ...(describeTask && { tasks: shown.map(describeTask) }),
    };
}

// Drops the tasks' notes and links, and then the tasks, until the answer is short enough.
function readResult({ revision, hasLegend, warnings, areas, milestones }, { milestone, id }) {
    const selected = selectMilestones(milestones, { milestone, id });
    const describe = (describeTask, omitted) => ({
        revision: shorten(revision), hasLegend, warnings, areas, omitted,
        milestones: selected.map((item) => describeMilestone(item, describeTask)),
    });
    const fits = (result) => JSON.stringify(result).length <= resultLimit;
    const full = describe((task) => task);
    if (id !== undefined || fits(full)) return full;
    const titles = describe(({ fields, ...task }) => task, "Notes and links, to keep this short. Pass id to read one task in full.");
    if (milestone !== undefined || fits(titles)) return titles;
    return describe(null, "Tasks, to keep this short. Pass milestone to list its tasks, or id to read one task in full.");
}

export function makeBacklogTools(openBacklog) {
    const edit = (kind) => async ({ file, revision, ...change }, sessionId) => {
        const backlog = await openBacklog(sessionId, file);
        const current = backlog.read().revision;
        if (revision !== shorten(current)) throw new LiveError(409, "The file changed, or this isn't its revision.");
        const saved = backlog.edit(current, { ...change, kind });
        return { file: backlog.name, id: saved.id, revision: shorten(saved.revision) };
    };
    return [
        tool("backlog_read",
            "Read a Markdown backlog's milestones and tasks, and the revision that edits need. Pass milestone or id to read only that part. "
            + "The answer for a long backlog is shortened, and omitted says what was left out.",
            {
                milestone: string("A milestone's ID, or its title if it has no ID. Lists that milestone's tasks."),
                id: string("A task's ID. Returns that task in full, with its notes."),
            }, [], async ({ file, ...selection }, sessionId) => {
                const backlog = await openBacklog(sessionId, file);
                return { file: backlog.name, ...readResult(backlog.read(), selection) };
            }),
        tool("backlog_milestone",
            "Add, change, finish, or delete a milestone in a Markdown backlog. add needs phase and title. update needs id with a new title or phase. "
            + "done needs every task done or skipped, and moves the milestone to the Archive. delete needs an empty milestone. Returns the new revision.",
            {
                op: choice("add", "update", "done", "delete"), revision,
                id: string("The milestone's ID, such as M2. For every op but add."),
                phase: choice("current", "next", "future"),
                title: string("One line, without the ID."),
            }, ["op", "revision"], edit("milestone")),
        tool("backlog_task",
            "Add, change, complete, reopen, skip, or delete a task in a Markdown backlog. add needs milestone, area, and title, and numbers the task itself. "
            + "update needs id and what changes. Returns the task's id and the new revision. "
            + "If hasLegend is true, only done, reopen, skip, and a new title work: edit the file itself for anything else.",
            {
                op: choice("add", "update", "done", "reopen", "skip", "delete"), revision,
                id: string("The task's ID, such as SYNC004. For every op but add."),
                milestone: string("The ID of the milestone to add the task to, or to move it to."),
                area: string("add: the task's area code, such as SYNC."),
                covers: string("add: what a new area covers. Only for an area that isn't in use yet."),
                title: string("One line, without the ID."),
                note: nullable("The task's one note, on one line. null removes it."),
                dependsOn: { type: "array", items: { type: "string" }, description: "The IDs of the tasks it depends on. An empty list removes them." },
                after: nullable("update: the ID of the task to put it after. null puts it first."),
            }, ["op", "revision"], edit("task")),
    ];
}
