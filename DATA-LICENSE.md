# Data license: the lifecycle library

The files in `data/lifecycle/` (the realMonsters lifecycle library, including the Model Retirement Index) are licensed under the
**Creative Commons Attribution 4.0 International** license (CC BY 4.0). The full legal code is in
[`LICENSE-DATA.legalcode.txt`](LICENSE-DATA.legalcode.txt) and at https://creativecommons.org/licenses/by/4.0/legalcode.

You may copy, redistribute, adapt and build on the library for any purpose, including commercially, as long as you give credit:

> Lifecycle data from the realMonsters library (https://realmonsters.dev), CC BY 4.0.

## What the license covers, and what it does not

- **Covered:** the facts we compiled (model and release-line ids, statuses, dates, replacements, links), their structure, and the
  `notes` we wrote.
- **Not covered: vendor quotes.** Each entry's `source.quote` is a short excerpt from the vendor's own documentation, at most
  300 characters, included with attribution (the `source.url` and the date we saw it) so that every claim can be checked. The
  quotes remain the vendors' and are not relicensed by us. If you reuse them, cite the vendor's page.
- **Not covered: names and logos.** Vendor and product names are their owners' trademarks, used only to identify what an entry
  is about.

## Accuracy

The library is provided **as is**, without warranty of any kind (see sections 5 and 6 of the legal code). Vendors change their
pages; dates move. Before you act on an entry, read the vendor page it links to. Each entry says how it was checked:

| `verification.state` | Meaning |
|---|---|
| `verified` | A person reviewed the entry against the vendor page. |
| `quote-checked` | A script found the quote on the vendor's live page, and the quote itself contains the id and the date. Not yet reviewed by a person. |
| `machine` | Extracted, but not every check passed. Shown with a lower severity. |
| `stale` | The quote is no longer on the vendor page; the entry needs a re-check. |

Corrections and takedown requests: open an issue, or write to hello@realmonsters.dev. We correct errors quickly and log every
correction.
