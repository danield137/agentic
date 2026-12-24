# Report work to Backlog Live

Live shows actual agent reports for a selected local Markdown backlog, below the
tasks marked 🚧 in
[any local copy of the repository](../plugins/backlog/com.github.copilot/extensions/backlog-canvas/README.md#see-what-agents-are-working-on).
A mark needs no calls; this page is about reports. Use
stable task IDs from that file. No separate setup, credentials, or
Markdown changes are needed. A backlog in
[another format](../plugins/backlog/com.github.copilot/extensions/backlog-canvas/README.md#open-a-backlog-in-another-format)
works too, once it has a legend.

Open **Live** alongside **List**, **Board**, and **Docs**. Live shows posted
session progress and keeps handoffs under **Completed**, collapsed by default.
If the canvas falls back to the read-only view, use its **Live** tab and find
completed handoffs in **Backlog details**.

## Agent calls

Call the `report_backlog_task` tool with one of these `kind` values. Include
the same workspace-relative `file` in each call, with `/` between path
components, or omit it throughout to use the default backlog.

| Kind | Inputs beyond `taskId` and optional `file` | Result |
| --- | --- | --- |
| `checkpoint` | None | Reads the report revision, any pending request, and the current requirement keys and revision. |
| `update` | `stage`, `step`; the latest report `revision` if already started. Optional: `etaMinutes` with `etaReason`, `pullRequestUrl`, `commitUrl`, `diff`, `share`, `evidence`. | Posts one step and retains the latest five. New reports are private. Set `share: true` only with authorization; `share: false` on an update makes it private again. |
| `acknowledge` | The exact pending `requestId` from a checkpoint. | Acknowledges a pause or resume for the reporting agent. It does not abort, restart, or wake a process. |
| `complete` | Latest report `revision`, `summary` of what changed, and `evidence` for the current rules. | Rejects an incomplete report with the missing items. On success saves a handoff, returns `markdownChanged: false`, and removes it from the active list. |

For example, after a checkpoint for `DEPLOY031` returns `unreported`, the
first update could be:

```json
{
  "kind": "update",
  "file": "docs/backlog.md",
  "taskId": "DEPLOY031",
  "stage": "validating",
  "step": "Running the retry regression test."
}
```

Check again before work starts and at safe boundaries. When a pause is pending,
acknowledge it only after reaching a point where work can stop. Stay paused
until there is a resume request to acknowledge. If the reporting agent is idle,
bring it back to a checkpoint; clicking **Resume work** alone does not wake it.

## Completion evidence

Live reads `## Quality gate` and, if present, `## Work protocol` and
`## Response format`. List items and labelled report fields become separate
requirements; a prose paragraph is read as a whole. When a Quality gate uses
a bold chain such as `**Benchmark -> Red test -> ...**`, only its steps
require evidence, not the surrounding guidance. `checkpoint`
returns the current prompts, their keys, and `requirements.revision`. To attach
results as work progresses or at completion, send `evidence`:

```json
{
  "revision": "<requirements.revision from checkpoint>",
  "entries": [
    { "key": "protocol-1", "value": "Reused retryDelay in src/retry.ts; no second retry loop was needed." }
  ]
}
```

Use the keys returned for that backlog, not the example's key. Include concrete
results for every required step and field. Completion can reuse evidence
already posted against the same rules revision; a rules change requires current
evidence. The tool checks coverage and rejects placeholders. It cannot
independently prove that an agent ran a test or benchmark. A handoff does not
check off the Markdown task; use `backlog_task` for that.

## Scope and limits

- Shared reports are visible only to local sessions with the same resolved
  working directory and backlog file. Sharing permits viewing, not control.
  Separate worktrees are isolated. A control acknowledgment comes from the
  reporting session and, when available, the runtime's reporting agent ID.
- Submit only authorized diff text and canonical GitHub URLs for real PRs or
  published commits. The canvas checks URL shape, not remote existence.
  **Show diff** displays only the snapshot supplied with the report. The canvas
  SDK does not expose a native diff or session-navigation command.
- Reports and requests persist under `$COPILOT_HOME/extensions/backlog-canvas/artifacts/`,
  wherever the plugin itself is installed, not in the repo or a session
  transcript. They survive a reboot.
  Reports saved under the older trial build's storage key stay on disk but
  are not migrated. Each backlog is limited to 128 reports and each report to
  64 KiB. Only the latest posted ETA is shown, with the reporter's rationale.

The package has no build or runtime dependencies to install. Run
`node --test tests/backlog-canvas.test.mjs` from the repository with Node 22.15+
to exercise the provider and loopback routes with disposable data.
