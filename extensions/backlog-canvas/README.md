# Backlog canvas

Open a project's Markdown backlog in **List**, **Board**, **Docs**, and
**Live** beside your Copilot conversation. The canvas includes the backlog UI
and its local Markdown adapter, so there's nothing else to install or run.
The original Markdown needs no import or migration.

## Open a backlog

From a local project session, ask Copilot to **open Backlog for
`docs/backlog.md`**. Omit the path to use the project's default backlog. Use
the filename menu to **Change file** or **View Markdown**. Open linked local
ADRs and dependencies from their tasks. In `ADR:` link destinations,
percent-encode parentheses and angle brackets (e.g. `docs/adr/a%28b%29.md`).

Open **Live** to see explicitly reported work on that file. A row shows its
latest step, timestamp, and up to five updates. **Pause work** or **Resume
work** stays pending until the reporting agent acknowledges the request.
Live shows session progress when reported and keeps accepted handoffs in
**Completed**. Handoffs do not edit the Markdown.

The backlog UI edits files in the
[backlog skill format](../../skills/backlog/assets/templates/backlog.md).
Use `read_backlog` to obtain the selected file and its revision. Task notes
are in `fields.notes`. Call `edit_backlog` with the file, revision, and one
named edit. Existing edits are title changes, task completion or reopening,
and supported task moves. If the file changed, read it again before editing.
`report_backlog_progress` continues to work without modifying the backlog.
See the [Live agent calls](../../docs/backlog-canvas-live.md) for task reporting
and completion evidence.

## Install per user

Once this folder is published, ask the Copilot app to install it from a GitHub
**repo folder**, with **user** scope:

```text
https://github.com/danield137/agentic/tree/main/extensions/backlog-canvas
```

Use the approved release ref in place of `main` if it differs. The user-scope
destination is `$COPILOT_HOME/extensions/backlog-canvas` (`~/.copilot` by
default). If Backlog is already installed, treat this as an update, not a second
copy. The repository's `install.sh` does not install this folder.

The canvas needs no separate service, checkout, database, or credentials.
If the backlog UI cannot open a file, the canvas offers read-only **Backlog
details** instead.

`backlog-ui/` ships the entry HTML, its runtime chunks and stylesheets, and
the Node Markdown adapter. The app icon is omitted because it is not shown
in full-page canvas mode.

## License

The provider and backlog UI are [MIT licensed](LICENSE). Bundled dependencies
retain their [third-party licenses](backlog-ui/THIRD_PARTY_NOTICES.txt).
See [updating the backlog UI](../../docs/backlog-canvas-import.md).
