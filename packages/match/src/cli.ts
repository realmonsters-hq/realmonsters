#!/usr/bin/env node
// realmonsters-match --inventory inv.json [--installs installs.json] [--lifecycle dir] --tenant name [--today YYYY-MM-DD] [--out matched.json]
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadChangeItems } from "./changes.js";
import { match, type Install } from "./match.js";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const inventory = arg("--inventory");
const tenant = arg("--tenant") ?? "local";
if (!inventory || process.argv.includes("--help")) {
  process.stdout.write("Usage: realmonsters-match --inventory <inventory.json> [--installs <installs.json>] [--lifecycle <dir>] --tenant <name> [--today YYYY-MM-DD] [--out <file>] [--include-unverified]\n");
  process.exit(inventory ? 0 : 2);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const lifecycle = arg("--lifecycle") ?? path.resolve(here, "../../../data/lifecycle");
const installs: Install[] = arg("--installs") ? JSON.parse(readFileSync(arg("--installs")!, "utf8")) : [];
const today = arg("--today") ?? new Date().toISOString().slice(0, 10);

try {
  const res = match(JSON.parse(readFileSync(inventory, "utf8")), loadChangeItems(lifecycle, today), { tenant, today, includeUnverified: process.argv.includes("--include-unverified") }, installs);
  const json = JSON.stringify(res, null, 2) + "\n";
  const out = arg("--out");
  if (out) writeFileSync(out, json); else process.stdout.write(json);
  const s = res.stats.bySeverity;
  process.stderr.write(`realmonsters-match: ${res.risks.length} risks for ${tenant} as of ${today} (critical ${s.critical}, high ${s.high}, medium ${s.medium}, low ${s.low}, info ${s.info}); ${res.stats.unverifiedSkipped} unverified change items skipped\n`);
} catch (e) {
  process.stderr.write(`realmonsters-match: ${e instanceof Error ? e.message : "failed"}\n`);
  process.exit(1);
}
