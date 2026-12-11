# GitHub Action

`realmonsters-hq/realmonsters` (v1) runs [`realmonsters check`](cli.md) on your runner. It is a composite
action. The scanner and the lifecycle library ship inside it as one bundled file plus the data folder, so nothing is installed from npm. The check
step runs under Node 26's permission model, which refuses network access, child processes and writes outside one temporary
folder.

- [Quick start](#quick-start) · [What your first run shows](#what-your-first-run-shows) · [Inputs](#inputs) ·
  [Outputs](#outputs) · [Permissions](#permissions) · [SARIF upload](#sarif-upload-to-code-scanning) ·
  [`fail-on` recipes](#fail-on-recipes) · [Pinning](#pinning-to-a-commit-sha) · [What runs](#what-runs-and-what-does-not) ·
  [Runners](#runners) · [Exit codes](#exit-codes-in-the-log)

## Quick start

Add `.github/workflows/realmonsters.yml`:

<!-- capture: recommended-workflow -->
```yaml
name: realMonsters
on:
  pull_request:
  push:
    branches: [main]
  schedule:
    - cron: "17 9 * * 1"   # Mondays: deadlines move closer even when your code does not change
permissions:
  contents: read
jobs:
  upstream-risks:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1  # v7.0.1
        with:
          persist-credentials: false
      - uses: realmonsters-hq/realmonsters@dc884025e7f93e87698c4b52d40f4934dbb0876a  # v1.0.1
```

- **Report only.** The default `fail-on: none` never fails the job because of a finding. The Markdown report goes to the run's
  **Summary** tab.
- **The weekly schedule matters.** Severity depends on the date, so a risk can become High on a day your code did not change.
  The Monday run is where that shows up first.
- **Every action is pinned to a full commit SHA.** Dependabot proposes the new pin with each weekly release; see
  [Pinning](#pinning-to-a-commit-sha). `persist-credentials: false` keeps the job token out of `.git/config`, which sits
  inside the folder the check is allowed to read.
- **Use `pull_request`, not `pull_request_target`.** The check only reads files, so it is safe on fork pull requests under
  `pull_request`. Under `pull_request_target` with a checkout of the pull request's code, the job would hold a write-capable
  token and your secrets while it processes someone else's files. Do not run this, or any scanner, that way.

## What your first run shows

This is the real result of checking a repository that contains only the workflow above:

<!-- capture: workflow-only -->
```text
realMonsters check · my-service · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 3 upstreams (2 github-action, 1 github-runner); 0 of 0 model ids are in the library.

  LOW      GitHub Actions: pull_request_target (public repos): security change · .github/workflows/realmonsters.yml:14 · security change; usage unconfirmed, capped at Low (we cannot yet tell which of your workflows or actions are affected)

3 upstream risks: 0 Critical, 0 High, 0 Medium, 1 Low, 2 Info
```

These Low findings come from library entries that cover all of GitHub Actions (for example "every action that still runs on
node20"). realMonsters cannot yet tell which of your workflows or actions they affect, so it caps them at Low and says "usage
unconfirmed". Every repository with a workflow sees them. Read them once, check the linked GitHub changelog, and move on. See
[the FAQ](faq.md#why-does-every-repository-show-the-same-github-actions-findings) for what to do about them.

## Inputs

| Input | Default | Values | What it does |
|---|---|---|---|
| `path` | `.` | a directory | What to check, relative to the workspace. It must resolve inside `$GITHUB_WORKSPACE`; otherwise the step stops with `realmonsters: path must be inside the workspace` (exit `2`). |
| `fail-on` | `none` | `none`, `info`, `low`, `medium`, `high`, `critical` | Fail the step when an open risk is at or above this level. `none` reports only. |
| `sarif` | `false` | `true`, `false` | Also write SARIF for code scanning. Only the exact string `true` turns it on. You upload it in a separate step ([below](#sarif-upload-to-code-scanning)). |
| `min-severity` | `low` | `info`, `low`, `medium`, `high`, `critical` | Lowest severity printed in the log. Does not change the summary, the outputs or `fail-on`. `none` is a usage error. |

## Outputs

| Output | Example (sample repository) | Meaning |
|---|---|---|
| `risk-count` | `13` | Open risks found. |
| `max-severity` | `critical` | `none`, `info`, `low`, `medium`, `high` or `critical`. |
| `critical` | `1` | Critical risks. |
| `high` | `4` | High risks. |
| `dataset-version` | `2026-12-11.0c69c838` | Version of the library used. |
| `dataset-date` | `2026-12-11` | Date of the library used. Compare it with today to see how old your pinned data is. |
| `sarif-file` | `/home/runner/work/_temp/realmonsters/realmonsters.sarif` | Path of the SARIF file. Set only when `sarif: true`. |

Read them as `${{ steps.<id>.outputs.max-severity }}`, giving the step an `id`. The outputs are written before the step's exit
code is applied, so they are there even when `fail-on` fails the step (use `if: always()` on the steps that read them).

When the step stops before the check runs (exit `1` for a missing `path`, exit `2` for a bad input), the outputs are empty
strings. Compare with a default, as the recipes below do.

The Action does not expose `medium`, `low` or `failed` yet, although the CLI's `--outputs` file has them. (Declaring them is
planned.)

## Permissions

realMonsters itself needs only:

```yaml
permissions:
  contents: read
```

Permissions apply to the **whole job**, not to one step. Anything you grant for the SARIF upload is also visible to every
other step in that job, including this Action and the `actions/setup-node` step inside it.

## SARIF upload to code scanning

```yaml
jobs:
  upstream-risks:
    runs-on: ubuntu-24.04
    permissions:
      contents: read
      security-events: write   # upload-sarif
      actions: read            # upload-sarif, in private repositories
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1  # v7.0.1
        with:
          persist-credentials: false
      - id: realmonsters
        uses: realmonsters-hq/realmonsters@dc884025e7f93e87698c4b52d40f4934dbb0876a  # v1.0.1
        with:
          sarif: true          # keep path at its default "."
      - if: always() && steps.realmonsters.outputs.sarif-file != '' && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository)
        uses: github/codeql-action/upload-sarif@<full commit SHA of the current v4 release>  # v4.x.y
        with:
          sarif_file: ${{ steps.realmonsters.outputs.sarif-file }}
          category: realmonsters
```

The upload condition uploads from `push`, `schedule` and same-repository pull request runs, and skips pull requests from
forks, which get a read-only token and cannot upload. Uploads from `main` give code scanning the baseline that pull request
alerts are compared with. Copy the `upload-sarif` SHA from the [codeql-action releases](https://github.com/github/codeql-action/releases); do not use a tag.

Know these before you turn it on:

- **Use `sarif: true` only with `path: .`.** SARIF paths are relative to the directory checked, not to the repository. With
  `path: services/api`, an alert for `services/api/src/x.ts` points at `src/x.ts`, the wrong file or none. (A fix is planned.)
- **Code scanning treats these as security alerts.** The SARIF sets `security-severity` (Critical `9.0`, High `7.0`, Medium
  `5.0`, Low `3.0`, Info `1.0`) so that urgent items sort first. If your organization has a ruleset that blocks merges on high
  or critical code scanning alerts, a retiring model will block merges **even with `fail-on: none`**, and the alerts will count
  in your security overview. Decide that on purpose.
- **One alert per file location.** The sample repository's 13 risks become 29 alerts. See
  [CLI → SARIF](cli.md#--sarif-sarif-210).
- **Private repositories** need GitHub Code Security (part of GitHub Advanced Security) for code scanning uploads. Without it,
  skip SARIF; the job summary has the same findings.
- **Least privilege.** If you do not want `security-events: write` on the job that runs the scanner, upload the SARIF file as
  an artifact and upload it to code scanning from a second job that has the permission and runs nothing else.

## `fail-on` recipes

Start with the default for a week, read the summaries, then turn on a threshold.

**Block pull requests on Critical only:**

```yaml
      - uses: realmonsters-hq/realmonsters@dc884025e7f93e87698c4b52d40f4934dbb0876a  # v1.0.1
        with:
          fail-on: critical
```

**Fail on High, but still upload SARIF when it fails:** add `fail-on: high` next to `sarif: true` in the SARIF workflow above.
The upload step's `if: always()` keeps it running after the failure.

**Never fail, but leave a warning when anything is High or worse.** Pass outputs through `env:` instead of writing
`${{ }}` inside the script:

```yaml
      - id: realmonsters
        uses: realmonsters-hq/realmonsters@dc884025e7f93e87698c4b52d40f4934dbb0876a  # v1.0.1
      - if: always() && (steps.realmonsters.outputs.max-severity == 'high' || steps.realmonsters.outputs.max-severity == 'critical')
        env:
          HIGH: ${{ steps.realmonsters.outputs.high || '0' }}
          CRITICAL: ${{ steps.realmonsters.outputs.critical || '0' }}
        run: echo "::warning::realMonsters found $CRITICAL Critical and $HIGH High upstream risks. See the job summary."
```

**Fail only on the scheduled run.** A deadline can turn a run red with no code change. If that would block an unrelated pull
request, keep pull requests report-only and fail only on the schedule:

```yaml
      - uses: realmonsters-hq/realmonsters@dc884025e7f93e87698c4b52d40f4934dbb0876a  # v1.0.1
        with:
          fail-on: ${{ github.event_name == 'schedule' && 'high' || 'none' }}
```

**Check one service in a monorepo** (without SARIF, see above):

```yaml
      - uses: realmonsters-hq/realmonsters@dc884025e7f93e87698c4b52d40f4934dbb0876a  # v1.0.1
        with:
          path: services/billing
          fail-on: high
```

**Another CI system.** Run the CLI directly and use its exit code:

```sh
npx -p @realmonsters/scan@0.1.0 realmonsters check . --fail-on high --report realmonsters.md
```

## Pinning to a commit SHA

Tags can move; a full commit SHA cannot. Pin the Action, and keep the version as a comment so Dependabot can propose updates:

```yaml
      - uses: realmonsters-hq/realmonsters@dc884025e7f93e87698c4b52d40f4934dbb0876a  # v1.0.1
```

`@v1` also works and follows every v1 release. We recommend the full SHA, as above.

Every Monday release (see [Releases](library.md#releases)) is an immutable GitHub release tagged `v1.0.N`, with new data
inside; after it is cut, the `v1` tag moves to it. A `v1.0.N` tag never moves. Because each release has its own version tag,
Dependabot sees it and proposes the new SHA and `# v1.0.N` comment every week.

Then let Dependabot keep every action current, in `.github/dependabot.yml`:

```yaml
version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
```

What a pin does and does not freeze:

- **It freezes the library.** The data ships inside the Action. Every run prints the data's date and warns when it is more than
  30 days old; the `dataset-date` output has the same date. When you see the warning, merge the Dependabot update.
- **It does not freeze Node.** The Action asks `actions/setup-node` for `node-version: 26`, which takes the newest Node 26
  release available to the runner.

## What runs, and what does not

The Action is a composite action with four steps:

| Step | What happens | Network |
|---|---|---|
| 1. Remember Node | Records the directory of the `node` already on `PATH`, if any. | No |
| 2. `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1` (v7.1.0) | Puts Node 26 on `PATH`, from the runner's tool cache or by downloading it. Like any use of setup-node, it receives the job's `GITHUB_TOKEN` through its `token` input default, to download Node. | **Possibly**, to fetch Node 26 |
| 3. Check | Resolves `path`, then runs `node --permission --allow-fs-read=<action>/action-dist/* --allow-fs-read=<path>/* --allow-fs-write=$RUNNER_TEMP/realmonsters/* realmonsters.mjs check …`. Then it appends the outputs to `$GITHUB_OUTPUT` and the report to `$GITHUB_STEP_SUMMARY`. | **No.** Node 26 refuses network access, child processes and any write outside `$RUNNER_TEMP/realmonsters/`. |
| 4. Restore Node (always) | Puts your previous Node first on `PATH` again, so later steps use the Node they had before. | No |

- **Tokens.** realMonsters' own step reads no token and no secret. Its environment holds only `RM_PATH`, `RM_FAIL_ON`,
  `RM_SARIF` and `RM_MIN`, which carry your inputs to the shell; inputs are never pasted into the script with `${{ }}`. The
  nested `actions/setup-node` step gets the job's token by default, as it does in any workflow; with `contents: read` that
  token is read-only.
- **Caching.** Recent `actions/setup-node` releases can restore and save a package-manager cache on their own when your
  repository's `package.json` names a package manager. The Action does not turn that off yet. (Setting
  `package-manager-cache: false` is planned.)
- **Files.** The only files written are `report.md`, `outputs` and, with `sarif: true`, `realmonsters.sarif`, all in
  `$RUNNER_TEMP/realmonsters/`.
- **Where the output goes.** To your job log, the job summary and the step outputs, which GitHub stores and shows to anyone who
  can read the repository's Actions runs. On a public repository that is everyone. Results reach code scanning only if you add
  the upload step.
- **Not done:** no `npm install`, no download of the library, no pull request comments, no issues, no telemetry.

The permission model is defense in depth for our own code, not a sandbox for code you do not trust. It covers the check step,
not steps 1, 2 and 4. See [Trust and security](trust-and-security.md).

## Runners

Use a Linux runner. The path check uses GNU `realpath -e`, which macOS's built-in `realpath` does not support
(`realpath: illegal option -- e`). Windows runners are not tested.

What is tested today: the repository's CI builds the Action's bundle and runs it under `node --permission` on `ubuntu-24.04`.
The composite action itself (`uses:` with its path check, output and summary steps) is not yet run in CI; that job is planned
before launch.

## Exit codes in the log

| Exit | Meaning |
|---|---|
| `0` | The check ran; `fail-on` was not reached. |
| `1` | `fail-on` was reached. **Also** the `path` input does not exist (`realpath: …: No such file or directory`), or the check crashed. Read the log line above the exit code. |
| `2` | A bad input value, or `path` outside the workspace. |
| `3` | The check could not run (for example it could not write a file). |

---
[Docs home](README.md) · [Getting started](getting-started.md) · [CLI](cli.md) · [MCP](mcp.md) · [Trust and security](trust-and-security.md) · [Troubleshooting](troubleshooting.md)
