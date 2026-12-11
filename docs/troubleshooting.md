# Troubleshooting

Messages are shown exactly as the tools print them. If yours is not here, see [Still stuck?](#still-stuck)

- [Terminal](#terminal) · [GitHub Action](#github-action) · [MCP server](#mcp-server) · [Still stuck?](#still-stuck)

## Terminal

### It printed a wall of JSON

You ran `realmonsters .` without `check`, which runs the inventory scanner. Use `realmonsters check .`. Likewise, `realmonsters`
with no arguments prints the scanner's help, not the checker's; use `realmonsters check --help`.

### `npx @realmonsters/scan check .` does not run

The package has two commands and neither is named `scan`, so `npx` cannot tell which one to run. Name it:
`npx -p @realmonsters/scan@0.1.0 realmonsters check .`

### `npx` cannot find the package

The package is `@realmonsters/scan`, and the program inside it is `realmonsters`, so the command is
`npx -p @realmonsters/scan realmonsters check .`. If you install from a private registry or mirror, it must proxy the public
npm registry. To run unreleased code, see [Getting started → From a clone](getting-started.md#from-a-clone).

### `realmonsters check: unknown option --fail-on=high` (exit 2)

Values go after a space: `--fail-on high`. The same applies to every option.

### `realmonsters check: --min-severity must be info, low, medium, high or critical` (exit 2)

`none` is valid for `--fail-on` only.

### `realmonsters check: --json needs a value` (exit 2), or a file named `--quiet` appeared

A file option takes the next argument as its file name, whatever it is. `--report --quiet` writes a report called `--quiet`.
Put a file name right after `--sarif`, `--report`, `--json`, `--outputs` and `--data`.

### `realmonsters check: --today must be YYYY-MM-DD` (exit 2)

Use the ISO form: `--today 2027-01-31`. Note that only the shape is checked today, so an impossible date such as `2026-02-30` is
accepted and gives odd day counts.

### `realmonsters check: not a directory: …` (exit 3)

The path does not exist, or is a file. The message shows only the last part of the path you typed, so check the whole path.

### `realmonsters check: lifecycle data not found at …` (exit 3)

`--data` points at a folder that does not exist. Point it at a folder of lifecycle `*.json` files, such as
`<clone>/data/lifecycle`. The message `bundled lifecycle data not found; pass --data <dir>` means the install is broken:
reinstall.

### `Checked 0 upstreams (none found)`

Nothing realMonsters tracks was found. That is not the same as "no risks". Check that you pointed it at the repository root,
that your code is not only in skipped folders (`dist`, `build`, `vendor` and others), and see [what is not covered](faq.md#what-is-not-covered).

### `Not in the library yet: …`

Model ids that realMonsters found but has no data for. [Tell us](contributing-data.md).

### `Warning: the lifecycle data is N days old.`

Your installed release's library is old. Update the package or the Action pin, or pass `--data` with a clone.

### `Data: … (-10 days old)`

`--today` is earlier than the library's date. Expected when you look back; ignore it.

### A risk I expected is not printed

`--min-severity` hides lower levels from the terminal (the default hides Info). Use `--min-severity info`, or read the
`--json` file, which always has everything. (The `--report` summary lists Low and above, not Info.)

### Three or four Low findings about GitHub Actions in every repository

Expected. See [the FAQ](faq.md#why-does-every-repository-show-the-same-github-actions-findings).

### It flags realMonsters' own repository

Expected: its tests and fixtures contain model ids on purpose. See [the FAQ](faq.md#why-does-realmonsters-flag-itself).

### The finding points at `.env.example`, not my code

The terminal shows the first location alphabetically. `--json` and SARIF list every location (the `--report` summary shows up
to three). See
[the FAQ](faq.md#why-does-the-terminal-point-at-envexample).

### A finding is in a test file

References found only in tests, fixtures, docs, examples or evals are one level lower and capped at Medium. If it is still
wrong, [open an issue](contributing-data.md).

### `realmonsters check: Access to this API has been restricted. Use --allow-fs-write to manage permissions.` (exit 3)

You ran under `node --permission` and asked for an output file outside the folder you allowed. Put every output file under the
folder you passed to `--allow-fs-write`.

### A Node stack trace and exit code 1 under `--permission`

A stack trace that ends in `Error: Access to this API has been restricted. Use --allow-fs-read to manage permissions.` means Node
refused to load part of realMonsters itself, usually its `typescript` dependency. From a clone, allow reads of the whole
checkout (`--allow-fs-read="/path/to/realmonsters/*"`), not just `packages/scan/*`. From an `npx` cache, use a global install
instead. See [Trust and security](trust-and-security.md#3-run-it-so-node-enforces-no-network).

The exit code is `1`, which is also what `--fail-on` uses. In CI, read the log before treating a `1` as a finding.

### Summary says `fail-on high: 5 at or above`, but the exit code is 3

The `--outputs` file could not be written; that write happens after the summary. Check the path you gave `--outputs`.

## GitHub Action

### `realmonsters: path must be inside the workspace` (exit 2)

`path` resolves outside `$GITHUB_WORKSPACE`. Use a path relative to the checkout.

### `realpath: …: No such file or directory` (exit 1)

`path` does not exist, often because `actions/checkout` did not run first. Check out first, and check the spelling. This exit code
is `1`, the same as "`fail-on` reached", so read the log line.

### `realpath: illegal option -- e`

You are on a macOS runner. Use a Linux runner such as `ubuntu-24.04`. Windows runners are not tested.

### The step failed but I did not set `fail-on`

The default `none` never fails on findings. Exit `2` is a bad input; exit `1` without a `fail-on` line in the log is a missing
`path` or a crash; exit `3` means the check could not run. Read the line above the exit code.

### The step fails, but the log looks fine

`fail-on` was reached. The last line of the check says `fail-on high: N at or above`. Use `fail-on: none` to report only.

### No alerts in code scanning

You need `sarif: true`, the `upload-sarif` step and `security-events: write` (plus `actions: read` on a private repository).
Private repositories also need GitHub Code Security. Pull requests from forks cannot upload. See
[SARIF upload](github-action.md#sarif-upload-to-code-scanning).

Only pull request runs upload, and `main` shows nothing? Check the `if:` on the upload step. A condition that compares
`github.event.pull_request.head.repo.full_name` alone is false on `push` and `schedule` runs. Use the one on the
[SARIF upload](github-action.md#sarif-upload-to-code-scanning) page, which starts with `github.event_name != 'pull_request' ||`.

### SARIF upload: "Resource not accessible by integration"

The job lacks `security-events: write`, or the run is a pull request from a fork. Add the permission; skip the upload for forks.

### The SARIF upload step was skipped after the check failed

A step after a failed step is skipped by default. Use `if: always() && steps.<id>.outputs.sarif-file != ''`.

### Code scanning alerts point at the wrong files

You set `path` to a subdirectory. SARIF paths are relative to `path`. Use `sarif: true` only with `path: .`.

### Merges are blocked since I turned on SARIF

Your organization's code scanning ruleset blocks on high or critical security alerts, and realMonsters' SARIF carries
`security-severity`. This happens even with `fail-on: none`. See [SARIF upload](github-action.md#sarif-upload-to-code-scanning).

### `steps.<id>.outputs.medium` is empty

The Action declares `risk-count`, `max-severity`, `critical`, `high`, `dataset-version`, `dataset-date` and `sarif-file` only.
Use those, or run the CLI with `--outputs`.

### An `if:` on the outputs fires when nothing was found

When the step stops before the check runs, the outputs are empty strings, and `'' != '0'` is true. Give a default:
`steps.<id>.outputs.critical || '0'`.

### Later steps use a different Node

They should not: the Action restores your previous Node on `PATH`. If you see this, please
[open an issue](https://github.com/realmonsters-hq/realmonsters/issues).

## MCP server

### The agent does not list realMonsters tools

The client did not start the server. Run the same command by hand in a terminal: it should print `[realmonsters-mcp] ready: …`
on stderr and then wait for input (press Ctrl+C to stop it). From a clone, use the absolute path to the clone's `tsx`, as in
[MCP → From a clone](mcp.md#from-a-clone).

`ready` means the server started. It does not prove that `--repo` exists: the line shows only the last folder name of the
path (`ready: repo dir` for `/no/such/dir`). Check that the name in the `ready` line is your repository's, and that the full
path exists. (A startup check that refuses a missing `--repo` is planned before 0.1.0.)

### Every tool returns `internal error`

The server started, but the `--repo` path probably does not exist. This is what an unedited placeholder or a typo in the path
looks like when you run the command by hand:

```text
[realmonsters-mcp] ready: repo dir, 236 verified change items
[realmonsters-mcp] error in tools/call: not a directory: dir
```

Both lines show only the last folder name. Check the full absolute path after `--repo` in your client's config (for example,
replace `/absolute/path/to/your/repo` in the Cursor file), then restart the server.

### It checked the wrong folder

`--repo` was relative, or missing, and the client started the server somewhere else. Use an absolute `--repo` path.

### The agent says there are no risks, but the CLI shows some

`list_risks` hides Low and Info by default. Ask for `min_severity: low`.

### `check_upgrade` says `unknown` for a model I know is retiring

Use the prefixed subject, `model:<vendor>/<id>`, for example `model:openai/gpt-4o`. A bare id is not recognized. See
[subject forms](mcp.md#subject-forms).

### `risk_id must look like rsk_ followed by 10 hex characters`

The agent passed a malformed id. Ask it to call `list_risks` first.

### `No open risk rsk_… for this repository. Call list_risks to see current ids.`

The risk was fixed, the id is from another repository, or the scan changed. Call `list_risks` with `refresh: true`.

### A change I just made does not show up

Results are cached for five minutes, and the first call after that re-scans. Ask for `list_risks` with `refresh: true` to
re-scan now.

### `[realmonsters-mcp] lifecycle data not found at …`

`--data` points at a folder that does not exist. Fix it or drop it.

### Hardened setup: `Access to this API has been restricted` when the server starts

`--allow-fs-read` does not cover the package (including its `node_modules/typescript`) or the repository. Use the global-install
recipe in [MCP → Hardened setup](mcp.md#hardened-setup-node---permission), with absolute paths ending in `/*`. From a clone,
allow reads of the whole checkout.

### The CLI and the MCP server disagree

They may be different releases with different library snapshots. Compare the `Data:` line of `realmonsters check` with
`dataset.version` in any tool result, and update the older one. Also remember that `list_risks` hides Low by default.

## Still stuck?

[Open an issue](https://github.com/realmonsters-hq/realmonsters/issues) with the command you ran, its output and your Node
version (`node --version`). realMonsters output contains no lines of your code, but it does list your file paths, dependencies
and models. Read it before you paste it into a public issue, and remove anything you would not publish.

Security problems go to [SECURITY.md](../SECURITY.md), not to a public issue.

---
[Docs home](README.md) · [CLI](cli.md) · [GitHub Action](github-action.md) · [MCP](mcp.md) · [FAQ](faq.md)
