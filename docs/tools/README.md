# Docs tools

## `capture.mjs`: regenerate every output block

Every output block in `docs/*.md`, and any marked block in the root `README.md` and the two package READMEs
(`packages/scan/README.md`, `packages/mcp/README.md`), is produced by running the real command, never typed by hand. A block
is marked like this:

````markdown
<!-- capture: demo-check -->
```text
(replaced on every run)
```
````

`capture.mjs` holds one entry per marker. It runs the CLI and the MCP server from source with a fixed `--today`, so day counts
do not change between runs, and rewrites the block. It refuses to write a block that contains a local path.

```sh
npm ci --ignore-scripts
node packages/scan/build.mjs && node packages/mcp/build.mjs   # a few blocks run the built bundles under --permission
node docs/tools/capture.mjs            # rewrite the blocks
node docs/tools/capture.mjs --check    # exit 1 if any block is out of date
```

It needs Node 26 (for the `--permission` blocks), `bash`, `grep` and `python3`. It makes no network calls.

Before a release, a maintainer sets `TODAY` at the top of `capture.mjs`, runs it, checks that `--check` exits 0 and reviews
the diff. `ACTION_REF` is set once, on launch day, by `launch-swap.mjs` (below).

## `launch-swap.mjs`: launch-day swap of the pre-launch text

Run once, right after the `v1.0.0` release is tagged. It replaces `<v1.0.0 commit SHA>` with the release's full commit SHA,
drops every "(available at launch)" label, rewrites the pre-launch notes (listed in the script) in `docs/`, the root
`README.md` and the two package READMEs, and sets `ACTION_REF` in `capture.mjs` to the same pin.

```sh
node docs/tools/launch-swap.mjs --action-sha <40-hex commit SHA of v1.0.0>
node docs/tools/capture.mjs && node docs/tools/capture.mjs --check
node docs/tools/launch-swap.mjs --check    # exit 1 while any placeholder or "available at launch" is left
```

It makes no network calls and never runs git. Review `git diff` before committing.
