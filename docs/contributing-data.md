# Contributing data

The library is only as good as its freshest entry. If a vendor announced a retirement we do not have, or an entry is wrong,
please tell us. A link and one sentence is enough.

## Report a retirement or a wrong date (two minutes)

Open an issue with the **Report a retirement or a wrong date** form. It asks for:

1. **Model, runtime or platform id**, exactly as it appears in code (for example `gpt-4o-2024-08-06` or
   `anthropic.claude-3-haiku-20240307-v1:0`).
2. **Vendor page:** a link to the vendor's own documentation, not a blog or a news site.
3. **What the page says:** the sentence or table row with the date.
4. **Anything else:** for a wrong entry, what realMonsters shows today.

`realmonsters check` lists the model ids it found but does not know on a `Not in the library yet:` line. Those make the most
useful reports.

## Community checks

Most of the library is `quote-checked`: a script found the vendor's words on the live page, but no person has looked. You can
be that person. Open an entry you depend on in the [Retirement Index](https://realmonsters.dev/retirements), choose **Confirm
this date**, check the vendor page, and submit the prefilled issue. Or post a command, one per line, in any issue or pull
request comment in this repository, including the daily library-refresh pull request:

```text
/confirm openai/whisper-1 https://platform.openai.com/docs/deprecations
/dispute openai/whisper-1 https://platform.openai.com/docs/deprecations The table now says March 3, 2027
```

- **The entry name** is the id without its kind, plus `@<cycle>` when the cycle is not already in it: `openai/whisper-1`,
  `azure/gpt-4o@2024-08-06`, `other/node@20`. The Index's Confirm link fills it in.
- **`/confirm`** must link the entry's own vendor page, after you checked that the page still shows the id and the date.
- **`/dispute`** links the vendor page that shows something different (any host on the source allow-list), then says what,
  in a few words. A dispute flags the entry in every finding until the maintainer resolves it. It never hides a warning.
- **Who counts:** GitHub accounts at least 30 days old, not bots. A daily job (`scripts/community.ts`) records valid commands
  in `data/community/checks.json`, lists the rejected ones with the reason in the refresh pull request, and the maintainer
  reviews the result before it merges. A check applies to the entry as it was: if the vendor link or quote changes, it lapses.

### Tiers and badges

| Tier | How you get it | What your confirmation does |
|---|---|---|
| **Spotter** | One accepted report, fix or confirmation. | Counts toward promotion when a Checker also confirms. |
| **Checker** | 3 merged fixes or accepted reports, and 10 recorded confirmations. | Two confirmations, one from a Checker, mark an entry `community` ("Confirmed by the community"). |
| **Keeper** | Invited by the maintainer after sustained, careful checking (`data/community/keepers.json`). | Marks the entry `verified` ("Reviewed by a person"). |

Tiers are recomputed every day from public history (`data/community/contributors.json`; the rules are in
`scripts/community-tiers.mjs`), and the [Contributors board](https://realmonsters.dev/#contributors) lists everyone with a tier.
Your badge follows your tier. To show it on your GitHub profile:

```md
[![realMonsters contributor](https://realmonsters.dev/badges/u/<your-handle-in-lowercase>.svg)](https://realmonsters.dev/#contributors)
```

Tiers are about credit, not access: everything in realMonsters stays free for everyone.

## Send a pull request

Add or fix the entry in `data/lifecycle/` yourself. Each entry needs:

| Field | Rule |
|---|---|
| `upstream`, `cycle`, `status`, `type` | See [Schema 0.2](library.md#schema-02). |
| `source.url` | The vendor's own documentation page. Its host must be on the allow-list in `packages/match/src/gates.ts`; adding a vendor host is a separate, reviewed change. |
| `source.quote` | The vendor's exact words from that page, **at most 300 characters**, containing the id and the date. Never a whole page or a screenshot. |
| `source.seenAt` | The date you read the page, `YYYY-MM-DD`. |
| `verification` | `{ "state": "machine", "method": "migration", "at": "<date>" }`. Never mark your own entry `verified`. |
| `notes` | Optional. Absolute dates only ("on 2026-12-10", never "today"). |
| `dateBasis`, `aliasOf`, `onRetirement` | Use them when the vendor's page says so: "no earlier than" dates on a deprecated model (a "not sooner than" floor on a supported model goes in `notes` only; see [support floors](library.md#support-floors)), per-Region dates, aliases, rerouting. `redirects` needs a quote that states the rerouting and names the replacement. |
| `replacement` | Only what the vendor names. If the quote does not contain it, realMonsters will label it "not named by the vendor" (see [the replacement rule](library.md#how-dates-reroutes-and-replacements-are-labeled)). |

Then, from your clone:

```sh
npm ci --ignore-scripts
npm test
npx tsx scripts/build-dataset.ts --out /tmp/realmonsters-dataset
```

The build checks every entry: id format and uniqueness, dates, the source host, quote length, hidden or direction-changing
characters, that a `quote-checked` entry's quote contains its id and date, alias targets, `redirects` evidence, and that no
change id disappears without a `supersedes` entry. Run from a downloaded zip instead of a git clone, the build prints
`fatal: not a git repository` once and then carries on; that line is harmless.

Sign off every commit (`git commit -s`). See [CONTRIBUTING.md](../CONTRIBUTING.md#sign-your-commits-dco).

## What we will not accept

- Dates or replacements the vendor's page does not state.
- Quotes longer than 300 characters.
- Text written to steer a coding agent. Entries reach agents and CI logs; they must be plain facts.

## What happens after you submit

1. CI runs the tests and the library lint.
2. The maintainer opens the vendor page, checks the quote and the date, and reads your entry.
3. Your entry is merged as `machine`: served, labeled, and capped at Low. It leaves `machine` in one of two ways: the
   maintainer reviews it against the vendor page and marks it `verified` (only the maintainer or a Keeper sets `verified`), or a script's
   live-quote match finds its quote on the vendor's live page and sets `quote-checked` (no person is involved in that state).
   Today, new entries go through the maintainer's review. The daily job does not promote `machine` entries; it flags entries
   whose quote has disappeared from the vendor's page and returns a `stale` entry to `quote-checked` when the quote is back
   (see [verification states](library.md#verification-states)).
4. Your entry reaches users with the next release of the packages and the Action, or right away for anyone who runs with
   `--data` pointed at a clone.

realMonsters has one maintainer today, who reviews every change. Every correction is a commit in `data/lifecycle/`, and the
next release's notes name it (see [Releases](library.md#releases)). There is no separate corrections file.

## How a data change is reviewed

These are the steps the maintainer follows. They need nothing but a clone and a browser, so anyone can run them, including on a
fork.

1. **Weekly, in the Monday release.** Data issues and pull requests are read once a week, before that Monday's release is cut.
   Reports of a wrong date come first. There is no response-time promise.
2. **Open the cited page.** It must be the vendor's own documentation, on a host in the allow-list
   (`packages/match/src/gates.ts`).
3. **Check the quote.** It is on the live page word for word, at most 300 characters, and it names the id. When the vendor's
   text is a table row, check that the row's id and date belong together.
4. **Check the date.** It is the retirement or end-of-life date the vendor states, not the date the page was published. If the
   vendor says "no earlier than", per Region or only dates a snapshot, the entry uses `dateBasis` or `aliasOf` to say so. A
   "not sooner than" floor on a model that is still supported is not a retirement date: it goes in `notes`
   ([support floors](library.md#support-floors)).
5. **Check the outcome and the replacement.** `onRetirement` is set only when the vendor says what happens to calls (they fail,
   or they are rerouted); otherwise it stays unset and the scanner says the vendor does not say. `replacement` holds only what
   the vendor names.
6. **Run the checks** from the clone: `npm test` and `npx tsx scripts/build-dataset.ts --out /tmp/realmonsters-dataset`. CI runs
   the same.
7. **Set the state and merge.** A contributor's entry merges as `machine`. Only the maintainer, or a Keeper's `/confirm`, marks
   an entry `verified`, after steps 2 to 5. When a report led to the change, its issue is closed with the `accepted` label, which counts toward the
   reporter's [tier](#tiers-and-badges). The next Monday release ships it, and its notes thank the reporter.

## If the maintainer is away

- **Nothing changes silently.** No release ships, so installed copies keep the data they have. `realmonsters check` (and so the
  Action) prints the data's date on every run and warns when it is more than 30 days old. The MCP server does not warn yet; see
  [MCP → Staying up to date](mcp.md#staying-up-to-date).
- **Issues stay open** and are handled, wrong dates first, in the first release after the maintainer is back. That release's
  notes say which weeks were skipped.
- **The data is yours to keep going.** It is CC BY 4.0, and the steps above are the whole review process, so anyone can fork the
  library and keep reviewing it.

## Code contributions

New model-id formats, new manifest or infrastructure formats, and false positives are good first contributions. See
[CONTRIBUTING.md](../CONTRIBUTING.md).

---
[Docs home](README.md) · [Library](library.md) · [FAQ](faq.md) · [Troubleshooting](troubleshooting.md)
