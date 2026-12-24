---
status: accepted
date: 2026-11-30
decision-makers: Daniel Dror
---

# Describe canvas features without coupling them to the Markdown UI

## Context and Problem Statement

The bundled Markdown UI and Backlog provider know about each other's canvas
modes. The provider reads build markers and adds query flags. The UI knows
where to find Copilot's theme, Live, and file switching; it asks the provider
to read linked ADRs. Standalone Markdown mode does not need those dependencies.

## Decision Drivers

* Preserve List, Board, Docs, Live, and the existing file actions in Copilot.
* Keep Copilot-specific presentation and Live reporting in the provider.
* Let the Markdown adapter resolve linked ADRs under the authorized workspace.
* Ship one matching UI and adapter without negotiating older build versions.

## Considered Options

* Describe optional host features in `host.json` and use the standard Markdown mount.
* Keep canvas-specific modes, markers, and routes in both packages.

## Decision Outcome

Chosen option: "Describe optional host features in `host.json` and use the
standard Markdown mount", because the same UI can run without Copilot while
Agentic still controls the canvas features it provides.

The provider opens the selected mount directly and supplies the Backlog
Canvas label, file switch URL, Live tab URL, and Copilot stylesheet in
`host.json`. The adapter reads the backlog, and the Markdown files that its
tasks link to, under the authorized workspace root. File switches still revoke
the previous mount only after a successful selection. Live's page, tools,
reports, and state stay in Agentic; its migration is a separate decision.

`host.json` also has the UI's settings, such as **Show completed**, and a URL to
save them. Every canvas has a port of its own, so the browser would forget them.
The provider keeps them in `artifacts/settings.json`, next to Live's reports.
There's one file for all of a user's backlogs, because the settings are about how
someone likes to read a backlog, not about one file.

### Before and After

Use block diagrams because the change moves responsibility across the UI,
provider, and adapter boundaries.

#### Before

```mermaid
flowchart LR
    Provider[Backlog provider] -->|Build markers and canvas query flags| UI[Markdown UI]
    UI -->|Fixed Live and file controls, linked ADR reads| Provider
    UI -->|Bundles| Theme[Copilot theme]
    UI -->|Read and edit| Adapter[Markdown adapter]
```

#### After

```mermaid
flowchart LR
    Provider[Backlog provider] -->|Plain mount and host description| UI[Markdown UI]
    Provider -->|Serves| Theme[Copilot theme]
    UI -->|Loads the supplied stylesheet| Theme
    UI -->|Host-supplied Live and file controls, settings to keep| Provider
    UI -->|Read, edit, and linked file reads| Adapter[Markdown adapter]
```

### Consequences

* Good, because standalone Markdown mode has no Copilot-specific controls or styling.
* Good, because the adapter owns linked-file checks wherever the UI runs.
* Bad, because the provider and bundle must be updated together. The old canvas protocol is not supported.

### Confirmation

Use the shipped bundle in the extension tests. Check a plain open URL,
the host description and stylesheet, file switching, saved settings, reads of only linked files,
and the unchanged Live and edit actions. Keep the installer size test.

## Pros and Cons of the Options

### Describe optional host features in `host.json` and use the standard Markdown mount

* Good, because the UI has one launch path and need not identify the host.
* Neutral, because support for the old trial setup is not required.

### Keep canvas-specific modes, markers, and routes in both packages

* Good, because an older provider or UI could keep working without a corresponding update.
* Bad, because the UI must carry host-specific rules unrelated to reading and editing Markdown.

## More Information

See [updating the backlog UI](../../backlog-canvas-import.md) for the routes
and [Live reporting boundaries](2026-11-28-live-reporting-boundaries.md)
for the reporting behavior that stays in the provider.
