---
status: accepted
date: 2026-11-28
decision-makers: Daniel Dror
---

# Ship the backlog UI without the rest of the app

## Context and Problem Statement

The personal Backlog extension opens Board, List, and Docs on a selected
workspace Markdown file. Its installed copy contains the web build and Node
adapter. The initial repo-folder package supplied the provider and Live view,
but did not supply the editable views.

How can we distribute the editable canvas without exposing the upstream
checkout or running a separate app?

## Decision Drivers

* Keep existing Markdown, named edits, and session progress calls compatible. Require no new sections or migration.
* Use the existing interface, not a second implementation of it.
* Keep path checks, loopback and capability checks, and stale-revision rejection in place.
* Ship only files that are needed at runtime and cleared for redistribution. Do not fetch or build dependencies at runtime.

## Considered Options

* Package the existing provider and the reviewed Markdown-mode build outputs.
* Install or clone the full upstream app and run its web and API stack.

## Decision Outcome

Chosen option: "Package the existing provider and the reviewed Markdown-mode build outputs", because the browser and agent actions can share the same local Markdown adapter without the API service or database.

`plugins/backlog/com.github.copilot/extensions/backlog-canvas` ships the reviewed Markdown web entry and assets
and standalone Node adapter in `backlog-ui/`, so a user-scope repo-folder
install opens the editable UI by default. The bundled original work is MIT
licensed. Third-party components retain the licenses in `THIRD_PARTY_NOTICES.txt`.
The app icon is omitted because it is not shown in full-page canvas mode.
`install.sh` remains unchanged.

The provider serves the selected workspace-relative Markdown file on a
loopback capability path. The browser and named actions share the
revision-checked adapter. The call shape stays the same: open `backlog-canvas`
with `{"file":"docs/backlog.md"}`, call `read_backlog`, then pass its `file` and
`revision` to `edit_backlog` with one named edit. Missing or unusable
bundles still use the read-only fallback.

### Before and After

Use block diagrams because the package boundary changes, not how edits flow at runtime.

#### Before

```mermaid
flowchart LR
    Build[Backlog UI build outputs] -->|Manual copy| Install
    Package[Agentic Backlog canvas folder] -->|Provider only| Install
    subgraph Install[Personal Backlog extension]
        Provider[Canvas provider] --> Web[Board, List, and Docs]
        Provider --> Adapter[Node Markdown adapter]
        Web --> Adapter
    end
    Adapter --> File[Selected workspace Markdown]
```

#### After

```mermaid
flowchart LR
    Build[Backlog UI build outputs] -->|Allowlisted and cleared| Package[Agentic Backlog canvas folder]
    Package -->|Provider and bundle| Install
    subgraph Install[Personal Backlog extension]
        Provider[Canvas provider] --> Web[Board, List, and Docs]
        Provider --> Adapter[Node Markdown adapter]
        Web --> Adapter
    end
    Adapter --> File[Selected workspace Markdown]
```

### Consequences

* Good, because one folder supplies the canvas without upstream history, a source checkout, an API server, a database, or import data.
* Good, because installation stays opt-in and does not replace existing personal installations automatically.
* Bad, because maintainers must review each new build's asset list, license notices, artwork rights, and hardcoded endpoints.

### Confirmation

Review the exact shipped bytes and their notices before release. Open a
disposable backlog with the shipped UI, check the views and Live, and
confirm a named edit and stale rejection. Test missing bundles and
unsupported files separately. The package needs neither a source checkout
nor credentials.

## Pros and Cons of the Options

### Package the existing provider and the reviewed Markdown-mode build outputs

* Good, because the selected Markdown file remains the source of truth.
* Good, because recipients need no separate process to start or configure.
* Bad, because the generated files need a new review whenever their bytes change.

### Install or clone the full upstream app and run its web and API stack

* Good, because the same deployment would also provide the full upstream app.
* Bad, because it requires access to the private repository and introduces services, state, and setup that this canvas does not need.

## More Information

See [updating the backlog UI](../../backlog-canvas-import.md) for the
import and review procedure. The [Live decision](2026-11-28-live-reporting-boundaries.md)
keeps task reporting independent of that build.

Update, 2026-12-21: the canvas folder moved from `extensions/backlog-canvas`
into the `backlog` plugin, and the plugin replaces the user-scope repo-folder
install. The bundled UI and adapter are unchanged; the folder also gained the
canvas icon. See
[Ship the backlog skill and canvas as one plugin](2026-12-21-ship-backlog-as-one-plugin.md).

Update, 2026-12-22: three tools replace the `read_backlog` and `edit_backlog`
actions, and the bundled build opens backlogs in other formats. See
[Let agents edit backlogs through tools](2026-12-22-edit-backlogs-with-agent-tools.md).
