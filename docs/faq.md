# FAQ

- [Why not endoflife.date?](#why-not-endoflifedate) · [Why not Dependabot or Renovate?](#why-not-dependabot-or-renovate)
- [Does it send my code anywhere?](#does-it-send-my-code-anywhere) · [Is there a paid version or a hosted service?](#is-there-a-paid-version-or-a-hosted-service)
- [Why does every repository show the same GitHub Actions findings?](#why-does-every-repository-show-the-same-github-actions-findings)
- [Why does realMonsters flag itself?](#why-does-realmonsters-flag-itself)
- [Why did my build turn red without a code change?](#why-did-my-build-turn-red-without-a-code-change)
- [Other questions about findings](#why-is-something-high-when-the-vendors-date-is-weeks-away) · [What is not covered](#what-is-not-covered) ·
  [Limitations](#limitations) · [Which Node version?](#which-node-version)

## Why not endoflife.date?

Use it. [endoflife.date](https://endoflife.date) is an excellent open dataset for runtime and product end-of-life dates, and our
runtime coverage overlaps with it. realMonsters focuses on what it does not: AI model retirements across vendors and cloud
platforms (OpenAI, Anthropic, Google, Mistral, Cohere, xAI, Amazon Bedrock, Azure OpenAI and Vertex AI) and some platforms,
mapped to the file and line where your code uses them, with the vendor's own words attached. The runtime entries exist so that
one check covers your whole stack.

## Why not Dependabot or Renovate?

Use them too. They keep your packages current, and realMonsters does not track package versions at all: it lists packages only
to trace imports. A package update does not tell you that the model id in your config retires in three weeks, that your Azure
deployment's model version has its own date, or that your Dockerfile's base image is past end of life. realMonsters does.

## Does it send my code anywhere?

No. The check makes no network calls at run time, and you can make Node enforce that: see
[Trust and security](trust-and-security.md#3-run-it-so-node-enforces-no-network). Installing does use the network (`npx`, `npm`,
and `setup-node` inside the Action).

One path to know about: with the MCP server, results go into your coding agent's context, and your agent sends its context to
its model provider. Those results hold paths, line numbers, symbol names, model ids and vendor quotes, never lines of your
code. See [MCP → What reaches your model provider](mcp.md#what-reaches-your-model-provider).

## Is there a paid version or a hosted service?

No. realMonsters is fully open source: code under Apache-2.0, data under CC BY 4.0. There is no account, no pricing, no hosted
service and no telemetry.

## Why does every repository show the same GitHub Actions findings?

A few library entries cover all of GitHub Actions, for example "actions that still run on the node20 runtime", "ARM32 job
execution" or "`pull_request_target` on public repositories". Any repository with a workflow file matches them. realMonsters
cannot yet tell which of your workflows or actions are affected, so it marks them "usage unconfirmed" and caps them at Low. A
repository that contains nothing but the recommended workflow gets three of them ([see the output](github-action.md#what-your-first-run-shows)),
and a `runs-on: ubuntu-latest` label adds a fourth about the next Ubuntu image.

What to do: read each one once, open the linked GitHub changelog, and check the actions you use (for example, whether any still
runs on node20). They never fail a build unless you set `fail-on: low` or lower. (Grouping these platform-wide items into one
line, or showing them as Info, is planned.)

## Why does realMonsters flag itself?

If you run it on a clone of this repository, it finds the model ids in its own tests and fixtures, which exist on purpose to
test the scanner, including made-up ids such as `grok-9-imaginary`:

```sh
realmonsters check . --min-severity high
```

<!-- capture: self-scan -->
```text
realMonsters check · product · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 84 upstreams (5 api-host, 2 container-image, 2 github-action, 1 github-runner, 51 llm-model, 21 package, 2 runtime); 44 of 51 model ids are in the library.
Not in the library yet: claude-test-1, claude-test-1-20260101, claude-test-2, gemini-1.5-pro, gpt-4.1-should-not-be-detected, grok-9-imaginary, grok-99-test.

  HIGH     gpt-4o (alias of gpt-4o-2024-08-06) snapshot retires 2027-01-14 · docs/tools/capture.mjs:143 · the snapshot this alias points to retires in 34 days (inferred; the vendor gives no date for the alias)
  HIGH     claude-opus-4-5-20251101 retires 2027-01-22 · packages/match/src/changes-core.ts:52 · retires in 42 days

43 upstream risks: 0 Critical, 2 High, 29 Medium, 8 Low, 4 Info
```

References found only in tests and fixtures are already one level lower and capped at Medium, which is why most of these are
Medium. The two High lines are outside the tests: a sample Terraform deployment of `gpt-4o` that the docs generator
(`docs/tools/capture.mjs`) writes for [How it works](how-it-works.md), and a code comment in the matcher that names Claude
Opus 4.5 as an example. The `Not in the library yet:` line lists ids found in the tests: mostly made-up ids the library will never have, including
`gpt-4.1-should-not-be-detected`, which a test writes into an `inventory.json` to check that the scanner skips its own
output file; the self-scan reads it from that test's source. `gemini-1.5-pro` is
a real Google alias the library does not have yet (it has the Vertex AI `-001` and `-002` snapshots). This is expected for this repository.
(Captured on the pre-release tree; the public repository's numbers may differ. An ignore file for such fixtures is planned.)

## Why did my build turn red without a code change?

Severity depends on the date. A deadline within 90 days makes a risk High, and a retirement within 14 days makes it Critical. A
scheduled run is where that shows up first, which is the point: you hear about it before your customers do. Use `--today` to
look ahead, and see [`fail-on` recipes](github-action.md#fail-on-recipes) to fail only on the scheduled run.

## Why is something High when the vendor's date is weeks away?

Retirements within 90 days are High: model migrations need time for evals and rollout. For example, `whisper-1` (the
[Getting started](getting-started.md#terminal) demo) was High on December 11, 2026 because OpenAI retires it on February 26,
2027, 77 days later. It turns Critical 14 days before that date. The reason is always on the line.
The full rules are in [How it works](how-it-works.md#how-severity-is-decided).

## Why does a finding say "the vendor does not say whether calls fail"?

Because the vendor does not say. realMonsters says "calls fail" only when the vendor does, and "rerouted" only when the vendor
says calls are rerouted.

## Why is a finding in my tests shown at all?

Tests often pin the same model as production. When a model appears only in tests, fixtures, docs or examples, the finding is
one level lower, capped at Medium, and the reason says so.

## Why does the terminal point at `.env.example`?

The terminal shows one location per risk, and paths sort alphabetically, so a dotfile comes first. Example env files usually
name the production model, so they are scanned on purpose. `--json` and SARIF list every location, and the MCP tool
`get_impact` lists up to 100. The `--report` summary shows up to three per item. (Preferring a location outside example files in the terminal is planned.)

## Why does my agent list fewer risks than the CLI?

The MCP tool `list_risks` defaults to `min_severity: medium`; the CLI prints Low and above. Ask your agent for
`min_severity: low`. The `by_severity` field in the tool's result always has the full counts.

## How current are the dates?

Every run prints the library's date. A daily job re-reads every cited vendor page it can fetch and flags entries whose quote has
disappeared; a person then reviews them. Each release bundles the library as of that release. Update the package or the Action
to get new dates, or pass `--data` with a clone. See [Freshness](library.md#freshness).

## Can I trust a finding?

Check it. Every finding links to the vendor's page, quotes it, gives the date the quote was seen, and says whether a person
reviewed it. Machine-extracted findings are capped at Low. See [verification states](library.md#verification-states).

## Can I share the output?

It contains no lines of your code, and credential-shaped strings are withheld (pattern-based; a miss is a security bug, please
[report it](../SECURITY.md)). It does list your file paths, dependencies, models and symbol names, which can be sensitive for a
private repository. Read it before you paste it into a public issue.

## What is not covered

- **Packages and their vulnerabilities.** Out of scope; use Dependabot, Renovate and your vulnerability scanner.
- **OpenSSL and Vercel, as findings.** Both are in the library, but the scan cannot reach them today: nothing in a repository
  says which OpenSSL your system runs, and the Vercel entries do not match the host the scanner reports. The OpenSSL entries
  answer `check_upgrade`. See [Coverage](library.md#coverage-what-the-scan-can-reach).
- **Runtimes outside the list**, such as Go, Ruby or Java, and operating systems other than Ubuntu, Debian and Alpine.
- **Model ids built at run time.** An id read from an environment variable, a database or a remote config is invisible, unless
  it also appears literally somewhere (an `.env.example` counts).
- **Gemini on Vertex AI.** The same id is matched against the Gemini API's dates.
- **Azure OpenAI by deployment name only.** Found only when your infrastructure code declares the model.
- **Languages.** Model ids are found in JavaScript, TypeScript, Python, JSON, YAML, TOML, Terraform and Bicep files and in
  example env files, not in, for example, `.go`, `.rb` or `.java` files. Imports are traced for JavaScript, TypeScript and Python.
- **Code in skipped folders**, such as `dist`, `build`, `out`, `vendor` and `target`. See
  [what `check` reads](cli.md#what-check-reads).
- **Self-hosted models and model weights** you run yourself.
- **Every vendor change.** Only what the library contains. The `Not in the library yet:` line shows the model ids it does not
  know.

## Limitations

- The terminal shows one location per risk, and the `--report` summary up to three (two in its table). `--json` and SARIF list
  all of them; `get_impact` lists up to 100.
- Data is as fresh as your installed version. `check` prints the date and warns after 30 days; the MCP server does not warn yet.
- `.gitignore` is not read; common build folders are skipped by name.
- The GitHub Action supports Linux runners.
- realMonsters is pre-release (0.x). Flags and output formats may change before 1.0.

## Which Node version?

Node 22 or later to run the CLI and the MCP server. Node 26 or later for the hardened `node --permission` setups that refuse
network access. The Action brings its own Node 26.

## Who maintains it?

One maintainer today, who reviews every data change, and anyone who checks entries against vendor pages. Contributors
earn a tier (Spotter, Checker, Keeper) and a badge, and two confirmations can mark an entry "Confirmed by the community": see
[Community checks](contributing-data.md#community-checks), [Contributing data](contributing-data.md) and
[CONTRIBUTING.md](../CONTRIBUTING.md).

## How do I cite the data?

> Lifecycle data from the realMonsters library (https://realmonsters.dev), CC BY 4.0.

## What is Pip?

The round lavender monster in the realMonsters logo. It does not appear in your terminal.

---
[Docs home](README.md) · [Getting started](getting-started.md) · [Library](library.md) · [Troubleshooting](troubleshooting.md)
