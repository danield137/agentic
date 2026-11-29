# Backlog canvas: import and release review

The [packaging decision](adr/backlog-canvas/2026-11-28-package-polr-markdown-canvas.md)
keeps the existing provider and lets it run the real Polr Markdown UI without the
rest of Polr. This candidate contains the provider and an independent
[Live view](backlog-canvas-live.md). It contains **no generated Polr files**.

## Release requirements

Before distributing a Polr bundle, verify permission for its code and artwork
and include the required third-party notices. The license in `agentic` does not
grant rights to upstream material. Keep the audit and exact build fingerprints
private until the build is cleared.

Allowlist only the entry HTML, its required runtime assets (including lazy
chunks), and the Markdown Node adapter. Never copy a whole output folder or
personal installation. Exclude source maps, local build metadata, environment
files, source history, import data, databases, logs, and user or session state.

For a full-page desktop trial, use a compatible Polr build in an isolated
extension copy. Its `polr-embed/web/index.html` must declare both
`<meta name="polr-canvas-live" content="1">` and
`<meta name="polr-canvas-full-page" content="1">`. Use a matching build with
the filename menu and a Markdown snapshot that includes `source`; earlier
full-page builds linked to the removed `./backlog-details` page. Open the
**Backlog** canvas itself for the trial; the provider returns Polr directly.
A new build needs its own review before distribution.

| Route under the current Polr mount | Contract |
| --- | --- |
| `GET ./file` | Selected path, whether explicit, auto-detected path or `null`, and canvas version. |
| `POST ./file` | Select `{"file":"docs/backlog.md"}`, or `{"file":""}` for auto-detection. Returns `{"url":"..."}` and revokes the old mount only on success. |
| `GET ./adr/<encoded-destination>` | Returns `label`, workspace-relative `name`, and raw `source` for an ADR linked from the selected backlog. |
| `GET ./live-panel` | Active and completed reports, and session progress when posted. |

File and ADR requests require `X-Backlog-Canvas: 1`; selecting a file also
requires same-origin JSON. Use `referrerPolicy: "same-origin"` for the POST.
See the [Live decision](adr/backlog-canvas/2026-11-28-live-reporting-boundaries.md)
for the boundary and fallback behavior.

## Import a cleared build

1. Use the already built outputs from an authorized Polr worktree. For a new
   build, `make build-markdown` in an authorized Polr checkout runs both Vite
   build modes; it is a maintainer step, not an install or runtime step.
2. Resolve local asset references from the entry HTML and chunks, check rights
   and notices, and scan the exact files locally. Print paths, rule names, and
   counts, not suspected values. Distinguish providers, docs, and example URLs
   from deployed endpoints. Record the approved files and hashes in a private
   SHA-256 manifest.
3. Use a clean `agentic` worktree. After approval, set `POLR_WEB` and
   `APPROVED_SHA256SUMS` to absolute paths to the reviewed build and its
   `shasum -a 256` manifest. Fill in `inputs` with the exact approved paths in
   manifest order, then run this in Bash from the `agentic` root.

```bash
(
    set -euo pipefail
    inputs=(
        dist-markdown/index.html
        # Add each approved runtime asset path here, without globs.
        dist-markdown-host/markdown-backlog.mjs
    )
    (cd "$POLR_WEB" && shasum -a 256 "${inputs[@]}") |
        diff -q "$APPROVED_SHA256SUMS" -

    bundle=extensions/backlog-canvas/polr-embed
    mkdir "$bundle"
    for input in "${inputs[@]}"; do
        case "$input" in
            dist-markdown/*) dest="$bundle/web/${input#dist-markdown/}" ;;
            dist-markdown-host/markdown-backlog.mjs) dest="$bundle/markdown-backlog.mjs" ;;
        esac
        mkdir -p "$(dirname "$dest")"
        cp "$POLR_WEB/$input" "$dest"
    done
)
```

Keep the approved notices alongside the runtime in `extensions/backlog-canvas`
so they travel with a folder install. Recheck the finished tree. In an isolated
install, use a disposable Markdown file to verify Board/List/Docs, one named
edit, stale rejection, and progress. For a full-page build, verify that Polr
fills the canvas, the filename menu switches or shows the file without leaving
Polr, and Live shows progress and completed reports. Verify the app's
repo-folder installer accepts all the files at the release ref before
announcing that URL.
