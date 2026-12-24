# The lifecycle library

The library is the open dataset behind every finding: which AI models, runtimes and platforms retire, reach end of life or
change, and when. Each entry carries the vendor's own words, a link to the vendor's page and the date the quote was seen. It
lives in `data/lifecycle/` as three JSON files, is licensed CC BY 4.0, and you can use it without the rest of realMonsters.

- [What is in it](#what-is-in-it) · [Coverage](#coverage-what-the-scan-can-reach) · [Verification states](#verification-states)
  · [Dates, reroutes and replacements](#how-dates-reroutes-and-replacements-are-labeled) · [Schema 0.2](#schema-02) ·
  [Freshness](#freshness) · [Use the JSON directly](#use-the-json-directly) · [License](#license)

## What is in it

1,046 entries as of December 11, 2026. To count them yourself, save this as `count.mjs` in the root of a clone and run
`node count.mjs`:

<!-- capture: lib-counts-js -->
```js
import { readdirSync, readFileSync } from "node:fs";
const dir = "data/lifecycle";
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const { updatedAt, entries } = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
  const states = {};
  for (const e of entries) states[e.verification.state] = (states[e.verification.state] ?? 0) + 1;
  console.log(f, updatedAt, entries.length, JSON.stringify(states));
}
```

<!-- capture: lib-counts -->
```text
llm-models.json 2026-12-11 950 {"verified":220,"quote-checked":711,"candidate":5,"machine":14}
platforms.json 2026-12-11 22 {"machine":15,"verified":5,"quote-checked":2}
runtimes.json 2026-12-11 74 {"quote-checked":59,"verified":11,"machine":4}
```

AI models by platform (December 11, 2026):

| Platform | Entries |
|---|---|
| OpenAI | 226 |
| AWS Bedrock | 162 |
| Azure OpenAI (per deployed model version) | 131 |
| Mistral | 102 |
| Google Gemini API | 93 |
| Vertex AI | 86 |
| xAI | 64 |
| Cohere | 48 |
| Anthropic | 38 |

Runtimes: Node.js, Python, PostgreSQL, MySQL, MariaDB, Redis, nginx, Ubuntu, Debian, Alpine and OpenSSL. Platforms: GitHub
Actions and GitHub-hosted runners, Let's Encrypt, Vercel, and some API versions and endpoints (Anthropic, GitHub, Notion).

Packages are out of scope; Dependabot and Renovate handle them.

## Coverage: what the scan can reach

Being in the library and being found in your code are different things. This is what `realmonsters check` and the MCP server
can match today:

| Area | In the library | Found by the scan |
|---|---|---|
| AI models (all nine platforms above) | Yes | Yes, from model ids in your code and config. A Gemini id looks the same on the Gemini API and on Vertex AI, so it is matched against the Gemini API's dates. |
| Node.js, Python, PostgreSQL, MySQL, MariaDB, Redis, nginx, Ubuntu, Debian, Alpine | Yes | Yes, from version files, workflow settings, Dockerfiles and Terraform. See [How it works](how-it-works.md#what-the-scanner-detects). |
| OpenSSL | Yes | **No.** Nothing in a repository says which OpenSSL your system runs. The entries answer [`check_upgrade`](mcp.md#check_upgrade). |
| GitHub Actions and GitHub-hosted runners | Yes | Yes, from `uses:` and `runs-on:`. Entries that cover every workflow are capped at Low ([why](faq.md#why-does-every-repository-show-the-same-github-actions-findings)). |
| Let's Encrypt | Yes | Yes, when your code calls the ACME API host. |
| Anthropic, GitHub and Notion API versions | Yes | Partly. The scan sees the API host but not which version you send, so these are capped at Low with "usage unconfirmed". |
| Vercel | Yes | **No, not yet.** The entries name `vercel.com`, and the scan reports only `api.vercel.com`, so they never match. (A fix is planned.) |

## Verification states

Every entry records how it was checked. realMonsters never says "reviewed" unless a person reviewed the entry.

| `verification.state` | Entries | Meaning | How it is used |
|---|---|---|---|
| `verified` | 236 | The maintainer reviewed the entry against the vendor page. These are the near-term ones. | Full severity. Shown as "Reviewed by a person." |
| `community` | 0 | Quote checked, then confirmed against the vendor page by two contributors, at least one of them a Checker (see [community checks](contributing-data.md#community-checks)). Not reviewed by the maintainer. | Full severity. Shown as "Quote checked `<date>`, then confirmed against the vendor page by contributors (@a, @b). Not yet reviewed by the maintainer." |
| `quote-checked` | 772 | A script found the vendor's quote on the vendor's live page, and the quote itself contains the id and the date. Not reviewed by a person. | Full severity. Shown as "Quote checked `<date>`. Not yet reviewed by a person." |
| `machine` | 33 | Extracted, but not every check passed. | Capped at Low, and the reason says so. Never decides `avoid` in `check_upgrade`. |
| `stale` | 0 | The quote is no longer on the vendor page. | Served for 14 days after it went stale, then withheld until a person re-checks it, unless its deadline has already passed. (Entries that were `machine` currently lose their Low cap when they go stale; a fix is planned before 0.1.0.) |
| `candidate` | 5 | Not yet checked. | Never served. |
| `retracted` | 0 | Withdrawn: the vendor reversed it, or it was wrong. | Never served. |

How an entry moves between states:

- **`quote-checked` is set by a script, never by a person.** The live-quote match (`method: "live-quote-match"`,
  `by: "refresh-data"`) found the entry's quote on the vendor's live page, and the quote contains the id and the date. All 772
  of today's quote-checked entries got their state this way.
- **`verified` is set by the maintainer**, after reading the vendor page (`method: "review"`, `by: "maintainer"`), **or by a
  Keeper's `/confirm`** (`method: "review"`, `by: "<handle>"`). Keepers are contributors the maintainer invites.
- **`community` is set by the daily job** when two contributors `/confirm` a `quote-checked` entry against its vendor page and
  at least one is a Checker (`method: "community-check"`, `confirmedBy: [...]`). If the entry's link or quote changes later, the
  confirmations lapse and it returns to `quote-checked`.
- **A `/dispute`** sets `verification.disputed` (the date and a link to the comment). Every finding for that entry then says a
  contributor disputes it and the maintainer is reviewing it. A dispute never hides or downgrades a finding.
- **New entries**, including contributed ones, start as `machine` and stay there until one of those two happens. Today that
  means the maintainer's review: running the live-quote match on new `machine` entries is not yet a supported step.
- **A daily job** re-reads every cited vendor page it can fetch. When an entry's quote is no longer on its page, the job marks
  the entry `stale`. When a stale entry's quote is back and its checks pass, the job returns it to `quote-checked`. Pages that
  are PDFs, that disallow robots, or whose host is not on the source allow-list are not fetched; they are listed for a person to review. The job never invents data and does not
  promote `machine` entries; it only returns a `stale` entry to `quote-checked` when the quote is back. Its changes go to one pull request that a person reads and merges; nothing merges automatically.
- The job runs in this repository ([`.github/workflows/refresh-data.yml`](../.github/workflows/refresh-data.yml),
  [`scripts/refresh-data.ts`](../scripts/refresh-data.ts)), and its pull requests are public, so you can read what it changed
  and why. You can also check each entry's `verification` record and `source.seenAt`, and the commit history of `data/lifecycle/`.

## How dates, reroutes and replacements are labeled

| Situation | Field | What you see |
|---|---|---|
| A firm vendor date | no `dateBasis` | "codestral-2508 retires 2026-12-31" |
| The vendor has deprecated the model and gives the earliest possible shutdown date | `dateBasis: "earliest-possible"` | "retires no earlier than 2026-12-15" |
| The model is still supported and the vendor promises it until at least a date | no date recorded; the floor is in `notes` | nothing (see [support floors](#support-floors)) |
| Dates differ by Region; this is the earliest | `dateBasis: "earliest-region"` | "retires from 2027-04-08 (earliest Region)" |
| An alias with no date of its own | `aliasOf` | "gpt-4o-mini (alias of gpt-4o-mini-2024-07-18) snapshot retires 2027-01-14", labeled inferred |
| Calls are rerouted to another model | `onRetirement: "redirects"` | "will be rerouted to gemini-4-carbon in 4 days; calls keep working, output and cost change" |

<a id="support-floors"></a>**Support floors.** Some vendors publish a "retirement date not sooner than" for models that are still
supported (Amazon Bedrock, Anthropic and Google Cloud do, for example). That is a promised minimum support window,
not a retirement: nothing has been announced, and the model may keep running long after it. So realMonsters records it only in
the entry's `notes` and sets no `retirementDate`, and scans show nothing for it. Once the vendor deprecates the model or
announces a shutdown, the entry gets that date: `dateBasis: "earliest-possible"` if the vendor still says "no earlier than",
otherwise a firm date. A test enforces that `earliest-possible` appears only on `deprecated` or `retired` entries (decided
Dec 20, 2026).

Rules that follow from the labels:

- Only a firm vendor date flips a status (for example from `deprecated` to `retired`) when it passes.
- Dates that are not firm, and reroutes, are capped at High. They never produce Critical.
- realMonsters says "calls fail" only when the vendor does (`onRetirement: "fails"`, backed by the dated quote or by
  `outcomeSource`, the vendor's own sentence about what happens after retirement). When the vendor is silent, it says "the
  vendor does not say whether calls fail or are rerouted".
- `redirects` is allowed only when the vendor's quote states the rerouting and names the replacement. The build rejects it
  otherwise.
- A replacement counts as **named by the vendor** only when the entry's own quote contains it. Then it is shown as the target
  ("Move to `<id>`", `recommended_target`). Otherwise it is labeled "not named by the vendor" and offered as an idea only.
  (One exception today: `release_line.replacement` in the MCP tool `check_upgrade`; see
  [the warning in mcp.md](mcp.md#check_upgrade).)
- A deprecation date is not a shutdown. Calls keep working after it.

## Schema 0.2

Files follow [`schemas/lifecycle-0.2.schema.json`](../schemas/lifecycle-0.2.schema.json). Each file is:

```json
{ "schema": "realmonsters.lifecycle/0.2", "updatedAt": "2026-12-11", "entries": [] }
```

Entry fields:

| Field | Required | Format | Meaning |
|---|---|---|---|
| `id` | no | `chg_` plus 10 to 12 lowercase letters or digits, optional `-N` | A stored change id. When absent (true of every entry today), the id is derived from `upstream`, `cycle` and `type`. |
| `upstream` | yes | `kind:ecosystem/name`; a trailing `*` matches every id with that prefix | What the entry is about, for example `llm-model:openai/o3`, `runtime:other/node`, `api-host:other/api.notion.com`. |
| `cycle` | yes | text | The release line, model id or scope: `20`, `o3`, `gpt-4o 2024-08-06` (Azure: name and version), `node20 action runtime`. |
| `status` | yes | `supported`, `maintenance`, `deprecated`, `eol`, `retired`, `preview` | As stored. Readers derive the current status from the dates. |
| `type` | no | `eol`, `deprecation`, `breaking`, `behavioral`, `security`, `preview`, `info` | The kind of risk. Entries without a type, or with `info`, describe a release line but raise no risk. |
| `releaseDate`, `deprecationDate`, `eolDate`, `retirementDate` | no | `YYYY-MM-DD` | `retirementDate` is the date calls stop being served as this model or line. |
| `dateBasis` | no | `vendor`, `earliest-possible`, `earliest-region` | Absent means `vendor`. |
| `aliasOf` | no | id | For an undated alias: the snapshot it points to. The deadline is derived and labeled inferred. |
| `onRetirement` | no | `fails`, `redirects`, `unknown` | Absent means unknown. |
| `outcomeSource` | no | `{url, quote, seenAt}` | The vendor's own sentence stating what happens after retirement, when the dated quote does not say it. Same rules as `source`; re-checked daily. |
| `replacement` | no | text | What to move to, if anything. See the replacement rule above. |
| `source.url` | yes | `https://`, on the vendor host allow-list | The vendor's own page. |
| `source.quote` | yes | 1 to 300 characters | The vendor's exact words. |
| `source.seenAt` | yes | `YYYY-MM-DD` | When the quote was seen. |
| `verification` | yes | `{ state, by?, at?, pr?, snapshot?, method?, staleSince? }` | `state` as above; `method` is `review`, `self-review`, `migration`, `legacy` or `live-quote-match`. |
| `supersedes` | no | array of ids | Ids this entry replaces. A change id may not disappear without one. |
| `notes` | no | at most 1,000 characters | Maintainer context. Never shown to agents or in reports. Absolute dates only. |

A real entry, complete:

<!-- capture: lib-entry -->
```json
{
  "upstream": "llm-model:openai/gpt-4o-mini-2024-07-18",
  "cycle": "gpt-4o-mini-2024-07-18",
  "status": "deprecated",
  "type": "eol",
  "deprecationDate": "2026-10-14",
  "retirementDate": "2027-01-14",
  "replacement": "gpt-6-luna",
  "source": {
    "url": "https://developers.openai.com/api/docs/deprecations.md",
    "quote": "| **Jan 14, 2027** | GPT-4o mini (`gpt-4o-mini-2024-07-18`)                                                                                | Deprecated | `gpt-6-luna`",
    "seenAt": "2026-12-10"
  },
  "notes": "Listed in the 'Upcoming deprecations' table on the OpenAI deprecations page (notice date Oct 14, 2026).",
  "verification": {
    "state": "verified",
    "method": "review",
    "by": "maintainer",
    "at": "2026-12-11"
  }
}
```

The quote names `gpt-6-luna`, so a finding on this snapshot says "Move to `gpt-6-luna`". The alias `gpt-4o-mini` has its own
entry, whose quote does not name a replacement, so findings on the alias offer `gpt-6-luna` only as a possible replacement.

## Freshness

- The CLI, the Action and the MCP server use the copy of the library bundled when they were built. They never download data.
- New data reaches you when you update the package or the Action. `realmonsters check` prints the data's date on every run and
  warns when it is more than 30 days old. The MCP server does not warn yet; see
  [MCP → Staying up to date](mcp.md#staying-up-to-date).
- Want newer data without waiting for a release? Clone the repository and pass `--data <clone>/data/lifecycle` to
  `realmonsters check` or the MCP server. That is unreleased data; some entries may not be reviewed yet.
- Every change to the library is a commit in this repository, so its history is the changelog.

## Releases

- **A release ships every Monday** (occasionally the next day, after a holiday), starting January 11, 2027. The first release,
  on December 11, 2026, is `@realmonsters/scan` 0.1.0, `@realmonsters/mcp` 0.1.1 and Action `v1.0.1`.
- **Every release has the same three parts:** `@realmonsters/scan` and `@realmonsters/mcp` are published as `0.1.N`; the
  Action gets an immutable GitHub release tagged `v1.0.N`; then the `v1` tag moves to that release. A `v1.0.N` tag never moves.
- **How each install picks it up:**
  - Action pinned to a commit SHA with a `# v1.0.N` comment (what [the Action docs](github-action.md#pinning-to-a-commit-sha)
    recommend): Dependabot proposes the new `v1.0.N` each week. Merge it to get the new data.
  - Action at `@v1`: every release reaches you with no change on your side.
  - CLI or MCP server pinned to `@0.1.N`: bump the version. Unpinned `npx` gets the newest release.
- **Release notes** list every data change, including corrections, and thank the people who reported them. There is no
  separate corrections file: every correction is a commit in `data/lifecycle/`, and the next release's notes name it. The thank-you list
  comes from `node scripts/release-thanks.mjs --since <previous release date>`: merged data fixes, reports labeled `accepted`,
  and recorded [community checks](contributing-data.md#community-checks).
- **How a release is cut:** [`.github/workflows/release.yml`](../.github/workflows/release.yml) runs
  `node scripts/release.mjs ship` every Monday when the library changed since the last release. It bumps both packages,
  runs the tests, builds the Action bundle and both npm tarballs, and checks that each carries exactly the library in
  `data/lifecycle/`. Then, in this order, it publishes both packages to npm (trusted publishing, with provenance), tags and
  releases `v1.0.N`, moves `v1`, and commits the docs' version pins to main. A copied command never names a version npm
  doesn't have, and a failed run can be re-run safely. The steps also run by hand: `prepare`, `cut` and `pins`.
- **To hear about releases,** watch the repository on GitHub (Watch → Custom → Releases). If a week's release is skipped, the
  next release's notes say so.

## Use the JSON directly

The files are plain JSON. Raw URLs:

```text
https://raw.githubusercontent.com/realmonsters-hq/realmonsters/main/data/lifecycle/llm-models.json
https://raw.githubusercontent.com/realmonsters-hq/realmonsters/main/data/lifecycle/runtimes.json
https://raw.githubusercontent.com/realmonsters-hq/realmonsters/main/data/lifecycle/platforms.json
```

Node.js: AI model retirements in the next 30 days, from the entries a script or a person has checked. Save it as `upcoming.mjs`
in the root of a clone and run `node upcoming.mjs` (it uses today's date), or pass a date:

<!-- capture: lib-upcoming-js -->
```js
// Usage: node upcoming.mjs [from YYYY-MM-DD] [days]. AI model retirements in the next N days (default 30).
import { readFileSync } from "node:fs";
const from = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const until = new Date(Date.parse(from) + (Number(process.argv[3] ?? 30)) * 864e5).toISOString().slice(0, 10);
const { entries } = JSON.parse(readFileSync("data/lifecycle/llm-models.json", "utf8"));
entries
  .filter((e) => ["verified", "quote-checked"].includes(e.verification.state))
  .filter((e) => e.retirementDate && e.retirementDate >= from && e.retirementDate <= until)
  .sort((a, b) => a.retirementDate.localeCompare(b.retirementDate) || a.cycle.localeCompare(b.cycle))
  .forEach((e) => console.log(e.retirementDate, e.upstream.split(":")[1].split("/")[0], e.cycle, e.dateBasis ?? "vendor", e.verification.state));
```

`node upcoming.mjs 2026-12-11`:

<!-- capture: lib-upcoming -->
```text
2026-12-11 openai gpt-5 vendor verified
2026-12-11 openai gpt-5-2025-08-07 vendor verified
2026-12-11 openai gpt-5-mini vendor verified
2026-12-11 openai gpt-5-mini-2025-08-07 vendor verified
2026-12-11 openai gpt-5-nano vendor verified
2026-12-11 openai gpt-5-nano-2025-08-07 vendor verified
2026-12-11 openai gpt-5-pro vendor verified
2026-12-11 openai gpt-5-pro-2025-10-06 vendor verified
2026-12-11 openai o3 vendor verified
2026-12-11 openai o3-2025-04-16 vendor verified
2026-12-11 openai o3-pro vendor verified
2026-12-11 openai o3-pro-2025-06-10 vendor verified
2026-12-13 vertex-ai gemini-live-2.5-flash-native-audio vendor verified
2026-12-15 google gemini-4-argon earliest-possible verified
2026-12-15 google lyria-realtime-exp earliest-possible verified
2026-12-18 google gemini-2.5-flash-preview-tts earliest-possible verified
2026-12-18 google gemini-2.5-pro-preview-tts earliest-possible verified
2026-12-18 google gemini-3.1-flash-tts-preview earliest-possible verified
2026-12-31 mistral codestral-2508 vendor verified
2026-12-31 mistral codestral-latest vendor verified
2027-01-06 openai gpt-4o-mini-tts vendor verified
2027-01-06 openai gpt-4o-mini-tts-2025-03-20 vendor verified
2027-01-06 openai gpt-4o-mini-tts-2025-12-15 vendor verified
2027-01-06 openai tts-1 vendor verified
2027-01-06 openai tts-1-hd vendor verified
2027-01-08 aws-bedrock anthropic.claude-opus-4-1-20250805-v1:0 vendor verified
```

Python: Mistral retirements from a date on, with their sources. `python3 mistral.py 2026-12-11`:

<!-- capture: lib-mistral-py -->
```python
import json, sys, datetime
since = sys.argv[1] if len(sys.argv) > 1 else datetime.date.today().isoformat()
data = json.load(open("data/lifecycle/llm-models.json"))
for e in sorted(data["entries"], key=lambda e: (e.get("retirementDate", ""), e["cycle"])):
    if e["upstream"].startswith("llm-model:mistral/") and e.get("retirementDate", "") >= since:
        print(e["retirementDate"], e["cycle"], e["verification"]["state"], e["source"]["url"])
```

<!-- capture: lib-mistral -->
```text
2026-12-31 codestral-2508 verified https://docs.mistral.ai/llms/models/llms.txt
2026-12-31 codestral-latest verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 mistral-large-2512 verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 mistral-medium-3-5 verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 mistral-medium-latest verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 voxtral-mini-2602 verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 voxtral-mini-latest verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 voxtral-mini-realtime-latest verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 voxtral-mini-transcribe-realtime-2602 verified https://docs.mistral.ai/llms/models/llms.txt
2027-04-30 voxtral-mini-tts-2603 verified https://docs.mistral.ai/llms/models/llms.txt
```

When you show this data to people, keep the labels: show `dateBasis`, `onRetirement` and the verification state, and link
`source.url`. Do not show entries in state `candidate` or `retracted` as facts, and label `machine` entries as unverified.

## License

The facts, their structure and our `notes` are licensed [CC BY 4.0](../DATA-LICENSE.md). Credit:

> Lifecycle data from the realMonsters library (https://realmonsters.dev), CC BY 4.0.

Vendor quotes (`source.quote`) remain the vendors'. They are short attributed excerpts, included so you can check each claim;
if you reuse them, cite the vendor's page. The library is provided as is. Before acting on an entry, read the vendor page it
links to.

The npm packages and the Action bundle a copy of the library. (Adding `LICENSE`, `NOTICE` and `DATA-LICENSE.md` to the npm
packages, so the attribution travels with the data, is a launch blocker.)

---
[Docs home](README.md) · [How it works](how-it-works.md) · [Contributing data](contributing-data.md) · [FAQ](faq.md)
