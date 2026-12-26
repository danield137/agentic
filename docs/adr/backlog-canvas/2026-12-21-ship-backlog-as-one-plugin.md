---
status: accepted
date: 2026-12-21
decision-makers: Daniel Dror
---

# Ship the backlog skill and canvas as one plugin

## Context and Problem Statement

The `backlog` skill writes planning backlogs in a fixed Markdown format, and
the Backlog canvas opens and edits files in that format. They are built
together: the canvas tests read the skill's template. They are installed
apart. `install.sh` links the whole `skills/` folder into `~/.copilot/skills`,
and the canvas is installed on its own from its GitHub repo folder, with user
scope. The canvas also has no icon of its own.

How can one install provide both the skill and the canvas, as one versioned
unit, and how does the canvas get an icon?

## Decision Drivers

* One install provides both parts, through a mechanism that both the Copilot CLI and the Copilot app support.
* Exactly one copy of the skill loads. Copilot uses the first skill it finds with a given name, and personal skills in `~/.copilot/skills` come before plugin skills.
* Existing Live reports stay readable. They are stored under `$COPILOT_HOME/extensions/backlog-canvas/artifacts/live-v1/`.
* The icon meets the runtime's rules. It rejects an icon unless it is a PNG file inside the extension folder, given by a path relative to that folder.

## Considered Options

* One plugin, listed in a marketplace in this repository.
* Keep two installs: `install.sh` for the skill, and a repo-folder install for the canvas.
* One plugin, installed directly from its folder in this repository.

## Decision Outcome

Chosen option: "One plugin, listed in a marketplace in this repository",
because it is the supported way to install a skill and a canvas together, and
it is the install path we verified to load a plugin's canvas.

The plugin uses the Agent Plugins 1.0 format, with the same layout as the
Copilot app's own Excel plugin:

```text
.github/plugin/marketplace.json     marketplace "agentic", lists ./plugins/backlog
plugins/backlog/
├── plugin.json                     name "backlog", version 0.1.0
├── skills/backlog/                 the skill, moved from skills/backlog/
└── com.github.copilot/extensions/backlog-canvas/
                                    the canvas, moved from extensions/backlog-canvas/
```

People install it with `copilot plugin marketplace add danield137/agentic`
and then `copilot plugin install backlog@agentic`, or do the same from
**Customize** in the Copilot app. The marketplace and plugin names form that
install ID, so both stay stable. The canvas then loads as
`plugin:backlog:backlog-canvas`.

The skill moves, and no copy stays in `skills/`. A copy there would reach
`~/.copilot/skills` through `install.sh` and hide the plugin's copy.

The canvas folder keeps its name, `backlog-canvas`, and Live keeps its storage
path. That path comes from `$COPILOT_HOME`, not from where the code is
installed, so reports saved before the move stay visible.

The canvas declares `icon: "icon.png"`: a 128 × 128 PNG of a dark rounded tile
with the icon of the List tab in white, with transparent corners. The
runtime's messages state its rules: "icon must be a non-empty
extension-relative PNG path", "icon must stay within the extension directory",
and "icon must reference a PNG file". In a trial, an SVG icon stopped the
extension from starting, which also removed its tools. The source,
`icon.svg`, sits next to the PNG so the PNG can be rendered again.

Versions don't change. The plugin starts at `0.1.0`, and the canvas keeps
`0.1.0+20261201.0719`.

### Before and After

Use block diagrams because the decision changes where the files live and how
they are installed, not how the canvas behaves at runtime.

#### Before

```mermaid
flowchart LR
    subgraph Repo["agentic repository"]
        Skill["skills/backlog"]
        Canvas["extensions/backlog-canvas"]
    end
    Skill -->|"install.sh links skills/"| Personal["Personal skills: ~/.copilot/skills"]
    Canvas -->|"Repo-folder install, user scope"| UserExt["User extension: ~/.copilot/extensions/backlog-canvas"]
    Personal --> Copilot["Copilot session"]
    UserExt --> Copilot
    UserExt -->|"Live reports"| Store[("Live store: extensions/backlog-canvas/artifacts/live-v1")]
```

