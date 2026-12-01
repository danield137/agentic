# Page Annotator

Draw on local previews and share saved marks with Copilot.
Version **1.0.0**, for the current Copilot desktop app with extension canvases.

## 1. First use

Start your usual local preview server, then ask Copilot:

> Open Page Annotator for http://localhost:3000/ with an 800 by 600 viewport.

Draw with a mouse, pen or touch; switch to **Interact** to use the page.
**Undo last mark** removes the most recent saved stroke. Wait for the saved
status, then ask:

> Read this Page Annotator canvas's get_annotations and describe my marks.

Copilot receives the page URL, viewport dimensions and stroke coordinates, not
a screenshot or the page's DOM. Provide a screenshot separately if visual
interpretation requires one.

## 2. Setup

This repository discovers the project extension automatically. Reload extensions
or start a fresh session after pulling it.

For use in other repositories, ask Copilot to install the extension folder
`https://github.com/danield137/agentic/tree/main/.github/extensions/page-annotator`
at **user scope**, replacing `main` with the feature branch until merged.
The existing `install.sh` does not install extensions. No global installation is
performed by checking out this folder.

Agent-facing calls:

```js
open_canvas({
    canvasId: "page-annotator",
    instanceId: "preview-review",
    input: { url: "http://localhost:3000/", viewportWidth: 800, viewportHeight: 600 }
});
invoke_canvas_action({
    instanceId: "preview-review",
    actionName: "get_annotations",
    input: {}
});
```

Default viewport: 1024 x 640 CSS pixels. Existing drawings retain their original
viewport even when reopened with different dimensions. The preview area has
outer scrollbars when the panel is smaller.

## 3. Saved marks

The extension embeds a local preview, overlays freehand strokes, and saves each
completed mark to a v1 JSON file. Drawings are keyed by the full canonical URL,
including port, query and fragment, not the canvas panel ID.

Files live in `$COPILOT_HOME/extensions/page-annotator/artifacts/`, defaulting to
`~/.copilot/extensions/page-annotator/artifacts/`. They may contain private URLs;
do not commit or share them unintentionally. Future readers must preserve v1
support. This version refuses unknown formats without modifying the file.

Two panels can read the same drawing. Stale edits are rejected rather than
overwritten: use **Reload saved marks** to recover. A save error keeps an
explicit unsaved warning; reloading discards the unsuccessful local mark.
An interrupted writer can leave a `.lock` file: only remove that specific lock
after confirming no Page Annotator writer is running.

Run the dependency-free focused checks from the repository root:

```bash
node --test .github/extensions/page-annotator/annotator.test.mjs
```

The [decision record](../../../docs/adr/page-annotator/2026-11-30-local-preview-canvas.md)
explains the boundaries and tradeoffs.

## 4. Limits

- Only HTTP(S) `localhost`, `127.0.0.1` and `[::1]` URLs, without credentials.
  Run the preview on the same host as the desktop canvas browser.
- Marks are viewport-relative, not element-anchored. Scrolling, internal
  navigation, reloading or changing content can misalign them. The saved URL is
  the initial URL, not a tracked navigation location.
- Interact hides marks. Return to Draw to see them again.
- Preview servers must allow framing: `X-Frame-Options: SAMEORIGIN`/`DENY` and
  restrictive CSP `frame-ancestors` can block embedding. Configure only your own
  development server; the extension does not strip or bypass these headers.
- The preview is sandboxed: scripts and forms work, but popups, downloads and
  top-level navigation are blocked. Off-loopback frame navigation is blocked.
  The canvas does not proxy content or prevent a preview's own network requests.
- Maximum 500 strokes, 5,000 points per stroke and 2 MiB per drawing.
- Freehand input requires a pointing device. Mode, undo and reload controls
  are keyboard-accessible; there is no keyboard drawing alternative.
- The canvas SDK is experimental. The data compatibility promise does not
  guarantee future desktop API compatibility.
