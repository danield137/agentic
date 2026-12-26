# Backlog canvas

<img src="icon.svg" alt="Backlog logo" width="64" align="right">

Open a project's Markdown backlog in **List**, **Board**, **Docs**, and
**Live** beside your Copilot conversation. The canvas includes the backlog UI
and its local Markdown adapter, so there's nothing else to install or run.
The original Markdown needs no import or migration.

## Open a backlog

From a local project session, ask Copilot to **open Backlog for
`docs/backlog.md`**. Omit the path to use the project's default backlog. Use
the filename menu to **Change file** or **View Markdown**. In `ADR:` link
destinations, percent-encode parentheses and angle brackets (e.g.
`docs/adr/a%28b%29.md`).

**Board** and **List** show the first words of long titles and notes. Click a
task on Board, or its note in List, to open the whole task. From there you can
open the tasks that it depends on, and the project's Markdown files that it
links to, such as ADRs. Turn on **Show completed** or **Show archived** to see
finished work. The canvas remembers that choice for all your backlogs.

Open **Live** to see [work in progress](#see-what-agents-are-working-on) and
explicitly reported work on that file. A report shows its
latest step, timestamp, and up to five updates. **Pause work** or **Resume
work** stays pending until the reporting agent acknowledges the request.
Live shows session progress when reported and keeps accepted handoffs in
**Completed**. Handoffs do not edit the Markdown.
See the [Live agent calls](../../../../../docs/backlog-canvas-live.md) for task reporting
and completion evidence.

## Find your way in a long backlog

**Board** and **List** start with the work at hand. Milestones under Current and
Next are open, and the others say how many tasks they have. In a backlog with a
[legend](#open-a-backlog-in-another-format), the tasks under a heading inside a
milestone form a group that you can open. Board shows the tasks in progress first,
and then the first 10 others, with a button for the rest.

To find a task in any milestone, type words from its ID, title, or note. Or choose a
kind: the tasks in progress 🚧, the ones that need a person 🧑, or a tag at the start
of titles, such as `[Testing]`. For finished tasks, turn on **Show completed** or
**Show archived** as well.

## See what agents are working on

Agents often work side by side, each in its own local copy of the repository
(a Git worktree), so you can't see their changes yet. A 🚧 right after a task's
checkbox says that someone is working on it:

```markdown
* [ ] 🚧 **SYNC004:** Retry failed uploads
```

An agent adds the mark in its own copy and saves the file. It needs no commit
and no tool. The canvas looks for it in the same file in every local copy of the
repository:

- **Board** shows these tasks first in their milestone, including tasks that
  only the agent's copy has. Point at 🚧 to see the copy's branch.
- **Live** lists them, with the time each copy's file was last saved.
- `backlog_read` tells agents which tasks are taken.

Completing or skipping a task removes its mark. Otherwise it stays until someone
removes it, so an old time in Live can mean a forgotten mark. Cloud sessions and
other computers aren't covered.

The `backlog` skill tells agents to do this. If your agents don't use the skill,
add the rule to your backlog's instructions:

```markdown
- Put 🚧 right after the checkbox of the task you're working on, in your own copy of this file, and save it without committing it. Skip tasks that another local copy marks. Remove the mark when you finish or stop.
```

## Edit with an agent

Agents read and edit a backlog with three tools, whether the canvas is open or
closed. An open canvas shows their changes within two seconds.

| Tool | What it does |
| --- | --- |
| `backlog_read` | Returns the milestones, the tasks, and the `revision` that edits need. A long backlog comes back shortened: pass `milestone` or `id` to read part of it. `warnings` lists lines with a checkbox that can't be shown, such as a task without a valid ID. Tasks that someone is working on have `inProgress`, or are in `inProgressElsewhere` when another local copy marks them. |
| `backlog_milestone` | `add`, `update`, `done`, or `delete` a milestone. |
| `backlog_task` | `add`, `update`, `done`, `reopen`, `skip`, or `delete` a task. |

For example, `backlog_task({ op: "done", id: "SYNC004", revision })` completes a
task and returns its `id` and the new `revision`. If the file changed since that
revision, the edit fails and nothing is written: read it again first. Every tool
takes an optional `file`. Without it, they use the project's default backlog,
even when the canvas shows another file.

`report_backlog_progress` continues to work without modifying the backlog.

## Open a backlog in another format

The canvas opens files in the
[backlog skill format](../../../skills/backlog/assets/templates/backlog.md) as
they are. For a backlog that is written another way, don't convert it. Add a
legend instead: a few settings that show what its milestones and tasks look
like. It goes in the front matter, the text between two `---` lines at the very
top of the file:

```yaml
---
legend:
  milestone: "## {id} - {title}"
  task: "- [ ] **{id}** {title} {details}"
  needs-person: 🧑
  current: Milestone 3
  next: Milestone 4
---
```

`{id}`, `{title}`, and `{details}` stand for the parts that differ from line to
line. This reads `## Milestone 3 - Faster start` as the current milestone, and
`- [ ] 🧑 **APP-12** Pick a cache size. Ask the owner first.` as a task that
waits for a person, titled "Pick a cache size". The 🚧 for work in progress is
the same in every format, before or after that mark.

| Setting | Value |
| --- | --- |
| `milestone` | A milestone's heading. It ends with `{title}`; `{id}` is optional. |
| `task` | A task's line. It starts with `- [ ] ` and has `{id}`, then `{title}`. With `{details}` at the end, a title stops at the first `.`, `:`, or `;` with more text after it, and the rest becomes the task's note. |
| `needs-person` | Optional. The mark after the checkbox on tasks that wait for a person. |
| `current`, `next` | Optional. One milestone each, by its ID, or by its heading when it has no ID. The other milestones are shown as future. |

Put a value in quotes when it starts with `#` or `-` or contains `: `. A task's
ID can't contain spaces or `*`. A title that continues on the next line is shown
on one line. A heading at the milestone's level or above that has tasks under it
is shown as a milestone even when it doesn't match `milestone`, so no task is
hidden. The canvas lists lines that have a checkbox but don't match `task`.
Tasks under a heading named `Archive`, at the milestone's level or above, are shown
in the Archive, where the canvas and the tools can't change them.

In these files, the canvas and the tools change only a task's checkbox and
title. Add, move, or delete tasks in the file itself.

## Install

The canvas ships in the `backlog` plugin, together with the `backlog` skill.
Install the plugin as described in the
[repository README](../../../../../README.md#plugins).

If you installed this canvas earlier as a user-scope repo folder, remove that
copy's files from `$COPILOT_HOME/extensions/backlog-canvas` (`~/.copilot` by
default) when you install the plugin. Both register the same canvas and tools.
Keep the `artifacts/` subfolder: it has Live's reports and your settings, and
the plugin keeps using it.

The canvas needs no separate service, checkout, database, or credentials.
If the backlog UI cannot open a file, the canvas offers read-only **Backlog
details** instead.

`backlog-ui/` ships the entry HTML, its runtime chunks and stylesheets, and
the Node Markdown adapter. The backlog UI's own app icon is omitted because
it is not shown in full-page canvas mode.

The canvas icon, `icon.png`, is `icon.svg` rendered at 128 × 128 pixels on a
transparent background. Render it again after changing the SVG; the runtime
accepts only a PNG inside this folder. It shows `list-tree` from Lucide, the icon
of the List tab.

The app shows the plugin's logo on the canvas tab, not this icon.
[`plugin.json`](../../../plugin.json) sets the logo to
[`logo.png`](../../../logo.png), a copy of `icon.png` at the plugin root, so
copy `icon.png` there each time you render it.

## License

The provider and backlog UI are [MIT licensed](LICENSE). Bundled dependencies
retain their [third-party licenses](backlog-ui/THIRD_PARTY_NOTICES.txt).
See [updating the backlog UI](../../../../../docs/backlog-canvas-import.md).
