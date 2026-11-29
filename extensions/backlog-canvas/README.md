# Backlog canvas

Open a project's Markdown backlog beside your Copilot conversation. Use **Live**
to see what reporting agents are doing, request a pause at a safe checkpoint,
and read completion reports. The original Markdown needs no import or migration.

The canvas includes read-only backlog details, linked ADRs, and session
progress. The editable Polr Board, List, and Docs are optional and are not
included in this candidate. Live works without them.

## Open a backlog

From a local project session, ask Copilot to **open Backlog for
`docs/backlog.md`**. Omit the path to use the project's default backlog. Use
**Change file** to select another workspace-relative Markdown file. In
full-page Polr, click the filename for **Change file** and **View Markdown**.
Open linked local ADRs and dependencies from their tasks. Without full-page
Polr, the original Markdown and linked ADRs are in **Backlog details**.

Open **Live** to see explicitly reported work on that file. A row shows its
latest step, timestamp, and up to five updates. **Pause work** or **Resume
work** stays pending until the reporting agent acknowledges the request.
In full-page Polr, Live shows session progress when reported and keeps accepted
handoffs in **Completed**. Other builds keep handoffs in **Backlog details**.
Handoffs do not edit the Markdown.

When the optional Polr bundle is present, it edits files in the
[backlog skill format](../../skills/backlog/assets/templates/backlog.md).
Compatible builds fill the canvas directly and show **List / Board / Docs /
Live** in one tab bar. A build with only embedded Live support keeps its
wrapper. A build without Live support keeps the separate canvas **Live** tab.
Use `read_backlog` to obtain the selected file and its revision, then
`edit_backlog` with that file, revision, and one named edit. Existing edits are
title changes, task completion or reopening, and supported task moves. If the
file changed, read it again before editing. `report_backlog_progress` continues
to work without modifying the backlog. See the [Live agent calls](../../docs/backlog-canvas-live.md)
for task reporting and completion evidence.

## Install per user after release

Once this folder is published, ask the Copilot app to install it from a GitHub
**repo folder**, with **user** scope:

```text
https://github.com/danield137/agentic/tree/main/extensions/backlog-canvas
```

Use the approved release ref in place of `main` if it differs. The user-scope
destination is `$COPILOT_HOME/extensions/backlog-canvas` (`~/.copilot` by
default). If Backlog is already installed, treat this as an update, not a second
copy. The repository's `install.sh` does not install this folder.

Live needs no Polr checkout, separate service, database, or Polr credentials.
See the [build import and release audit](../../docs/backlog-canvas-import.md)
for the optional editable bundle's release gates.
