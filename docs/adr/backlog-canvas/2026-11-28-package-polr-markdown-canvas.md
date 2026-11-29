---
status: accepted
date: 2026-11-28
decision-makers: Daniel Dror
---

# Package the Polr Markdown canvas without the Polr service

## Context and Problem Statement

The personal Backlog extension already opens Polr's Board, List, and Docs on a selected workspace Markdown file. Its installed copy contains the Markdown web build and a Node adapter. There is no repo-folder package to install on another machine.

How can we distribute that canvas without exposing the private Polr checkout or running a separate app?

## Decision Drivers

* Keep existing Markdown, named edits, and session progress calls compatible. Require no new sections or migration.
* Use the real Polr interface, not a second implementation of it.
* Keep path checks, loopback and capability checks, and stale-revision rejection in place.
* Ship only files that are needed at runtime and cleared for redistribution. Do not fetch or build dependencies at runtime.

## Considered Options

* Package the existing provider and the reviewed Markdown-mode build outputs.
* Install or clone Polr and run its regular web and API stack.

## Decision Outcome

Chosen option: "Package the existing provider and the reviewed Markdown-mode build outputs", because the browser and agent actions can share the same local Markdown adapter without the API service or database.

`extensions/backlog-canvas` is a repo folder for user-scope installation. It is not auto-discovered by this repository and is not linked by `install.sh`. The provider continues to choose a workspace-relative Markdown file and serve Polr on a loopback capability path. The browser and named actions share the revision-checked adapter; progress remains separate from the Markdown. The call shape stays the same: open `backlog-canvas` with `{"file":"docs/backlog.md"}`, call `read_backlog`, then pass its `file` and `revision` to `edit_backlog` with one named edit.

### Before and After

Use block diagrams because the package boundary changes, not how edits flow at runtime.

#### Before

```mermaid
flowchart LR
    Build[Polr Markdown build outputs] -->|Local copy| Install
    subgraph Install[Personal Backlog extension]
        Provider[Canvas provider] --> Web[Polr Board, List, and Docs]
        Provider --> Adapter[Node Markdown adapter]
        Web --> Adapter
    end
    Adapter --> File[Selected workspace Markdown]
```

#### After

```mermaid
flowchart LR
    Build[Polr Markdown build outputs] -->|Allowlisted and cleared| Package[Agentic Backlog canvas folder]
    Package -->|User-scope install| Install
    subgraph Install[Personal Backlog extension]
        Provider[Canvas provider] --> Web[Polr Board, List, and Docs]
        Provider --> Adapter[Node Markdown adapter]
        Web --> Adapter
    end
    Adapter --> File[Selected workspace Markdown]
```

### Consequences

* Good, because one folder can supply the canvas without Polr history, source checkout, FastAPI, database, or import data.
* Good, because the rollout is opt-in and does not change existing installations or add Live behavior.
* Bad, because maintainers must review each new build's asset list, license notices, artwork rights, and hardcoded endpoints. Withhold unverified blobs rather than treating a read-only provider as a complete release.

### Confirmation

Review the exact package bytes and their notices before release. In an isolated install, open a disposable backlog in Board, List, and Docs, apply a named agent edit, and confirm a stale revision is rejected without changing the file. Also confirm existing progress calls still work and the canvas needs neither a Polr checkout nor credentials.

## Pros and Cons of the Options

### Package the existing provider and the reviewed Markdown-mode build outputs

* Good, because the selected Markdown file remains the source of truth.
* Good, because recipients need no separate process to start or configure.
* Bad, because the generated files need a new review whenever their bytes change.

### Install or clone Polr and run its regular web and API stack

* Good, because the same deployment would also provide the full Polr product.
* Bad, because it requires access to the private repository and introduces services, state, and setup that this canvas does not need.

## More Information

See the [build import and release audit](../../backlog-canvas-import.md) for the asset allowlist and current release gates.
The separate [Live decision](2026-11-28-live-reporting-boundaries.md) keeps task reporting independent of that build.
