#!/usr/bin/env node
// Launch-day swap for the Markdown that GitHub and npm render: the docs, the root README and the two package READMEs.
// The site build does the same for the website (web/tools/build_site.mjs --launched --action-sha); this does it for the repo.
//
//   node docs/tools/launch-swap.mjs --action-sha <40-hex>   rewrite the files in place (run once, on Jan 5, after tagging v1.0.0)
//   node docs/tools/launch-swap.mjs --check                 exit 1 while any placeholder or "available at launch" remains
//
// What it does:
//   1. Replaces "<v1.0.0 commit SHA>" with the full commit SHA of the v1.0.0 release.
//   2. Drops the "(available at launch)" labels and "# available at launch" comments.
//   3. Rewrites the pre-launch sentences listed in EDITS below (each old text must be found exactly once, or already be rewritten).
//   4. Sets ACTION_REF in docs/tools/capture.mjs to the same pin, so `capture.mjs --check` stays green.
//   5. Lists anything left over and exits 1 if there is any. Review `git diff` before committing.
// It never touches the network and never runs git.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(DOCS, "..");
const PLACEHOLDER = "<v1.0.0 commit SHA>";
const FILES = [
  ...readdirSync(DOCS).filter((f) => f.endsWith(".md")).map((f) => path.join(DOCS, f)),
  path.join(ROOT, "README.md"),
  path.join(ROOT, "packages/scan/README.md"),
  path.join(ROOT, "packages/mcp/README.md"),
];
const CAPTURE = path.join(DOCS, "tools/capture.mjs");

/** Pre-launch sentences and their launch-day text, per docs file. */
const EDITS = [
  ["README.md",
    "> **Note**\n> The npm packages `@realmonsters/scan` and `@realmonsters/mcp` (version 0.1.0) and the GitHub Action\n> `realmonsters-hq/realmonsters` v1 are **available at launch**. Until then, every page shows how to run the same thing from a\n> clone of this repository. realMonsters is pre-release (0.x): flags and output formats may change before 1.0.\n",
    "> **Note**\n> realMonsters is pre-release (0.x): flags and output formats may change before 1.0.\n"],
  ["getting-started.md",
    "> **Note**\n> The npm packages and the Action are **available at launch**. Until then, use [From a clone](#from-a-clone), which runs the\n> same code.\n\n",
    ""],
  ["getting-started.md",
    "On launch day, replace `<v1.0.0 commit SHA>` with the full commit SHA from the release (see\n[Pinning](github-action.md#pinning-to-a-commit-sha)). Every action in the file is pinned to a full SHA on purpose.\n",
    "Every action in the file is pinned to a full commit SHA on purpose. Dependabot proposes the new pin with each weekly release;\nsee [Pinning](github-action.md#pinning-to-a-commit-sha).\n"],
  ["github-action.md",
    "- **Every action is pinned to a full commit SHA.** Replace `<v1.0.0 commit SHA>` with the release's SHA on launch day; see\n  [Pinning](#pinning-to-a-commit-sha).",
    "- **Every action is pinned to a full commit SHA.** Dependabot proposes the new pin with each weekly release; see\n  [Pinning](#pinning-to-a-commit-sha)."],
  ["troubleshooting.md",
    "The packages are **available at launch**. Until then, run from a clone: `npx tsx packages/scan/src/cli.ts check <dir>`. See\n[Getting started → From a clone](getting-started.md#from-a-clone).\n",
    "The package is `@realmonsters/scan`, and the program inside it is `realmonsters`, so the command is\n`npx -p @realmonsters/scan realmonsters check .`. If you install from a private registry or mirror, it must proxy the public\nnpm registry. To run unreleased code, see [Getting started → From a clone](getting-started.md#from-a-clone).\n"],
];

const LABELS = [
  [/ \(available at launch\)/g, ""],
  [/, available at launch\)/g, ")"],
  [/[ \t]+# available at launch$/gm, ""],
];
const LEFTOVER = /available at launch|<v1\.0\.0 commit SHA>/i;

const argv = process.argv.slice(2);
const CHECK = argv.includes("--check");
const sha = argv.includes("--action-sha") ? argv[argv.indexOf("--action-sha") + 1] : undefined;
if (!CHECK && !/^[0-9a-f]{40}$/.test(sha ?? "")) {
  console.error("launch-swap: pass --action-sha <the full 40-hex commit SHA of the v1.0.0 release>, or --check");
  process.exit(2);
}

let changed = 0;
if (!CHECK) {
  for (const file of FILES) {
    const rel = path.relative(DOCS, file);
    let text = readFileSync(file, "utf8");
    const before = text;
    for (const [f, oldText, newText] of EDITS) {
      if (path.join(DOCS, f) !== file) continue;
      const count = text.split(oldText).length - 1;
      if (count === 1) text = text.replace(oldText, newText);
      else if (count > 1) throw new Error(`${rel}: a pre-launch sentence occurs ${count} times; fix EDITS`);
      else if (newText && !text.includes(newText)) throw new Error(`${rel}: neither the pre-launch sentence nor its launch text was found; update EDITS:\n${oldText}`);
    }
    text = text.split(PLACEHOLDER).join(sha);
    for (const [re, to] of LABELS) text = text.replace(re, to);
    if (text !== before) { writeFileSync(file, text); changed++; console.log(`updated: ${rel}`); }
  }
  const cap = readFileSync(CAPTURE, "utf8");
  const ref = `const ACTION_REF = "realmonsters-hq/realmonsters@${sha}  # v1.0.0";`;
  const next = cap.replace(/^const ACTION_REF = ".*";$/m, ref);
  if (!next.includes(ref)) throw new Error("capture.mjs: could not find the ACTION_REF line");
  if (next !== cap) { writeFileSync(CAPTURE, next); changed++; console.log("updated: tools/capture.mjs (ACTION_REF)"); }
}

const left = [];
for (const file of FILES) {
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (LEFTOVER.test(line)) left.push(`${path.relative(ROOT, file)}:${i + 1}: ${line.trim().slice(0, 140)}`);
  });
}
if (/^const ACTION_REF = ".*(<v1\.0\.0 commit SHA>|available at launch).*";$/m.test(readFileSync(CAPTURE, "utf8"))) left.push("docs/tools/capture.mjs: ACTION_REF still holds the placeholder");

if (!CHECK) console.log(`${changed} file(s) changed.`);
if (left.length) {
  console.error(`${left.length} pre-launch line(s) left; rewrite them by hand:\n  ${left.join("\n  ")}`);
  process.exit(1);
}
console.log("No placeholder and no \"available at launch\" text left in the docs, the root README or the package READMEs.");