#### After

```mermaid
flowchart LR
    subgraph Repo["agentic repository"]
        Catalog[".github/plugin/marketplace.json"]
        subgraph Plugin["plugins/backlog"]
            Skill["skills/backlog"]
            Canvas["com.github.copilot/extensions/backlog-canvas, with icon.png"]
        end
    end
    Catalog -->|"Lists"| Plugin
    Plugin -->|"copilot plugin install backlog@agentic"| Installed["Installed plugin: skill and canvas"]
    Installed --> Copilot["Copilot session"]
    Installed -->|"Live reports"| Store[("Live store: extensions/backlog-canvas/artifacts/live-v1")]
```

### Consequences

* Good, because one install brings both parts at matching versions, and `copilot plugin update backlog@agentic` updates them together.
* Good, because the canvas shows its own icon in the app.
* Good, because Live reports saved before the move stay visible.
* Bad, because `install.sh` no longer provides the `backlog` skill. Anyone who linked `skills/` must install the plugin to keep it.
* Bad, because an earlier user-scope install of the canvas registers the same canvas and tools. It has to be removed by hand, keeping its `artifacts/` folder, where Live stores reports.
* Bad, because an edit to the skill no longer takes effect through the symlink. It reaches an installed plugin only after it is pushed and the plugin is updated.

### Confirmation

`node --test tests/backlog-canvas.test.mjs` checks that the marketplace entry
matches `plugin.json`, that the skill and canvas sit where Agent Plugins 1.0
and the Copilot runtime look for them, and that the canvas icon is a PNG
inside the canvas folder. The existing size check covers the moved canvas.

Before release, install the plugin from the marketplace and start a new
session. Confirm that the `backlog` skill loads, the canvas opens with its
icon, `report_backlog_task` works, and Live still shows earlier reports.

## Pros and Cons of the Options

### One plugin, listed in a marketplace in this repository

* Good, because the CLI and the app both install and update marketplace plugins, and the CLI help says only `plugin@marketplace` installs will be supported in a future release.
* Good, because a trial plugin with this layout, installed through a local marketplace, loaded its skill, its canvas, and its tools.
* Bad, because the repository maintains a catalog entry that must stay in step with `plugin.json`.

### Keep two installs: `install.sh` for the skill, and a repo-folder install for the canvas

* Good, because nothing moves, and skill edits keep taking effect through the symlink.
* Bad, because the skill and the canvas can drift apart, and a new user needs two separate install steps.

### One plugin, installed directly from its folder in this repository

* Good, because it needs no catalog: `copilot plugin install danield137/agentic:plugins/backlog`.
* Bad, because the CLI marks direct installs as deprecated, and we did not verify that a direct install loads the canvas.

## More Information

This decision changes how the canvas is installed, not what it ships. The
[packaging decision](2026-11-28-package-polr-markdown-canvas.md) still governs
the bundled UI, and the [Live decision](2026-11-28-live-reporting-boundaries.md)
still governs reports. See the
[Agent Plugins 1.0 specification](https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.0.0.md)
and the Copilot CLI
[plugin reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference).

Update, 2026-12-25: the consequence "the canvas shows its own icon in the app"
did not hold. In the Copilot app 1.8.0, a canvas tab shows the logo of the
plugin that owns the canvas. The runtime accepts the canvas's `icon` and reports
it to the app, but the app doesn't show it on the tab. In a trial, a canvas without an
icon showed its plugin's logo, and a canvas with only its own icon, like
Backlog, showed none. So the plugin root now has `logo.png`, a copy of
`icon.png`, named in `plugin.json` as `extensions["com.github.copilot"].logo`.
Agent Plugins 1.0 allows no extra top-level fields and keeps data for one client
under `extensions`. The CLI's plugin reference doesn't list `logo`, but GitHub's
[awesome-copilot plugins](https://github.com/github/awesome-copilot/blob/main/plugins/draw/plugin.json)
use it. The canvas keeps `icon: "icon.png"` and the runtime's rules for it. The
icon test also checks that the logo is a PNG inside the plugin folder, and
before release, check for the logo on the Backlog canvas tab.
