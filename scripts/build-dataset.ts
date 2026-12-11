// Build the versioned lifecycle dataset (19-ingestion-architecture §4.8): lint, then write the build and its manifest.
//   npx tsx scripts/build-dataset.ts [--from data/lifecycle] [--previous dist/dataset/previous.json] [--out dist/dataset]
// Exits 1 on any lint error, so a bad dataset never reaches storage.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { buildDataset, lintDataset, type DatasetBuild } from "../packages/match/src/dataset.js";
import type { LifecycleFile } from "@realmonsters/core";

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const from = arg("--from", "data/lifecycle")!, out = arg("--out", "dist/dataset")!, prev = arg("--previous");
const files: LifecycleFile[] = readdirSync(from).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(path.join(from, f), "utf8")));
const previous: DatasetBuild | undefined = prev && existsSync(prev) ? JSON.parse(readFileSync(prev, "utf8")) : undefined;
const errors = lintDataset(files, previous);
if (errors.length) { for (const e of errors) console.error(`lint: ${e}`); console.error(`build-dataset: ${errors.length} lint errors; nothing written`); process.exit(1); }
let commit: string | undefined;
try { commit = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim(); } catch { /* not a git checkout */ }
const { manifest, body } = await buildDataset(files, { builtAt: new Date().toISOString(), commit });
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, `${manifest.version}.json`), body);
writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`build-dataset: ${manifest.version} · ${manifest.counts.entries} entries, ${manifest.counts.changeItems} change items · ${manifest.counts.verified} verified (${manifest.counts.legacy} legacy) · ${(body.length / 1024).toFixed(0)} KB`);
