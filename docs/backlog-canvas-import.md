# Update the backlog UI

The [packaging decision](adr/backlog-canvas/2026-11-28-package-polr-markdown-canvas.md)
ships the backlog UI and its Node adapter in
[`backlog-ui/`](../plugins/backlog/com.github.copilot/extensions/backlog-canvas/backlog-ui/). Build
`20261224_0821` comes from Polr `main` at `31db84a`, with `SOURCE_DATE_EPOCH` set to
that commit's time. A plugin install uses these files directly; no checkout,
dependency install, or backend is needed at runtime.

## Release requirements

Use only a build cleared for distribution and include the
[third-party notices](../plugins/backlog/com.github.copilot/extensions/backlog-canvas/backlog-ui/THIRD_PARTY_NOTICES.txt)
for its exact dependencies. Original work in the bundle is
[MIT licensed](../plugins/backlog/com.github.copilot/extensions/backlog-canvas/LICENSE). Keep internal audit
artifacts and local source paths out of the repo.

The Copilot app's repo-folder installer has a **1,000,000-byte per-file
limit**. Keep every extension file below that limit and target at most
900,000 bytes per build asset to leave room for growth.

Use the reviewed manifest to allowlist the entry HTML, its runtime chunks
and stylesheets, and the Node Markdown adapter. Omit the backlog UI's app
icon, which is not shown in full-page canvas mode; the canvas icon,
`icon.png`, stays. Never copy a whole output folder or
personal installation. Exclude source maps, local build metadata, environment
files, source history, import data, databases, logs, and user or session state.

The provider opens the selected mount directly at `<mount>/`, or
`<mount>/?view=live` for a Live link. Ship a matching UI and adapter together;
the provider does not negotiate older builds. The provider passes the
authorized workspace root to the adapter for reads of linked files.

| Route under the current backlog UI mount | Contract |
| --- | --- |
| `GET ./host.json` | Describes the Backlog Canvas label, `changeFile` URL and selection metadata, Live tab, stylesheet, and `settings` URL with the settings saved so far. |
| `POST ./file` | Select `{"file":"docs/backlog.md"}`, or `{"file":""}` for auto-detection. Returns `{"url":"<new mount>/"}` and revokes the old mount only on success. |
| `POST ./settings` | Saves the UI's settings, such as `{"completed":true,"archived":false}`, for all of the user's backlogs, and keeps the ones that it doesn't get. Returns `{}`. |
| `GET` / `PATCH ./__polr/markdown` | Adapter reads and revision-checked edits of the selected backlog. |
| `GET ./__polr/markdown/linked?destination=<encoded-link>` | Adapter returns the workspace-relative `name` and raw `source` of a Markdown file that a task links to. |
| `GET ./live-panel` | Active and completed reports, and session progress when posted. |
| `GET ./copilot-theme.css` | Canvas colors supplied by Agentic, separate from the bundled UI. |

Host and adapter JSON calls require `X-Polr-Markdown: 1` on loopback.
Writes also require JSON and a matching `Origin`; use
`referrerPolicy: "same-origin"`. `host.json` advertises the current path,
whether it was explicit, and the auto-detected path (or `null`) in
`changeFile`. See the [host decision](adr/backlog-canvas/2026-11-30-describe-backlog-host-features.md)
for the boundary.

## Replace the bundle

1. In an authorized upstream worktree, run `make build-markdown` to build both
   outputs. Resolve the entry HTML and chunk references, check code and
   artwork rights, collect the exact notices, and scan for private endpoints,
   paths, and secrets. Keep scan output redacted.
2. Record only the approved paths and hashes in a private `shasum -a 256`
   manifest relative to the upstream root. From a clean `agentic` worktree,
   set `UI_BUILD_ROOT`, `APPROVED_SHA256SUMS`, and `UI_NOTICES` to the reviewed
   worktree, manifest, and notices. Set `STAGING_BUNDLE` to a new directory
   outside the repo. The script reads the exact file list from the manifest.
   Run it in Bash from the `agentic` root:

```bash
(
    set -euo pipefail
    test -s "$APPROVED_SHA256SUMS"
    runtime='^apps/web/(dist-markdown/(index\.html|assets/[A-Za-z0-9_.-]+\.(js|css))|dist-markdown-host/markdown-backlog\.mjs)$'
    inputs=()
    while read -r digest input; do
        if [[ ! $digest =~ ^[0-9a-f]{64}$ || ! $input =~ $runtime ]]; then
            printf 'Unexpected entry in the runtime manifest.\n' >&2
            exit 1
        fi
        if [ "$(wc -c < "$UI_BUILD_ROOT/$input")" -ge 1000000 ]; then
            printf 'File is too large to install: %s\n' "$input" >&2
            exit 1
        fi
        inputs+=("$input")
    done < "$APPROVED_SHA256SUMS"
    (cd "$UI_BUILD_ROOT" && shasum -a 256 "${inputs[@]}") |
        diff -q "$APPROVED_SHA256SUMS" -

    mkdir "$STAGING_BUNDLE"
    (
        for input in "${inputs[@]}"; do
            case "$input" in
                apps/web/dist-markdown/*) dest="$STAGING_BUNDLE/web/${input#apps/web/dist-markdown/}" ;;
                apps/web/dist-markdown-host/markdown-backlog.mjs) dest="$STAGING_BUNDLE/markdown-backlog.mjs" ;;
                *) printf 'Unexpected input: %s\n' "$input" >&2; exit 1 ;;
            esac
            mkdir -p "$(dirname "$dest")"
            cp "$UI_BUILD_ROOT/$input" "$dest"
            digest=$(shasum -a 256 < "$dest")
            printf '%s  %s\n' "${digest%% *}" "$input"
        done
    ) | diff -q "$APPROVED_SHA256SUMS" -
    test -f "$STAGING_BUNDLE/web/index.html"
    test -f "$STAGING_BUNDLE/markdown-backlog.mjs"
    cp "$UI_NOTICES" "$STAGING_BUNDLE/THIRD_PARTY_NOTICES.txt"
)
```

3. Move the old `plugins/backlog/com.github.copilot/extensions/backlog-canvas/backlog-ui`
   out of the worktree and put the verified staging directory in its place.
   Do not mix in old hashed chunks. Update the build ID above and recheck all
   changed paths.
4. Run `node --test tests/backlog-canvas.test.mjs`, including the size check
   for the entire extension folder. In an isolated canvas with a disposable
   file, check **List**, **Board**, **Docs**, **Live**, and the filename menu.
   Verify a marketplace install of the plugin at the release ref.
