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

When the mounted backlog UI build advertises
`<meta name="polr-canvas-live" content="1">`, it owns the single
List / Board / Docs / Live tab bar. If it also advertises
`<meta name="polr-canvas-full-page" content="1">`, the provider returns the
current backlog UI render URL from `canvas.open` with `?canvas=1&fullPage=1`.
The app opens that document without a launch page or redirect.
The existing entry route still handles fallback pages and Live deep links
(`view=live`). When the provider handles a reopen of a resident
canvas, it uses the current selection, not the original open input. The open
URL is tied to a single file: if the host reuses a saved URL after a selection
change without asking the provider for a fresh one, the old mount fails closed
rather than forwarding to the new file.

The full-page build opens **Change file** and **View Markdown** from its
filename menu instead of opening a separate Backlog details page. It reads
`./file` for the selected and auto-detected paths and posts `{"file":"docs/backlog.md"}`
to select a file (or `{"file":""}` for auto-detection). The provider prepares
a new mount before replacing the old one; rejected or concurrent selections
do not revoke the current file. A successful response supplies the new URL
and revokes the old mount and its Live routes.

The backlog UI shows source, notes, and dependencies from its Markdown snapshot.
It reads only linked decision records from `./adr/<encoded-destination>`;
the provider reuses the same workspace containment checks as the fallback.
The file and ADR routes require a loopback request and
`X-Backlog-Canvas: 1`; selecting a file also requires same-origin JSON.
The themed `./live-panel` shows session progress and a collapsed Completed
section along with active reports. These changes apply together to the
unreleased full-page build; the two existing markers are unchanged.

A build with just the Live marker keeps its embedded UI and four tabs. An
unmarked or absent build keeps the standalone Backlog / Live navigation.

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
read-only view and the bundled UI. Verify that the two markers are
required, the URL returned by `canvas.open` serves the backlog UI without a redirect,
and only a successful file selection revokes the previous mount. Check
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
