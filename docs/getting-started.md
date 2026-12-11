# Getting started

Three ways in. Each takes about a minute and needs no account. They use the same scanner and the same library, so pick the
one that fits how you work.

**You need:** Node.js 22 or later for the terminal and agent paths. The GitHub Action brings its own Node.

> **Note**
> The npm packages and the Action are **available at launch**. Until then, use [From a clone](#from-a-clone), which runs the
> same code.

Every output below is real, captured as of December 11, 2026. Findings depend on the date, so your day counts will differ.

## Terminal

No repository handy? Make a one-line one:

```sh
mkdir try-realmonsters && cd try-realmonsters
echo 'export const MODEL = "whisper-1";' > app.ts
npx -p @realmonsters/scan@0.1.0 realmonsters check .
```

You will see:

<!-- capture: demo-check -->
```text
realMonsters check · try-realmonsters · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 1 upstreams (1 llm-model); 1 of 1 model ids are in the library.

  HIGH     whisper-1 retires 2027-02-26 · app.ts:1 · retires in 77 days

1 upstream risk: 0 Critical, 1 High, 0 Medium, 0 Low, 0 Info
```

How to read a finding: **severity** · **what changes upstream** · **where it lands in your code** (`file:line`) · **why it has
this severity**. Here, OpenAI retires `whisper-1` (its speech-to-text model) on February 26, 2027. That is the vendor's own date,
and the vendor's deprecation page names the id, the date and the replacement. It is High because model retirements within 90
days are High: migrations need time for evals and rollout. Add `--report realmonsters.md` and the report quotes the vendor and
says what to move to (`gpt-live-transcribe`). The demo uses `whisper-1` only because its date is a good example; your own
findings will name the models in your code.

For a fuller run (model ids in code, an Azure OpenAI deployment version in Terraform and a GitHub workflow), run the same command
on the sample repository that ships with the project, [`fixtures/northwind`](https://github.com/realmonsters-hq/realmonsters/tree/main/fixtures/northwind). Clone it with
`git clone --depth 1 https://github.com/realmonsters-hq/realmonsters` and run the command in `realmonsters/fixtures/northwind`.

Now run it on your own project, from its root:

```sh
npx -p @realmonsters/scan@0.1.0 realmonsters check .
```

To see the vendor's words and link for the most urgent findings, write the Markdown report (a summary: up to three locations
per item). For every location, use `--json` instead:

```sh
npx -p @realmonsters/scan@0.1.0 realmonsters check . --report realmonsters.md
npx -p @realmonsters/scan@0.1.0 realmonsters check . -q --json realmonsters.json
```

`npx` downloads the package from npm the first time. The check itself makes no network calls: the library ships inside the
package.

Next: [every CLI option](cli.md) · [why a finding has its severity](how-it-works.md#how-severity-is-decided)

## GitHub Actions

Add this file as `.github/workflows/realmonsters.yml`:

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
      - uses: realmonsters-hq/realmonsters@<v1.0.0 commit SHA>  # v1.0.0 (available at launch)
```

On launch day, replace `<v1.0.0 commit SHA>` with the full commit SHA from the release (see
[Pinning](github-action.md#pinning-to-a-commit-sha)). Every action in the file is pinned to a full SHA on purpose.

Open a run and look at its **Summary** tab: the report is there. By default the job never fails because of a finding
(`fail-on: none`).

Your first summary will probably list three or four Low findings about GitHub Actions itself (for example "node20 action
runtime" or "pull_request_target"). They apply to every repository that has a workflow, so realMonsters cannot tell whether
yours is affected and caps them at Low. See [the FAQ](faq.md#why-does-every-repository-show-the-same-github-actions-findings).

Next: [fail the build on High](github-action.md#fail-on-recipes) · [show findings in code scanning](github-action.md#sarif-upload-to-code-scanning)

## Coding agent

In Claude Code, from the root of the repository you want checked:

```sh
claude mcp add realmonsters -- npx -y @realmonsters/mcp@0.1.0 --repo "$PWD"
```

Pin the version. Without `@0.1.0`, `npx -y` runs whatever was published most recently, every time your agent starts the server.

Then ask your agent:

> What upstream risks does realmonsters see in this repo?

Your agent calls the `list_risks` tool. If you registered it in the `try-realmonsters` folder from above, the tool returns (complete, untrimmed):

<!-- capture: demo-mcp-list -->
```json
{
  "as_of": "2026-12-11",
  "repository": "try-realmonsters",
  "total_open": 1,
  "shown": 1,
  "min_severity": "medium",
  "by_severity": {
    "critical": 0,
    "high": 1,
    "medium": 0,
    "low": 0,
    "info": 0
  },
  "risks": [
    {
      "risk_id": "rsk_5e6e627e9b",
      "title": "whisper-1 retires 2027-02-26",
      "severity": 4,
      "severity_label": "high",
      "type": "eol",
      "usage": "confirmed",
      "deadline": "2027-02-26",
      "days_to_deadline": 77,
      "subject": "model:openai/whisper-1",
      "locations": 1
    }
  ],
  "note": "Severity is computed for this repository. 'unknown' usage means it could not be confirmed from code, not that it does not apply.",
  "dataset": {
    "version": "2026-12-11.3463517b"
  }
}
```

Then ask: *"Plan the migration for rsk_b1af77f552."* (use an id from your own answer). The agent opens each location, writes
a plan and asks before editing any file.

The server reads your repository and makes no network calls. Its answers go into your agent's context, and your agent sends
its context to the model provider it uses, as it does with any file it reads. Answers hold paths, line numbers, symbol names,
model ids and vendor quotes, never lines of your code. See [MCP server](mcp.md) for Cursor, VS Code, other clients and the
hardened setup.

## From a clone

This works from any clone, before you install anything, and runs unreleased code or data:

```sh
git clone https://github.com/realmonsters-hq/realmonsters.git
cd realmonsters
npm ci --ignore-scripts
npx tsx packages/scan/src/cli.ts check fixtures/northwind        # the sample repository used across these docs
npx tsx packages/scan/src/cli.ts check /path/to/your/repo         # your repository
```

`npx tsx packages/scan/src/cli.ts` stands in for `realmonsters` everywhere in these docs. From source, `--help` prints `dev`
where a released build prints its version.

The MCP server from a clone, in Claude Code (use absolute paths; the client starts the server from your repository, where
`tsx` is not installed):

```sh
claude mcp add realmonsters -- /path/to/realmonsters/node_modules/.bin/tsx \
  /path/to/realmonsters/packages/mcp/src/server.ts --repo "$PWD"
```

## What just happened

1. realMonsters read your repository's files on your machine. It never opens `.env` (it does read `.env.example`, `.env.sample` and `.env.template`), `.npmrc`, `id_rsa`, `id_ed25519`, `*.pem`, `*.key` or other
   secret files ([full list](cli.md#what-check-reads)), and it skips `node_modules`, `dist` and similar folders.
2. It matched what it found (model ids, runtimes, container images, GitHub Actions, vendor API hosts) against the lifecycle
   library bundled in the package.
3. It printed the risks. The check itself made no network calls. (`npx` downloaded the package before it ran.)

Next: [How it works](how-it-works.md) · [Trust and security](trust-and-security.md) · [Troubleshooting](troubleshooting.md)

---
[Docs home](README.md) · [CLI](cli.md) · [GitHub Action](github-action.md) · [MCP](mcp.md) · [Library](library.md) · [FAQ](faq.md)
