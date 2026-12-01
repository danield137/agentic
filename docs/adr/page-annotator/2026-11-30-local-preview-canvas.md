---
status: accepted
date: 2026-11-30
decision-makers: [Daniel Dror]
---

# Annotate local previews with a standalone canvas

## 1. Context and Problem Statement

The repository currently distributes personal instructions and skills, not a
page-annotation UI. Users need to draw on local HTML previews and let Copilot
read those marks without changing the existing installer.

## 2. Decision Drivers

- Ship a small extension for the current Copilot desktop app.
- Preserve v1 drawings in future readers; reject unsupported newer formats.
- Keep saved drawings and user-wide installation outside the repository.
- Do not proxy preview content or depend on access to its DOM.

## 3. Considered Options

- Standalone canvas embedding a local preview with a drawing overlay.
- Inject annotation scripts into each preview application.

## 4. Decision Outcome

Chosen option: standalone canvas, because it works without modifying preview
applications or the existing installer. The user confirmed the design before
implementation.

Open `page-annotator` with `{ "url": "http://localhost:3000/" }`.
`get_annotations` returns versioned strokes, the preview URL, viewport dimensions,
and coordinate-system context. Draw and Interact modes separate drawing from
page interaction; Undo removes the most recent stroke.

Drawings are keyed by the canonical URL, including query and fragment, under
`$COPILOT_HOME/extensions/page-annotator/artifacts/` (default `~/.copilot`).
Atomic file replacement and revision checks prevent partial or stale writes.
Unknown format versions produce an explicit error, never a reset.

### 4.1 Before and After

Block diagrams show the new UI and storage boundaries.

#### 4.1.1 Before

```mermaid
flowchart LR
    User --> Preview[Local preview]
    User --> Chat[Copilot chat]
    Repo[agentic repo] --> Customizations[Instructions and skills]
```

#### 4.1.2 After

```mermaid
flowchart LR
    User --> Canvas[Page Annotator canvas]
    Canvas --> Preview[Local preview]
    Canvas --> Store[User-local v1 drawing files]
    Chat[Copilot chat] --> Action[get_annotations]
    Action --> Store
    Repo[agentic repo] --> Customizations[Instructions and skills]
    Repo --> Canvas
```

### 4.2 Consequences

- Good: no preview build integration, external service, or new dependency.
- Good: stable per-page state survives panel and provider restarts.
- Bad: strokes describe a fixed viewport, not DOM elements. Scrolling,
  navigation, or changed content can invalidate their visual meaning.
- Bad: frame-blocking headers cannot be bypassed; no automatic screenshot or
  DOM capture is provided.
- Neutral: the SDK canvas API is experimental; data compatibility does not
  guarantee compatibility with future desktop APIs.

### 4.3 Confirmation

Use focused Node tests for URL restrictions, storage/version handling, revision
conflicts and HTTP round trips. Smoke-test discovery, open, action routing and
input rejection in the current app. Exercise drawing, undo and persistence in a
browser where browser automation is available.

## 5. Pros and Cons of the Options

### 5.1 Standalone canvas

- Good: one installable repository folder, usable across local preview apps.
- Bad: cross-origin isolation limits scroll and page context.

### 5.2 Injected preview scripts

- Good: could anchor marks to DOM elements and observe scrolling.
- Bad: requires per-application changes and broadens the approved scope.
