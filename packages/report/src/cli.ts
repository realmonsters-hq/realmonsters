#!/usr/bin/env node
// realmonsters-report <matched.json> [--format md|slack] [--previous prev-matched.json] [--out file]
import { readFileSync, writeFileSync } from "node:fs";
import { weeklyMarkdown, weeklySlack } from "./report.js";

const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const input = argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
if (!input) { process.stdout.write("Usage: realmonsters-report <matched.json> [--format md|slack] [--previous <matched.json>] [--out <file>]\n"); process.exit(2); }
try {
  const m = JSON.parse(readFileSync(input, "utf8"));
  const prev = arg("--previous") ? JSON.parse(readFileSync(arg("--previous")!, "utf8")) : undefined;
  const out = arg("--format") === "slack" ? JSON.stringify(weeklySlack(m), null, 2) + "\n" : weeklyMarkdown(m, { previous: prev });
  if (arg("--out")) writeFileSync(arg("--out")!, out); else process.stdout.write(out);
} catch (e) {
  process.stderr.write(`realmonsters-report: ${e instanceof Error ? e.message : "failed"}\n`);
  process.exit(1);
}
