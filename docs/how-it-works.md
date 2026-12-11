# How it works

Three steps, all on your machine or runner, with no network calls at run time:

1. **Scan.** Read the repository and list what it depends on (AI models, runtimes, container images, GitHub Actions, vendor
   API hosts, packages), each with file and line. Never copy a source line; withhold anything that looks like a credential.
2. **Match.** Compare that inventory with the lifecycle library and decide, for this repository, which changes apply and how
   severe each one is.
3. **Report.** Print to the terminal, or write Markdown, JSON, SARIF or `key=value` outputs. The MCP server serves the same
   results to your coding agent.

- [What the scanner detects](#what-the-scanner-detects) · [How a change is matched](#how-a-change-is-matched) ·
  [Usage](#usage) · [How severity is decided](#how-severity-is-decided) ·
  [Azure OpenAI, Amazon Bedrock and Vertex AI](#azure-openai-amazon-bedrock-and-vertex-ai) · [No network](#no-network)

## What the scanner detects

| Kind | Where it looks |
|---|---|
| AI model ids | Quoted strings, and values after `=` or `:`, in `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts`, `.cts`, `.py`, `.json`, `.yaml`, `.yml`, `.toml`, `.tf`, `.bicep`, and in `.env.example`, `.env.sample` and `.env.template`. It knows OpenAI, Anthropic, Google, Mistral, Cohere, xAI and Meta id formats. `o1`, `o3` and `o4` count only inside quotes. |
| Amazon Bedrock ids | `provider.model…` ids such as `anthropic.claude-sonnet-4-5-20250929-v1:0`, including inside ARNs. Cross-Region prefixes (`us.`, `eu.`, `apac.`, `au.`, `jp.`, `ca.`, `in.`, `us-gov.`, `global.`) are stripped. |
| Vertex AI partner models | `claude-…@YYYYMMDD` ids. |
| Azure OpenAI deployments | `model { format = "OpenAI", name, version }` blocks in Terraform, the same in Bicep and ARM JSON, and `--model-format OpenAI --model-name … --model-version …` in shell scripts. |
| Runtimes | `.nvmrc`, `.node-version`, `.python-version`, `.tool-versions`, `engines.node` in `package.json`, `requires-python` and Poetry's `python`, `node-version` and `python-version` in workflows, Dockerfile `FROM` base images (node, python, postgres, mysql, mariadb, redis, nginx, ubuntu, debian, alpine), and Terraform `runtime = "nodejs20.x"`, `engine` and `engine_version`. |
| Container images | Dockerfile `FROM` and Terraform `image =`. Images from private registries are reported as `private-registry/<name>`. |
| GitHub Actions | `uses:` lines and `runs-on:` labels in `.github/workflows/*.yml`. Custom runner labels are reported as `self-hosted`, never by name. |
| Vendor API hosts | `https://` URLs in source files, named only when the host is on a fixed list of public vendors (for example `api.anthropic.com`, `api.notion.com`). Other hosts are counted, never named. |
| Packages | `package.json`, `requirements*.txt`, `pyproject.toml` and lockfiles, plus JavaScript, TypeScript and Python imports. They are listed in the inventory but never matched: packages are out of scope. |

What the scanner skips, and which files it never opens, is listed in [CLI → What `check` reads](cli.md#what-check-reads).

## How a change is matched

- **Exact id or prefix.** A library entry matches an id exactly, or by prefix when its `upstream` ends in `*`. For model ids,
  the most specific entry wins: an entry for `gpt-4o-mini` beats one for the `gpt-4o*` family.
- **By release line.** Runtime entries apply to the versions on that line (`3.10.4` is on `3.10`). Entries about "breaking
  changes in the next major" apply to older lines.
- **Every version seen counts.** If your `.nvmrc` says 22 and your Dockerfile says `node:20-slim`, both are checked.
- **Only served entries.** `verified`, `quote-checked`, `machine`, and `stale` for up to 14 days. Never `candidate` or
  `retracted`. See [verification states](library.md#verification-states).
- **One risk per change.** If one library change matches several ids in your code, you get one risk listing all of them.

## Usage

Before severity, each risk gets a usage:

| Usage | When |
|---|---|
| `confirmed` | Found in production code or config, at a version this change applies to. |
| `declared` | Found only in tests, fixtures, docs, examples, samples, evals, benchmarks or mocks (by folder or file name); or only as a version range such as `>=22`; or an Azure deployment whose version is not written down. |
| `unknown` | The change covers a whole platform (for example every GitHub Actions workflow), or only the vendor's API host was seen, not which endpoint or API version you use. |

`unknown` means "could not be confirmed from your code", not "does not apply".

## How severity is decided

Severity is computed for your repository and for today's date (or `--today`), so the same library entry can be Critical in one
repository and Low in another, and can rise over time.

| Level | Typical reason |
|---|---|
| **Critical** | A retirement (shutdown) that has passed or is within 14 days; a security change that has passed or is within 30 days. |
| **High** | A retirement within 90 days; a runtime already past end of life; another dated deadline within 90 days; a security change further out; a date that is not firm (no earlier than, earliest Region, inferred from a snapshot) or a reroute, within 90 days or past. |
| **Medium** | An AI model retirement within 180 days (model migrations take time); a breaking change on the version you use. |
| **Low** | A deprecation with no shutdown date; an end of life or deprecation further out; a behavior change on your version; breaking changes waiting in the next major. |
| **Info** | Previews, and anything else worth knowing. |

Then these adjustments apply, in order:

1. **`declared` usage:** one level lower (never below Info). The reason says why: "only found in tests, fixtures, docs or
   examples", "declared as a version range" or "deployed version unknown".
2. **`unknown` usage:** capped at Low, with "usage unconfirmed".
3. **Only in tests, fixtures, docs or examples:** also capped at Medium.
4. **`machine` entries:** capped at Low, with "not every evidence check passed and no person has reviewed it".
5. **`stale` entries:** the reason adds "source unreachable or changed since `<date>`".

Two rules hold throughout: a deprecation date is never treated as a shutdown (calls keep working after it), and dates that are
not firm, and reroutes, never produce Critical. The reason for every finding is printed with it.

<details>
<summary>The exact rules, in the order they are checked</summary>

This mirrors `severityOf` in `packages/match/src/match.ts` as of December 11, 2026. It is a description, not a stable
contract: it may change in any 0.x release. "Days" are days from today (or `--today`) to the entry's date. The first rule
that applies sets the level; the adjustments above come after.

| # | Rule | Level |
|---|---|---|
| 1 | A retirement whose date is not a firm vendor date (no earlier than, earliest Region, inferred from a snapshot), or whose calls are rerouted (not a preview) | High if past or within 90 days; Medium within 180; otherwise Low |
| 2 | A preview release | Info |
| 3 | Deprecated (the deprecation date has passed), no shutdown date, not a security change | Low |
| 4 | A security change | Critical if past or within 30 days; otherwise High |
| 5 | A retirement past or within 14 days | Critical |
| 6 | A retirement within 90 days | High |
| 7 | An AI model retirement within 180 days | Medium |
| 8 | Any other deadline that has passed (past end of life) | High |
| 9 | Any other deadline within 90 days | High |
| 10 | End of life, no date | High |
| 11 | Breaking changes in the next major, for older lines | Low |
| 12 | A breaking change on your version | Medium |
| 13 | A behavior change on your version | Low |
| 14 | Anything else (a deprecation or end of life further out) | Low |

</details>

## Azure OpenAI, Amazon Bedrock and Vertex AI

The same model retires on different dates on different platforms, so each platform is matched against its own schedule. A
sample repository with one id per platform:

<!-- capture: clouds-files -->
```text
// src/clients.ts
export const BEDROCK = "us.anthropic.claude-sonnet-4-5-20250929-v1:0";
export const VERTEX = "claude-sonnet-4-5@20250929";
export const GEMINI = "gemini-4-argon";
export const MISTRAL = "codestral-2508";

// infra/openai.tf
resource "azurerm_cognitive_deployment" "chat" {
  name                 = "chat"
  cognitive_account_id = azurerm_cognitive_account.ai.id
  model {
    format  = "OpenAI"
    name    = "gpt-4o"
    version = "2024-08-06"
  }
}
```

<!-- capture: clouds-check -->
```text
realMonsters check · multicloud · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 5 upstreams (5 llm-model); 5 of 5 model ids are in the library.

  CRITICAL claude-sonnet-4-5 retired 2026-12-08 · src/clients.ts:2 · retired on 2026-12-08; the vendor does not say whether calls fail or are rerouted
  HIGH     gemini-4-argon retires no earlier than 2026-12-15 · src/clients.ts:3 · will be rerouted to gemini-4-carbon in 4 days; calls keep working, output and cost change
  HIGH     codestral-2508 retires 2026-12-31 · src/clients.ts:4 · retires in 20 days
  MEDIUM   anthropic.claude-sonnet-4-5-20250929-v1:0 retires from 2027-04-08 (earliest Region) · src/clients.ts:1 · retires from 2027-04-08 in the earliest Region (in 118 days)
  MEDIUM   gpt-4o 2024-08-06 retires 2027-04-14 · infra/openai.tf:6 · retires in 124 days

5 upstream risks: 1 Critical, 2 High, 2 Medium, 0 Low, 0 Info
```

- **Azure OpenAI** retires per deployed *model version*. realMonsters reads the version from your infrastructure code and
  matches only that version: above, `gpt-4o` version `2024-08-06` in `infra/openai.tf` gets Azure's date (2027-04-14), not
  OpenAI's. Lines claimed by an Azure deployment are not also reported against OpenAI's API. If the version is a variable,
  realMonsters warns once, on the earliest version not yet retired, one level lower, with "Azure version not found; check the
  deployment".
- **Amazon Bedrock** ids (`anthropic.claude-…-v1:0`, with or without a cross-Region prefix) get Bedrock's dates. Bedrock often
  lists different dates per Region; the entry uses the earliest and says "(earliest Region)". Check your Region's date on the
  linked page.
- **Vertex AI** partner models use the `@YYYYMMDD` form (`claude-sonnet-4-5@20250929`) and get Vertex AI's dates: above, it is
  Critical because Vertex AI retired it on December 8, 2026, while the Bedrock line for the same model still runs.
- **Gemini API reroutes.** `gemini-4-argon` is High, not Critical, because Google says calls will be rerouted to
  `gemini-4-carbon`: they keep working, but output and cost change.

Limits: a Gemini id such as `gemini-2.5-pro` looks the same on the Gemini API and on Vertex AI, so realMonsters matches it
against the Gemini API's dates. Code that calls Azure OpenAI by deployment name, with the model chosen only in the portal, is
invisible to the scanner.

## No network

The scanner, `check` and the MCP server import no network or process modules, and the library is bundled, so nothing is
fetched at run time. Installing is a different matter: `npx` and `npm install` download the package. The Action runs the check
under Node 26's permission model, which refuses network access. See [Trust and security](trust-and-security.md) to verify both
claims yourself.

---
[Docs home](README.md) · [CLI](cli.md) · [Library](library.md) · [Trust and security](trust-and-security.md) · [FAQ](faq.md)
