# Update the backlog UI

The [packaging decision](adr/backlog-canvas/2026-11-28-package-polr-markdown-canvas.md)
ships the backlog UI and its Node adapter in
[`backlog-ui/`](../extensions/backlog-canvas/backlog-ui/). Build
`20261129_0840` comes from Polr's Markdown mode. A folder install uses these
files directly; no checkout, dependency install, or backend is needed at runtime.

## Release requirements

Use only a build cleared for distribution and include the
[third-party notices](../extensions/backlog-canvas/backlog-ui/THIRD_PARTY_NOTICES.txt)
for its exact dependencies. Original work in the bundle is
[MIT licensed](../extensions/backlog-canvas/LICENSE). Keep internal audit
artifacts and local source paths out of the repo.

The Copilot app's repo-folder installer has a **1,000,000-byte per-file
limit**. Keep every extension file below that limit and target at most
900,000 bytes per build asset to leave room for growth.

Use the reviewed manifest to allowlist the entry HTML, its runtime chunks
and stylesheets, and the Node Markdown adapter. Omit the app icon, which is
not shown in full-page canvas mode. Never copy a whole output folder or
personal installation. Exclude source maps, local build metadata, environment
files, source history, import data, databases, logs, and user or session state.

The full-page build's `backlog-ui/web/index.html` must declare both
`<meta name="polr-canvas-live" content="1">` and
`<meta name="polr-canvas-full-page" content="1">`. Keep the filename menu
and a Markdown snapshot that includes `source` in sync with the provider.

| Route under the current backlog UI mount | Contract |
| --- | --- |
| `GET ./file` | Selected path, whether explicit, auto-detected path or `null`, and canvas version. |
| `POST ./file` | Select `{"file":"docs/backlog.md"}`, or `{"file":""}` for auto-detection. Returns `{"url":"..."}` and revokes the old mount only on success. |
| `GET ./adr/<encoded-destination>` | Returns `label`, workspace-relative `name`, and raw `source` for an ADR linked from the selected backlog. |
| `GET ./live-panel` | Active and completed reports, and session progress when posted. |

File and ADR requests require `X-Backlog-Canvas: 1`; selecting a file also
requires same-origin JSON. Use `referrerPolicy: "same-origin"` for the POST.
See the [Live decision](adr/backlog-canvas/2026-11-28-live-reporting-boundaries.md)
for the boundary and fallback behavior.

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

3. Move the old `extensions/backlog-canvas/backlog-ui` out of the worktree and
   put the verified staging directory in its place. Do not mix in old hashed
   chunks. Update the build ID above and recheck all changed paths.
4. Run `node --test tests/backlog-canvas.test.mjs`, including the size check
   for the entire extension folder. In an isolated canvas with a disposable
   file, check **List**, **Board**, **Docs**, **Live**, and the filename menu.
   Verify the repo-folder installer at the release ref.
