---
status: accepted
date: 2026-12-22
decision-makers: Daniel Dror
---

# Let agents edit backlogs through tools, with the canvas open or closed

## Context and Problem Statement

Agents read and edit a backlog through two actions of an open Backlog canvas,
`read_backlog` and `edit_backlog`. The edits are limited to renaming,
completing, reopening, and moving. To add a task or finish a milestone, an
agent rewrites the Markdown by hand and has to get IDs, task areas, and the
Archive right on its own.

The new build of the backlog UI changes this in two ways. Its Markdown adapter
offers a full set of milestone and task operations and drops the old edit
format. It also opens backlogs in other formats, when a `legend` in the file's
front matter describes them. One such backlog holds 724 tasks in 780 KB, and
`read_backlog` would answer with 1.6 million characters for it: the whole file,
and then every task again.

How should agents reach these operations, and how can they read a long backlog
without filling their context?

## Decision Drivers

* An agent can manage a whole backlog without the canvas being open.
* The adapter owns the rules for IDs, areas, and the Archive. The provider only passes requests on.
* Every edit names the revision it was based on, so nobody's changes are overwritten.
* Reading a long backlog returns what an agent can use, and says what it left out.
* Live accepts reports on every backlog that the canvas can open and edit.

## Considered Options

* Three tools that replace the canvas actions: `backlog_read`, `backlog_milestone`, and `backlog_task`.
* Extend the two canvas actions.
* Add the tools and keep the canvas actions too.

## Decision Outcome

Chosen option: "Three tools that replace the canvas actions", because tools
work with the canvas open or closed, and there is one way to make each change.

```js
backlog_read({ file?, milestone?, id? })                 // → { file, revision, milestones, ... }
backlog_milestone({ op: "add", phase: "next", title: "Ship sync", revision })   // → { file, id: "M3", revision }
backlog_task({ op: "add", milestone: "M3", area: "SYNC", title: "Retry uploads", revision })   // → { file, id: "SYNC004", revision }
backlog_task({ op: "done", id: "SYNC004", revision })
```

| Tool | `op` |
| --- | --- |
| `backlog_milestone` | `add`, `update`, `done`, `delete` |
| `backlog_task` | `add`, `update`, `done`, `reopen`, `skip`, `delete` |

`file` is relative to the session's workspace. Without it, the tools use the
project's default backlog, as Live does. The edit tools pass everything except
`file` to the adapter and return the changed item's `id` and the new
`revision`. A refused edit fails with the adapter's own message. An open canvas
shows the change within two seconds.

`revision` is the first 12 characters of the adapter's 64. In a trial with the
full length, a small model lost some of them while copying, and its edit was
refused.

`backlog_read` leaves out the file's text, which agents can read themselves.
Up to 20,000 bytes it returns everything else, since Copilot moves an answer
over 20,480 bytes to a file. A longer answer drops the tasks' notes,
dependencies, and ADR links, and then the tasks, and `omitted` says so.
`milestone` always lists that milestone's tasks, and `id` always returns that
task in full. So an agent goes from the overview to a milestone to a task.

Without the file's text, an agent can't notice a line that the adapter doesn't
read, such as a task without a valid ID. `warnings` lists these lines, and the
adapter refuses to finish a milestone while one of them is open.

In a backlog with a legend, the adapter allows only a new title and `done`,
`reopen`, and `skip`. For everything else, the agent edits the file.

Live keeps its own small parser, which also works without the bundled UI. It
knows only the backlog skill's format. For a backlog with a legend, Live takes
the milestones and tasks from the adapter, and its message when the legend has a
mistake. Other files don't go through the adapter, which is much slower: with
1,000 tasks, a Live report takes 6 ms without it and 159 ms with it. Without the
bundled UI, Live says that it can't read a backlog with a legend.

### Before and After

Use block diagrams because the change moves the agent's entry point from the
open canvas to the session's tools.

#### Before

```mermaid
flowchart LR
    Agent[Agent] -->|"read_backlog, edit_backlog"| Canvas[Open Backlog canvas]
    Agent -->|"report_backlog_task"| Live[Live]
    Canvas --> Adapter[Bundled Markdown adapter]
    Live -->|"own parser"| File[Selected workspace Markdown]
    Adapter --> File
```

#### After

```mermaid
flowchart LR
    Agent[Agent] -->|"backlog_read, backlog_milestone, backlog_task"| Tools[Backlog tools]
    Agent -->|"report_backlog_task"| Live[Live]
    Canvas[Open Backlog canvas] --> Adapter[Bundled Markdown adapter]
    Tools --> Adapter
    Live -->|"own parser"| File[Selected workspace Markdown]
    Live -->|"tasks of a backlog with a legend"| Adapter
    Adapter --> File
```

### Consequences

* Good, because agents can plan, update, and finish work without opening the canvas.
* Good, because the page and agents follow the same rules, and a refused edit says why.
* Good, because an overview of the 724-task backlog is under 2,000 characters instead of 1.6 million.
* Good, because backlogs in other formats open without being rewritten.
* Bad, because `read_backlog` and `edit_backlog` are gone. An agent that was told to use them must switch to the tools.
* Bad, because the tools need the bundled adapter. Without it they fail, and the agent edits the file directly.
* Bad, because the tools don't follow a file switch in the canvas. The agent has to pass `file`.
* Neutral, because the revision of Live's rules no longer counts blank lines. After the update,
  evidence posted for a task that isn't complete yet has to be posted again, once.

### Confirmation

`node --test tests/backlog-canvas.test.mjs` runs the tools against the shipped
adapter: adding, updating, finishing, and deleting, a stale revision, a refused
edit, and the missing adapter. It opens a backlog with a legend, checks that a
long one is shortened step by step, reports Live work on one of its tasks, and
checks that Live names a mistake in the legend.

## Pros and Cons of the Options

### Three tools that replace the canvas actions

* Good, because each tool call is one operation of the adapter, with the same names.
* Bad, because it removes two actions that agents may already know.

### Extend the two canvas actions

* Good, because nothing is renamed.
* Bad, because an agent has to open a canvas before it can change a file.

### Add the tools and keep the canvas actions too

* Good, because an action knows which file the canvas shows.
* Bad, because there would be two ways to make every change, to document and to keep in step.

## More Information

[Updating the backlog UI](../../backlog-canvas-import.md) ·
[Live reporting boundaries](2026-11-28-live-reporting-boundaries.md) ·
[Packaging decision](2026-11-28-package-polr-markdown-canvas.md)
