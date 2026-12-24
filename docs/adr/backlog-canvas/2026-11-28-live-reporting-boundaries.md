---
status: accepted
date: 2026-11-28
decision-makers: Daniel Dror
---

# Keep Backlog Live reports separate from Markdown edits

## Context and Problem Statement

Backlog currently shows the selected Markdown and a single session progress
line. The Markdown adapter can edit that file, but Live also needs to work
in the read-only fallback. Live needs task-level progress, cooperative controls, and
completion evidence without taking ownership of the session or the document.

## Decision Drivers

* Keep existing files, canvas actions, and `report_backlog_progress` calls working.
* Use the runtime's current local working directory and session identity, not identities or paths supplied by the browser.
* Show another session's report only if explicitly shared for the same resolved directory and Markdown file.
* Keep unacknowledged pause and resume requests distinct from agent state; enforce completion evidence without guessing results.

## Considered Options

* Store explicit task reports outside the repo and keep Markdown edits separate.
* Derive status from session history and write status, controls, and results into Markdown.

## Decision Outcome

Chosen option: "Store explicit task reports outside the repo and keep Markdown
edits separate", because neither a Markdown file nor a session transcript
authorizes changing another agent's state.

The agent calls `report_backlog_task` with a task ID and an optional relative
file. The tool resolves that file using the authenticated session's working
directory and the existing file resolver. Records and revision-checked control
requests live in the per-user extension artifacts directory; the scope is one
resolved local workspace and backlog, not a GitHub repository or its worktrees.
Shared reports are view-only in other sessions. The browser sends an opaque
report ID and revision through the current selection's loopback capability.

The storage key uses the resolved workspace path, the workspace directory's
inode, and the resolved backlog path. It excludes the OS device number, which
can change on reboot. A replacement workspace with a different inode does
not show reports from the old directory.

The agent checks a task at a safe checkpoint and acknowledges the exact pending
request. There is no abort, kill, automatic acknowledgment, or wake-up. The
canvas SDK supplies no authorized host navigation or native diff action, so
Live shows only an explicitly reported diff snapshot and omits session jumps.

Completion records a separate handoff. The tool checks the current Quality
gate, optional Work protocol, and optional Response format for accompanying
evidence or values, tells the agent what's missing, and keeps accepted reports
reachable in Live for full-page builds and in Backlog details for the fallback.
It does not verify claims independently or write Markdown; edits through the
backlog UI still use their own file revision.

The backlog UI opens directly on the selected file. The
[host description decision](2026-11-30-describe-backlog-host-features.md)
defines how the provider advertises Live, file switching, and the theme,
and how the Markdown adapter serves linked ADRs. A successful file switch
revokes the previous mount and its Live routes. Reopening the canvas uses
the current selection, not the original open input.

The themed `./live-panel` shows session progress and a collapsed Completed
section along with active reports. If the bundled UI or file cannot be
opened, the read-only Backlog page still offers Live and linked ADRs.

### Before and After

Use block diagrams because the change moves file navigation and reports
between the full-page backlog UI and the Backlog provider.

#### Before

```mermaid
flowchart LR
    Agent[Agent] -->|Progress and reports| Provider[Backlog provider]
    UI[Backlog canvas] --> BacklogUi[Full-page backlog UI]
    BacklogUi -->|Filename link| Details[Separate Backlog details page]
    Details -->|Change file, source, ADRs, completed reports| Provider
    BacklogUi -->|Markdown edits and active Live reports| Provider
    Provider --> File[Selected workspace Markdown]
    Provider --> State[Local reports and progress]
```

#### After

```mermaid
flowchart LR
    Agent[Agent] -->|Progress and reports| Provider[Backlog provider]
    UI[Backlog canvas] --> BacklogUi[Full-page backlog UI]
    BacklogUi -->|Filename menu and task ADR links| Provider
    BacklogUi -->|Markdown snapshot and edits| Provider
    BacklogUi -->|Live, including progress and completed reports| Provider
    Provider --> File[Selected workspace Markdown]
    Provider --> State[Local reports and progress]
```

### Consequences

* Good, because Live works with or without the bundled UI and needs no outbound requests or syntax changes.
* Good, because reports and diffs are scoped, and only the owner can acknowledge controls.
* Good, because compatible builds fill the canvas without a second header or scroll container.
* Bad, because separate worktrees do not share Live state, and an idle or disconnected agent must return to a checkpoint to resume.

### Confirmation

In disposable workspaces, drive the tool and the same-origin browser endpoints.
Check separation of sessions and files, pending and stale controls, rejection
of incomplete completion evidence, and preservation of the accepted report and
original Markdown. Exercise the existing progress call and both the default
read-only view and the bundled UI. Verify that `canvas.open` serves the
backlog UI without a redirect and only a successful file selection revokes
the previous mount. Check
linked-only ADR reads, the removed details route, and the Live completion
and progress sections.

## Pros and Cons of the Options

### Store explicit task reports outside the repo and keep Markdown edits separate

* Good, because each state change has an owner and does not change the document.
* Bad, because reports are local to the device and cooperative controls depend on checkpoints.

### Derive status from session history and write state into Markdown

* Good, because other readers would see a single document.
* Bad, because this assumes authority to read other sessions and makes UI status part of the project file's contract.

## More Information

The [packaging boundary](2026-11-28-package-polr-markdown-canvas.md) still governs
what can ship. No private source checkout is required to run Live.

Update, 2026-12-22: for a backlog whose front matter has a legend, Live takes
its milestones and tasks from the bundled adapter, so only those files need the
bundle. See
[Let agents edit backlogs through tools](2026-12-22-edit-backlogs-with-agent-tools.md).

Update, 2026-12-23: Live also lists tasks marked 🚧 in the repository's local
copies. Those marks are part of the Markdown file; reports keep the scope and
sharing described here. See
[Show work in progress from every local copy](2026-12-23-show-work-from-every-local-copy.md).
