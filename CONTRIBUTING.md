# Contributing to realMonsters

Thank you for helping. There are two kinds of contribution, and the first one matters most.

## 1. Data: a retirement, a wrong date, a missing vendor

The lifecycle library (`data/lifecycle/`) is only as good as its freshest entry. If a vendor announced a retirement we do not
have, or an entry is wrong, tell us:

- **Quickest:** open an issue with the **Report a retirement or a wrong date** form. Paste the vendor's URL and the sentence that
  says it. That is enough.
- **Pull request:** add or fix the entry yourself. Every entry needs:
  - `source.url`: the vendor's own documentation page (not a blog, not a news site). The host must be on the allow-list in
    `packages/match/src/gates.ts`; adding a vendor is a separate, reviewed change.
  - `source.quote`: the vendor's exact words, copied from that page, **at most 300 characters**, containing the model id and the
    date. Never paste a whole page or a screenshot.
  - `source.seenAt`: the date you read it (YYYY-MM-DD).
  - `verification`: `{ "state": "machine", "method": "migration", "at": "<date>" }`. A maintainer promotes it after checking;
    never mark your own entry `verified`.
  - `notes` (optional): absolute dates only ("on 2026-12-10", never "today").
- Run `npm test` and `npx tsx scripts/build-dataset.ts`. The build lints every entry: ids, dates, hosts, quote length, hidden
  characters, and that a `quote-checked` entry's quote really contains its id and date.

What we will not accept: dates or replacements that the vendor's page does not state, quotes longer than 300 characters, and
text written to steer a coding agent. Entries reach agents and CI logs; they must be plain facts.

## 2. Code

Good first contributions: model-id formats the scanner misses, new manifest or IaC formats, false positives, docs.

```sh
npm ci
npm test                       # vitest, all packages
npx tsc --noEmit -p .          # strict type check
npx tsx packages/scan/src/cli.ts check fixtures/northwind
```

Keep these properties intact: no network or process modules in the scanner, `check` or the MCP server; no source lines or secrets
in output; every dataset-derived string through the helpers in `packages/core` (`cleanText`, `safeId`, `mdText` and friends).
`node scripts/security-gate.mjs` checks these.

## Sign your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org/): by signing off, you certify that you wrote the
change or have the right to submit it under the project's licenses. Add `-s` to every commit:

```sh
git commit -s -m "Add gpt-x retirement"
```

That appends `Signed-off-by: Your Name <you@example.com>`. Pull requests without it cannot be merged. Use any email you like;
your GitHub noreply address works.

## How decisions are made

realMonsters has one maintainer today, who reviews and merges every change and is the only one who can mark an entry
`verified`. How a data change is reviewed, and what happens when the maintainer is away, are in
[docs/contributing-data.md](docs/contributing-data.md#how-a-data-change-is-reviewed) and
[If the maintainer is away](docs/contributing-data.md#if-the-maintainer-is-away). As more people contribute regularly, that
will change, and this file will say how. Please be kind: see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
