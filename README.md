# realMonsters

**Skip the jumpscare.** realMonsters finds the upstream changes that will break your product (a retiring AI model, an
end-of-life runtime, a deprecated platform) and tells you where they land in your code, weeks before your customers would
find out.

- **Runs on your stack.** A CLI, a GitHub Action and a local MCP server for your coding agent. It makes no network calls at
  run time (the library ships inside the package), and nothing needs an account.
- **Every finding cites the vendor.** With `--report` (and in SARIF, the Action's job summary and the MCP tools): the vendor's
  own words, a link and the date it was checked.
- **An open library behind it.** More than 1,000 lifecycle entries across nine AI model platforms and eleven runtimes, under CC BY 4.0.
  A daily job re-checks every cited vendor page.

> Status: early. The npm packages are 0.x, so their interfaces may change before 1.0. The Action ships with them as
> `v1.0.N` (see [Releases](docs/library.md#releases)).

## Quick start

**In a terminal**

```sh
npx -p @realmonsters/scan realmonsters check .
```

```
realMonsters check · my-app · as of 2026-12-10
Data: 2026-12-10 (0 days old) · 1046 entries · 2026-12-10.5d88bae9
Checked 5 upstreams (4 llm-model, 1 runtime); 4 of 4 model ids are in the library.

  CRITICAL o3 retires 2026-12-11 · src/agents/plan.ts:1 · retires in 1 day
  HIGH     gpt-4o (alias of gpt-4o-2024-08-06) snapshot retires 2027-01-14 · src/chat.ts:1 · the snapshot this alias points to retires in 35 days (inferred; the vendor gives no date for the alias)
  HIGH     Node.js 20 is past end of life · package.json:1 · past end of life: no more fixes, including security
  MEDIUM   gpt-4o 2024-08-06 retires 2027-04-14 · infra/main.tf:4 · retires in 125 days
  LOW      anthropic.claude-sonnet-4-5-20250929-v1:0 retires from 2027-04-08 (earliest Region) · src/summarize.ts:1 · ...

5 upstream risks: 1 Critical, 2 High, 1 Medium, 1 Low, 0 Info
```

**In GitHub Actions**

```yaml
- uses: actions/checkout@v4
- uses: realmonsters-hq/realmonsters@v1   # pin a full commit SHA in production
  with:
    fail-on: none        # report only; set high or critical to fail the job
    sarif: false         # true writes SARIF for GitHub code scanning
```

The report lands in the job summary. Outputs: `risk-count`, `max-severity`, `critical`, `high`, `dataset-version`,
`sarif-file`.

**In your coding agent (MCP)**

```sh
claude mcp add realmonsters -- npx -y @realmonsters/mcp --repo .
```

Then ask: *"What upstream risks does realmonsters see in this repo?"* or *"Plan the migration for rsk_…"*. The server is
read-only and offline; see [packages/mcp](packages/mcp/README.md) for the hardened `node --permission` setup.

## What it covers

| Area | Coverage |
|---|---|
| AI models | OpenAI (226 entries), Anthropic (38), Google Gemini API (94), Mistral (102), Cohere (49), xAI (64) |
| Cloud AI platforms | AWS Bedrock (162), Azure OpenAI (133, matched per deployed version from Terraform, Bicep, ARM or CLI), Vertex AI (86) |
| Runtimes | Node.js, Python, PostgreSQL, MySQL, MariaDB, Redis, nginx, Ubuntu, Debian, Alpine, OpenSSL |
| Platforms | GitHub Actions runners and runtimes, Vercel, Let's Encrypt, selected vendor API versions |

Package versions are out of scope for now: Dependabot and Renovate do that well. Every run prints the model ids it found that
the library does not know yet; please [report them](CONTRIBUTING.md).

## How to trust a finding

Each finding says how its evidence was checked:

- **Reviewed by a person:** a maintainer read the vendor page.
- **Quote checked (date):** a script found the vendor's quote on their live page, and the quote itself contains the id and the
  date. Not yet reviewed by a person.
- **Machine-extracted:** not every check passed; shown at Low.

Dates the vendor has not committed to are labeled as such: "no earlier than" shutdown dates, the earliest of several Regions,
and an alias's date inferred from the snapshot it points to. A minimum support promise on a model that is still supported
("not sooner than") is not treated as a retirement ([support floors](docs/library.md#support-floors)). When a vendor reroutes retired models instead of failing, the finding says
"rerouted", and it never says "calls fail" unless the vendor does.

## Why not endoflife.date, Dependabot or Renovate?

Use them. endoflife.date is an excellent open dataset for runtime end-of-life dates, and Dependabot and Renovate keep packages
current. realMonsters covers what they do not: AI model retirements across vendors and cloud platforms, mapped to the exact file
and line where your code uses them, with the vendor's own words attached.

## Repository

| Path | What |
|---|---|
| `packages/scan` | Scanner and `realmonsters check` (CLI, SARIF, reports) |
| `packages/mcp` | Local MCP server |
| `packages/match`, `packages/report`, `packages/core` | Matching, reports, shared types and output safety |
| `data/lifecycle` | The lifecycle library ([schema](schemas/lifecycle-0.2.schema.json)) |
| `action.yml` | The GitHub Action |

## License

Code: [Apache-2.0](LICENSE). Data in `data/lifecycle`: [CC BY 4.0](DATA-LICENSE.md); vendor quotes remain the vendors'.
"realMonsters" and Pip are trademarks; see [TRADEMARKS.md](TRADEMARKS.md). Security reports: [SECURITY.md](SECURITY.md).
