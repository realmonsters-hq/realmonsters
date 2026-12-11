#!/usr/bin/env node
// Static check that the shipped bundles import no network or process modules (gate G4, run in CI on every push; launch fix P8).
// Run after building: node packages/scan/build.mjs && node packages/mcp/build.mjs && node scripts/check-no-network.mjs
// The runtime proof is separate: CI runs the Action bundle under node --permission with no network grant.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RE = /(?:from\s*["']|require\(\s*["']|import\(\s*["'])(?:node:)?(http|https|http2|net|tls|dns|dgram|child_process|cluster|worker_threads|undici)["']|\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b/g;
const dirs = ["packages/scan/dist", "packages/mcp/dist"];
const bad = [];
for (const d of dirs) {
  const dir = path.join(ROOT, d);
  if (!existsSync(dir)) { console.error(`check-no-network: ${d} is missing; build it first`); process.exit(2); }
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".js"))) for (const m of readFileSync(path.join(dir, f), "utf8").matchAll(RE)) bad.push(`${d}/${f}: ${m[0]}`);
}
if (bad.length) { console.error(`check-no-network: FAIL\n${bad.slice(0, 20).join("\n")}`); process.exit(1); }
console.log(`check-no-network: no network or process modules in ${dirs.join(", ")}`);
