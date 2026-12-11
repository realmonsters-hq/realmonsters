# CLI reference

The `@realmonsters/scan` package (available at launch) installs one program under two names:

| Command | What it does |
|---|---|
| `realmonsters check [dir] [options]` | Scan, match and report in one offline step. This is what most people want. |
| `realmonsters-scan <dir> [options]` | Inventory only: lists what the repository depends on, with file and line. No matching, no risks. |

Both names run the same file. If the first argument is `check`, it runs the checker; anything else runs the inventory
scanner. So `realmonsters .` (without `check`) prints inventory JSON, not risks, and `realmonsters` with no arguments prints
the scanner's help.

```sh
npx -p @realmonsters/scan@0.1.0 realmonsters check .           # one-off
npm install -g --ignore-scripts @realmonsters/scan@0.1.0        # or install it, then run: realmonsters check .
```

From a clone: `npx tsx packages/scan/src/cli.ts check <dir>` (see [Getting started](getting-started.md#from-a-clone)).
Requires Node.js 22 or later.

All output on this page is real. Unless a section says otherwise, it was captured from the sample repository
`fixtures/northwind` as of December 11, 2026.

- [`realmonsters check`](#realmonsters-check): [options](#options) · [exit codes](#exit-codes) ·
  [terminal output](#terminal-output) · [`--outputs`](#--outputs-keyvalue-lines) · [`--report`](#--report-markdown) ·
  [`--json`](#--json-the-match-result) · [`--sarif`](#--sarif-sarif-210) · [what it reads](#what-check-reads)
- [`realmonsters-scan`](#realmonsters-scan)
- [Recipes](#recipes)

## `realmonsters check`

<!-- capture: check-help -->
```text
realmonsters check dev
Usage: realmonsters check [dir] [options]

Finds the upstream changes that put this repository at risk: retiring AI models,
end-of-life runtimes, deprecated platforms. Runs offline on your machine or CI runner.

Options
  --fail-on <level>   exit 1 if any open risk is at or above: none (default), info, low, medium, high, critical
  --sarif <file>      write SARIF 2.1.0 (GitHub code scanning)
  --report <file>     write the Markdown report (for example $GITHUB_STEP_SUMMARY)
  --json <file>       write the matched risks as JSON
  --outputs <file>    append key=value results (for example $GITHUB_OUTPUT)
  --data <dir>        lifecycle data to use instead of the bundled copy
  --min-severity <l>  lowest severity printed to the terminal (default low)
  --today YYYY-MM-DD  evaluate deadlines as of this date
  --quiet             print only the summary line

Exit codes: 0 ok · 1 --fail-on threshold reached · 2 usage error · 3 failed
```

(From source the first line says `dev`; a released build prints its version, for example `realmonsters check 0.1.0`.)

### Options

| Option | Value | Default | Behavior |
|---|---|---|---|
| `[dir]` | a directory | `.` | The repository to check. At most one; a second one is a usage error. |
| `--fail-on` | `none`, `info`, `low`, `medium`, `high`, `critical` | `none` | Exit `1` when at least one open risk is at or above this level. `none` never fails; `info` fails on any risk. |
| `--sarif` | file path | none | Write SARIF 2.1.0. Overwrites the file. |
| `--report` | file path | none | Write the Markdown report. Overwrites the file. |
| `--json` | file path | none | Write the full match result as JSON. Overwrites the file. |
| `--outputs` | file path | none | **Append** `key=value` lines (made for `$GITHUB_OUTPUT`). |
| `--data` | directory | the bundled library | Read lifecycle files (`*.json`) from this directory instead. |
| `--min-severity` | `info`, `low`, `medium`, `high`, `critical` | `low` | Lowest severity printed as a risk line. Affects the terminal only: the totals, `--fail-on` and every output file still include everything. `none` is rejected. |
| `--today` | `YYYY-MM-DD` | today, in UTC | Measure deadlines as of this date. Use it to look ahead ("what turns red by January 31?") or to get output that does not change from day to day. |
| `--quiet`, `-q` | none | off | Print only the summary line. |
| `--help`, `-h` | none | none | Print help and exit `0`. |

Rules that trip people up:

- **A value is the next argument.** Write `--fail-on high`. The `--fail-on=high` form is reported as an unknown option.
- **The next argument is taken as the value, whatever it is.** `--report --quiet` writes a report to a file named `--quiet`.
  The `needs a value` error appears only when the option is the last argument.
- **`--today` checks the shape, not the calendar.** `--today 2026-02-30` is accepted today. Use real dates. (A fix that
  rejects impossible dates is planned before 0.1.0.)
- **Relative file paths** are relative to the directory you run the command from, not to `[dir]`.

### Exit codes

| Code | When |
|---|---|
| `0` | The check ran, and `--fail-on` is `none` or no risk reached it. |
| `1` | At least one open risk is at or above `--fail-on`. The summary line ends with `fail-on <level>: <n> at or above`. |
| `2` | Usage error. Nothing was scanned. |
| `3` | The check could not run: the directory or the `--data` directory is missing, or an output file could not be written. |

Two cases to know about:

- **`--outputs` is written after the summary.** If that write fails, you see the summary (even `fail-on high: 5 at or above`)
  and then the error, and the exit code is `3`, not `1`. Every other output file is written before the summary.
- **A crash while Node loads realMonsters itself currently exits `1`**, the same code as "threshold reached". Errors during
  the check exit `3`. The case seen in practice is a hardened `node --permission` run that cannot read the package's own `typescript` dependency (see
  [Troubleshooting](troubleshooting.md#a-node-stack-trace-and-exit-code-1-under---permission)). In CI, read the log before
  you treat a `1` as a finding. (A fix that maps every crash to `3` with a one-line message is planned before 0.1.0.)

Every usage error, verbatim (each exits `2`):

<!-- capture: usage-errors -->
```text
realmonsters check: --fail-on must be one of none, info, low, medium, high, critical
realmonsters check: --min-severity must be info, low, medium, high or critical
realmonsters check: --today must be YYYY-MM-DD
realmonsters check: unexpected argument extra-dir
realmonsters check: unknown option --bogus
realmonsters check: unknown option --fail-on=high
realmonsters check: --json needs a value
```

Runtime failures (each exits `3`):

<!-- capture: runtime-errors -->
```text
realmonsters check: not a directory: does-not-exist
realmonsters check: lifecycle data not found at /nope
```

`not a directory:` shows only the last part of the path you typed. Check the full path you passed.

### Terminal output

<!-- capture: northwind-check -->
```text
realMonsters check · northwind · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 27 upstreams (2 api-host, 2 container-image, 3 github-action, 2 github-runner, 2 llm-model, 13 package, 3 runtime); 2 of 2 model ids are in the library.

  CRITICAL claude-sonnet-4-5-20250929 retired 2026-11-30 · .env.example:4 · retired: calls to it fail
  HIGH     gpt-4o-mini (alias of gpt-4o-mini-2024-07-18) snapshot retires 2027-01-14 · src/config/models.ts:3 · the snapshot this alias points to retires in 34 days (inferred; the vendor gives no date for the alias)
  HIGH     PostgreSQL 14 is past end of life · docker/db.Dockerfile:1 · past end of life: no more fixes, including security
  HIGH     Python 3.10 is past end of life · .github/workflows/ci.yml:19 · past end of life: no more fixes, including security
  HIGH     Node.js 20 is past end of life · Dockerfile:1 · past end of life: no more fixes, including security
  LOW      GitHub runner ubuntu-22.04: ubuntu-22.04 deprecated (2027-04-17) · .github/workflows/ci.yml:14 · deprecation in 127 days
  LOW      Node.js 22 end of life 2027-04-30 · .github/workflows/ci.yml:10 · end of life in 140 days
  LOW      GitHub Actions: pull_request_target (public repos): security change · .github/workflows/ci.yml:7 · security change; usage unconfirmed, capped at Low (we cannot yet tell which of your workflows or actions are affected)
  LOW      GitHub runner ubuntu-latest: ubuntu-26.04 migration: behavior change · .github/workflows/ci.yml:5 · behavior change on the version you use; not every evidence check passed and no person has reviewed it
  LOW      Anthropic API: anthropic-version 2026-10-21: breaking change · src/agents/summarize.ts:3 · breaking change on the version you use; usage unconfirmed, capped at Low; not every evidence check passed and no person has reviewed it (we see the API host in…
  LOW      Notion API: Notion-Version (older versions): behavior change · src/integrations/notion.ts:3 · behavior change on the version you use; not every evidence check passed and no person has reviewed it (we see the API host in your code but cannot tell which e…

13 upstream risks: 1 Critical, 4 High, 0 Medium, 6 Low, 2 Info
```

Line by line:

| Line | Meaning |
|---|---|
| `as of 2026-12-11` | The date deadlines are measured from: today in UTC, or `--today`. |
| `Data: … (0 days old) · 1046 entries · 2026-12-11.0c69c838` | The bundled library's date, entry count and version. If the data is more than 30 days older than the `as of` date, a `Warning: the lifecycle data is N days old.` line follows. With `--today` earlier than the data's date, the age is negative; that is expected. |
| `Checked 27 upstreams (…)` | Everything the scanner found, by kind. `none found` means nothing was detected, which is not the same as "no risks". The count includes packages, which are listed for import tracing but never matched ([packages are out of scope](faq.md#why-not-dependabot-or-renovate)). |
| `2 of 2 model ids are in the library` | Model ids the library knows. Unknown ones are listed on a `Not in the library yet:` line (up to 15). Please [report them](contributing-data.md). |
| Risk lines | Severity, title, the first location (`file:line`) and why it has this severity. |
| Last line | The totals, with the `fail-on` result when `--fail-on` is set. Always printed, even with `--quiet`. |

Notes on the risk lines:

- **Order:** highest severity first; within a severity, the soonest upcoming deadline, then the most recently passed one, then
  undated items.
- **One location per line.** Paths sort alphabetically, so a dotfile such as `.env.example` can be the one shown even when the
  same model is also in `src/`. `--json` and SARIF list every location, and the MCP tool `get_impact` lists up to 100 of each
  kind. The `--report` summary shows up to three (see [below](#--report-markdown)).
- **Truncation:** the terminal cuts titles at 120 characters and the reason at 160, ending in `…`, sometimes mid-word. The
  output files are not cut this way.
- **Plurals:** `Checked 1 upstreams` is a known wording bug.

With `--fail-on` and `--quiet` (exit code `1`):

```sh
realmonsters check fixtures/northwind --fail-on high --quiet
```

<!-- capture: northwind-fail-high -->
```text
13 upstream risks: 1 Critical, 4 High, 0 Medium, 6 Low, 2 Info · fail-on high: 5 at or above
```

A model id the library does not know, in a two-line file:

<!-- capture: unknown-model-file -->
```ts
const a = "gpt-4o-mini";
const b = "grok-99-test";
```

<!-- capture: unknown-model -->
```text
realMonsters check · demo-unknown · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 2 upstreams (2 llm-model); 1 of 2 model ids are in the library.
Not in the library yet: grok-99-test.

  HIGH     gpt-4o-mini (alias of gpt-4o-mini-2024-07-18) snapshot retires 2027-01-14 · src/a.ts:1 · the snapshot this alias points to retires in 34 days (inferred; the vendor gives no date for the alias)

1 upstream risk: 0 Critical, 1 High, 0 Medium, 0 Low, 0 Info
```

A repository with nothing to check:

<!-- capture: empty-repo -->
```text
realMonsters check · empty · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 0 upstreams (none found); 0 of 0 model ids are in the library.

No upstream risks at low or above in what this repository uses.
Next retirement in the library: gemini-live-2.5-flash-native-audio retires 2026-12-13. Add realMonsters to CI (report-only) to hear first.
0 upstream risks: 0 Critical, 0 High, 0 Medium, 0 Low, 0 Info
```

Looking ahead: the same sample as of January 31, 2027, High and above only:

```sh
realmonsters check fixtures/northwind --today 2027-01-31 --min-severity high
```

<!-- capture: northwind-ahead -->
```text
realMonsters check · northwind · as of 2027-01-31
Data: 2026-12-11 (51 days old) · 1046 entries · 2026-12-11.3463517b
Warning: the lifecycle data is 51 days old. Update realMonsters (or pass --data) for current dates.
Checked 27 upstreams (2 api-host, 2 container-image, 3 github-action, 2 github-runner, 2 llm-model, 13 package, 3 runtime); 2 of 2 model ids are in the library.

  CRITICAL claude-sonnet-4-5-20250929 retired 2026-11-30 · .env.example:4 · retired: calls to it fail
  HIGH     GitHub runner ubuntu-22.04: ubuntu-22.04 deprecated (2027-04-17) · .github/workflows/ci.yml:14 · retires in 76 days
  HIGH     Node.js 22 end of life 2027-04-30 · .github/workflows/ci.yml:10 · deadline in 89 days
  HIGH     gpt-4o-mini (alias of gpt-4o-mini-2024-07-18) snapshot retired 2027-01-14 · src/config/models.ts:3 · the snapshot this alias points to retired on 2027-01-14 (inferred; the vendor gives no date for the alias)
  HIGH     PostgreSQL 14 is past end of life · docker/db.Dockerfile:1 · past end of life: no more fixes, including security
  HIGH     Python 3.10 is past end of life · .github/workflows/ci.yml:19 · past end of life: no more fixes, including security
  HIGH     Node.js 20 is past end of life · Dockerfile:1 · past end of life: no more fixes, including security

13 upstream risks: 1 Critical, 6 High, 0 Medium, 4 Low, 2 Info
```

### `--outputs`: key=value lines

```sh
realmonsters check fixtures/northwind -q --fail-on high --outputs outputs.txt
```

<!-- capture: northwind-outputs -->
```text
risk-count=13
critical=1
high=4
medium=0
low=6
max-severity=critical
dataset-version=2026-12-11.3463517b
dataset-date=2026-12-11
failed=true
```

| Key | Value |
|---|---|
| `risk-count` | Number of open risks. |
| `critical`, `high`, `medium`, `low` | Count per severity. There is no `info` key. |
| `max-severity` | `none`, `info`, `low`, `medium`, `high` or `critical`. |
| `dataset-version` | `<library date>.<first 8 hex characters of a hash of the library>`. |
| `dataset-date` | The library's date. |
| `failed` | `true` when `--fail-on` was reached. Always `false` without `--fail-on`. |

The file is appended to, never truncated. Values are numbers, fixed words and dataset ids only, with line breaks removed, so
nothing from the library can add lines to `$GITHUB_OUTPUT`. The GitHub Action exposes some of these keys as step outputs; see
[GitHub Action → Outputs](github-action.md#outputs).

### `--report`: Markdown

Made for `$GITHUB_STEP_SUMMARY`, pull request comments or a wiki. Its parts:

1. A title line and the totals.
2. **Act this week:** up to three High or Critical risks, each with where (up to three locations, then "and N more"), by
   when, why, what to do, how the evidence was checked, the versions seen, the `rsk_` id to give your agent, and the vendor's
   quote with its link and the date it was seen.
3. **Also open:** a table of every other risk at Low or above: severity, title, date, up to two locations and usage. Table rows
   carry no quote and no link.
4. **Next deadlines:** up to six upcoming dates.
5. A closing note on how many unverified library entries were withheld.

Info risks are counted in the totals but not listed. The report is a summary: for every location, the quote and the link of
every risk, use [`--json`](#--json-the-match-result), SARIF or the MCP tool `get_impact`.

The first item of the sample report (the rest, items 2 and 3, the table, the deadlines and the closing note, is left out here):

<!-- capture: northwind-report -->
```markdown
# Upstream risks · northwind · as of 2026-12-11

13 open risks across 27 watched upstreams: **1 Critical, 4 High**, 0 Medium, 6 Low, 2 Info.

## Act this week (3)

### 1. Critical · claude-sonnet-4-5-20250929 retired 2026-11-30

- **Where:** `.env.example:4`, `src/agents/summarize.ts:4`, `src/config/models.ts:2`
- **By when:** 2026-11-30 (11 days ago)
- **Why Critical:** retired: calls to it fail
- **What to do:** Plan the upgrade to a supported release line. Possible replacement (not named in the vendor quote): `claude-sonnet-5-5`.
- **Checked:** Reviewed by a person.
- **Plan it in your IDE:** ask your agent to "plan the migration for rsk_0a06a3d8cd"

> "claude-sonnet-4-5-20250929 · Retired · September 30, 2026 · November 30, 2026" — <https://platform.claude.com/docs/en/about-claude/model-deprecations>, seen 2026-12-10
```

"Possible replacement (not named in the vendor quote)" means the vendor's quote does not name it. realMonsters offers it as an
idea, never as an instruction. When the vendor names the replacement, the line reads "Move to `<id>`" instead.

### `--json`: the match result

Schema id `realmonsters.matched/0.1`. Top level:

| Field | Meaning |
|---|---|
| `schema` | `realmonsters.matched/0.1` |
| `tenant` | The checked directory's name. |
| `generatedAt` | When the file was written (ISO time). |
| `asOf` | The date deadlines were measured from. |
| `inventoryRoot` | The directory's name only, never an absolute path. |
| `risks` | One entry per upstream change that applies (below). |
| `stats` | `changeItems`, `unverifiedSkipped`, `staleWithheld`, `upstreams`, and `bySeverity` (`critical`, `high`, `medium`, `low`, `info`). |

Each risk:

| Field | Meaning |
|---|---|
| `id` | `rsk_` plus 10 hex characters. The same for the same directory name and the same change, so you can track it across runs. |
| `changeItemId` | `chg_…`: the library entry behind it, the same in every repository. |
| `subject`, `subjects` | Canonical ids matched, such as `model:anthropic/claude-sonnet-4-5-20250929`, `runtime:postgres`, `api:api.anthropic.com`, `action:runner/ubuntu-22.04`. |
| `verification` | `verified`, `quote-checked`, `machine` or `stale`. See [verification states](library.md#verification-states). |
| `title`, `type` | What changed; `type` is `eol`, `deprecation`, `breaking`, `behavioral`, `security`, `preview` or `info`. |
| `severity`, `severityLabel` | `1` to `5`, and `info` to `critical`. |
| `whyThisSeverity` | The reason, in words. |
| `status` | Always `open` from `check`. |
| `usage` | `confirmed`, `declared` or `unknown`. See [How it works](how-it-works.md#usage). |
| `deadline`, `daysToDeadline` | The date and the days from `asOf` (negative when past). Absent when there is no date. |
| `matchedVersions` | Versions seen that this change applies to. |
| `recommendedTarget` | Present only when the vendor's quote names the replacement. |
| `possibleReplacement` | A replacement the vendor's quote does not name. Never presented as a target. |
| `dateBasis` | Present when the date is not a firm vendor date: `earliest-possible`, `earliest-region` or `inferred-from-snapshot`. |
| `onRetirement` | `fails`, `redirects` or `unknown`, when the library records it. |
| `locations` | `{ file, line, version? }` for each place it is declared. |
| `callSites` | `{ file, line, symbol? }` for each place it is imported or used. |
| `evidence` | `{ quote, url, seenAt }`: the vendor's words, the page and the date they were seen. |

One risk from the sample (complete):

<!-- capture: northwind-json-risk -->
```json
{
  "id": "rsk_ff7586146e",
  "changeItemId": "chg_4b441d3869",
  "subject": "runtime:postgres",
  "subjects": [
    "runtime:postgres"
  ],
  "verification": "verified",
  "title": "PostgreSQL 14 is past end of life",
  "type": "eol",
  "severity": 4,
  "severityLabel": "high",
  "whyThisSeverity": "past end of life: no more fixes, including security",
  "status": "open",
  "usage": "confirmed",
  "deadline": "2026-11-12",
  "daysToDeadline": -29,
  "matchedVersions": [
    "14",
    "14.12"
  ],
  "locations": [
    {
      "file": "docker/db.Dockerfile",
      "line": 1,
      "version": "14"
    },
    {
      "file": "terraform/main.tf",
      "line": 9,
      "version": "14.12"
    }
  ],
  "callSites": [],
  "evidence": {
    "url": "https://www.postgresql.org/support/versioning/",
    "quote": "14 | 14.25 | No | September 30, 2021 | November 12, 2026",
    "seenAt": "2026-12-10"
  }
}
```

### `--sarif`: SARIF 2.1.0

For GitHub code scanning or any SARIF viewer. The sample produces:

<!-- capture: northwind-sarif-count -->
```text
13 rules, 29 results
```

| SARIF | realMonsters |
|---|---|
| `tool.driver.name`, `version` | `realMonsters` and the package version. |
| `rules[]` | One rule per library change; `id` is the `chg_` id; `helpUri` is the vendor page. |
| `results[]` | **One result per file location.** GitHub shows only a result's first location, so each line gets its own result. 13 risks become 29 results in the sample. |
| `level` | `error` for High and Critical, `warning` for Medium, `note` for Low and Info. |
| `properties.security-severity` (on the rule) | Critical `9.0`, High `7.0`, Medium `5.0`, Low `3.0`, Info `1.0`. GitHub sorts and filters code scanning alerts by it. |
| `properties.precision` (on the rule) | `high` when usage is confirmed, otherwise `medium`. |
| `partialFingerprints["realmonsters/v1"]` | `<rsk id>:<path>`, so an alert stays the same alert across runs. |
| `relatedLocations` | Up to 20 call sites. |
| result `properties` | `severity`, `usage`, `deadline`, `verification`, `riskId`. |
| run `properties` | `asOf`, `datasetVersion`, `datasetDate`. |
| `automationDetails.id` | `realmonsters/upstream-risks/` |

One result from the sample:

<!-- capture: northwind-sarif-result -->
```json
{
  "ruleId": "chg_4b441d3869",
  "level": "error",
  "message": {
    "text": "PostgreSQL 14 is past end of life. past end of life: no more fixes, including security."
  },
  "locations": [
    {
      "physicalLocation": {
        "artifactLocation": {
          "uri": "docker/db.Dockerfile",
          "uriBaseId": "%SRCROOT%"
        },
        "region": {
          "startLine": 1
        }
      }
    }
  ],
  "partialFingerprints": {
    "realmonsters/v1": "rsk_ff7586146e:docker/db.Dockerfile"
  },
  "relatedLocations": [],
  "properties": {
    "severity": "high",
    "usage": "confirmed",
    "deadline": "2026-11-12",
    "verification": "verified",
    "riskId": "rsk_ff7586146e"
  }
}
```

Two things to know before you upload it:

- **Paths are relative to the directory you checked, not to the repository.** Check the repository root (`.`) when you upload to
  code scanning; with a subdirectory, alerts land on the wrong file or on none. (A fix that adds the subdirectory to each path
  is planned.)
- **Code scanning treats these as security alerts**, because of `security-severity`. See
  [GitHub Action → SARIF](github-action.md#sarif-upload-to-code-scanning) before you upload in an organization that blocks
  merges on code scanning alerts.

### What `check` reads

- **Walks** `[dir]` recursively, up to 200,000 files. It does not follow symbolic links and does not read `.gitignore`. It
  skips these directories anywhere in the tree: `node_modules`, `.git`, `.yarn`, `.pnpm-store`, `.gradle`, `.m2`,
  `bower_components`, `Pods`, `.serverless`, `.aws-sam`, `.vercel`, `.netlify`, `dist`, `build`, `out`, `.next`, `.nuxt`,
  `.turbo`, `.cache`, `coverage`, `.venv`, `venv`, `__pycache__`, `.terraform`, `.tox`, `.mypy_cache`, `.pytest_cache`,
  `vendor`, `target`, `.idea`, `.vscode`. Code in those folders is invisible to it.
- **Never opens** `.env` and `.env.*` files (except `.env.example`, `.env.sample` and `.env.template`), `.envrc`, `.npmrc`,
  `.pypirc`, `.netrc`, `.git-credentials`, `credentials`, `id_rsa`, `id_ed25519`, or any `*.pem`, `*.key`, `*.p12`, `*.pfx`,
  `*.jks` file.
- **Skips** images, archives, fonts, media, binaries, `*.csv`, `*.map`, `*.min.js` and similar; source files over 1 MB;
  lockfiles over 50 MB; lines over 4,000 characters; lines that look like they hold a credential; and its own output files
  (JSON whose `schema` starts with `realmonsters.`).

What it detects in the files it reads is listed in [How it works](how-it-works.md#what-the-scanner-detects).

## `realmonsters-scan`

<!-- capture: scan-help -->
```text
realMonsters dev
Usage: realmonsters check [dir] [options]     find the upstream changes that put this repository at risk
       realmonsters check --help              all check options (--fail-on, --sarif, --report, --json, --data, ...)
       realmonsters-scan <dir> [--out <file>] [--quiet]

Builds inventory.json for a repository: packages, runtimes, container images,
GitHub Actions, LLM model IDs and public vendor API hosts, each with file:line evidence.
Runs entirely offline. Never copies source lines; withholds anything that looks like a
secret and any hostname that is not a known public vendor. Read the output before you
send it anywhere.
```

| Option | Behavior |
|---|---|
| `<dir>` | Required. Without it, the help is printed and the exit code is `2`. |
| `--out <file>`, `-o <file>` | Write the inventory to a file. Without it, the JSON goes to stdout. |
| `--quiet`, `-q` | Do not print the summary line to stderr. |
| `--help`, `-h` | Print help and exit `0`. |

Exit codes: `0` success; `1` the scan failed (for example `realmonsters-scan: not a directory: nope`); `2` usage error or no
directory. Note that `check` uses `3` for a failed run, and `realmonsters-scan` uses `1`.

The summary line, on stderr:

```sh
realmonsters-scan fixtures/northwind --out inventory.json
```

<!-- capture: scan-summary -->
```text
@realmonsters/scan: 27 watched upstreams in northwind (2 api-host, 2 container-image, 3 github-action, 2 github-runner, 2 llm-model, 13 package, 3 runtime); 16 files scanned, 1 skipped, 4 redacted, 1 non-vendor hosts withheld → inventory.json
```

`1 skipped` is the real `.env` file, left unopened. `4 redacted` counts credential-shaped values withheld (the sample plants
keys on purpose). `1 non-vendor hosts withheld` is a hostname that is not a known public vendor: counted, never named.

### Inventory format (`realmonsters.inventory/0.1`)

> **Note**
> The inventory is an internal format. It may change in any 0.x release. Build on `check --json` or SARIF instead.

| Field | Meaning |
|---|---|
| `schema` | `realmonsters.inventory/0.1` |
| `generatedAt` | ISO time. |
| `root` | The directory's name only. |
| `scanner` | `{ name: "@realmonsters/scan", version }` |
| `upstreams[]` | One per thing depended on (below). |
| `stats` | `filesScanned`, `filesSkipped` (unreadable, binary, too large, symbolic links, secret files, its own output), `redactions` (credential-shaped values withheld), `tokensDropped` (values that failed the output allow-list), `hostsWithheld` (hosts that are not known public vendors), `byKind`. |

Each upstream: `id` (`<kind>:<ecosystem>/<name>`), `kind` (`package`, `runtime`, `container-image`, `github-action`,
`github-runner`, `llm-model`, `api-host`), `ecosystem`, `name`, `version` and `versionSource` (the best single version and where
it came from), `versions` (every distinct version seen; the matcher checks all of them), `versionConflict` (`true` when declared
majors disagree), `evidence[]` (`{ file, line, token, version? }`, where `token` is rebuilt from parsed parts, at most 120
characters, never a copied line) and `callSites[]` (`{ file, line, symbol? }`).

One upstream from the sample:

<!-- capture: inventory-node -->
```json
{
  "id": "runtime:other/node",
  "kind": "runtime",
  "ecosystem": "other",
  "name": "node",
  "evidence": [
    {
      "file": ".github/workflows/ci.yml",
      "line": 10,
      "token": "node 22",
      "version": "22"
    },
    {
      "file": ".nvmrc",
      "line": 1,
      "token": "node 22",
      "version": "22"
    },
    {
      "file": "Dockerfile",
      "line": 1,
      "token": "node:20-slim",
      "version": "20"
    },
    {
      "file": "Dockerfile",
      "line": 8,
      "token": "node:20-slim",
      "version": "20"
    },
    {
      "file": "package.json",
      "line": 6,
      "token": "node >=22",
      "version": ">=22"
    },
    {
      "file": "terraform/main.tf",
      "line": 3,
      "token": "nodejs20",
      "version": "20"
    }
  ],
  "callSites": [],
  "versions": [
    "20",
    "22",
    ">=22"
  ],
  "versionConflict": true,
  "version": "22",
  "versionSource": "manifest"
}
```

## Recipes

```sh
# Fail a build only for things that need action now
realmonsters check . --fail-on high

# Print everything, including Info
realmonsters check . --min-severity info

# What will this repository look like on January 31, 2027?
realmonsters check . --today 2027-01-31 --min-severity high

# All four files at once, terminal quiet
realmonsters check . -q --sarif rm.sarif --report rm.md --json rm.json --outputs rm.env

# Newer data than the bundled copy: point --data at a clone's library.
# This is unreleased data from the main branch; some entries may not be reviewed yet.
git clone --depth 1 https://github.com/realmonsters-hq/realmonsters.git /tmp/realmonsters
realmonsters check . --data /tmp/realmonsters/data/lifecycle
```

Treat `--data` like code: only point it at this repository's library or a copy you have read.

For a run where Node itself refuses network access and limits writes, see
[Trust and security](trust-and-security.md#3-run-it-so-node-enforces-no-network).

---
[Docs home](README.md) · [Getting started](getting-started.md) · [GitHub Action](github-action.md) · [MCP](mcp.md) · [Library](library.md) · [Troubleshooting](troubleshooting.md)
