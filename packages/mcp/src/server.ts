#!/usr/bin/env node
// realMonsters local MCP server (PoC). stdio, newline-delimited JSON-RPC 2.0, zero runtime dependencies
// beyond the scanner's. Read-only and offline: it scans the repository on this machine, matches it against
// the verified lifecycle dataset bundled in this package, and answers tool calls. Nothing leaves the machine.
//
// Usage: realmonsters-mcp --repo <dir> [--data <lifecycle dir>] [--today YYYY-MM-DD]
// Recommended: run under Node's permission model so the OS-level runtime enforces "no network, no writes":
//   node --permission --allow-fs-read=<repo>/* --allow-fs-read=<this package>/* <this package>/dist/server.js --repo <repo>
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import type { MatchResult } from "@realmonsters/core";
import { scan } from "../../scan/src/scan.js";
import { loadDatasetDir } from "../../match/src/changes.js";
import { match } from "../../match/src/match.js";
import { handleMessage, type McpContext } from "./protocol.js";

const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const repo = path.resolve(arg("--repo") ?? process.cwd());
const todayArg = arg("--today");
const today = () => todayArg ?? new Date().toISOString().slice(0, 10);

const here = path.dirname(fileURLToPath(import.meta.url));
const dataArg = arg("--data");
const dataDir = dataArg ? (existsSync(path.resolve(dataArg)) ? path.resolve(dataArg) : undefined)
  : [path.join(here, "data/lifecycle"), path.resolve(here, "../../../data/lifecycle")].find((d) => existsSync(d));
const log = (msg: string) => process.stderr.write(`[realmonsters-mcp] ${msg}\n`); // stderr only; stdout is the protocol

async function main() {
  if (argv.includes("--help")) { process.stdout.write("Usage: realmonsters-mcp --repo <dir> [--data <lifecycle dir>] [--today YYYY-MM-DD]\n"); return; }
  if (!dataDir) { log(dataArg ? `lifecycle data not found at ${dataArg}` : "bundled lifecycle data not found"); process.exit(1); }
  const ds = await loadDatasetDir(dataDir, today());
  const { changes, lifecycle } = ds;
  let cache: { at: number; result: MatchResult } | null = null;
  const ctx: McpContext = {
    changes, lifecycle, today, log, dataset: { version: ds.version },
    async getMatch(refresh) {
      if (!cache || refresh || Date.now() - cache.at > 5 * 60_000) {
        const inv = await scan(repo);
        cache = { at: Date.now(), result: match(inv, changes, { tenant: path.basename(repo), today: today() }) };
        log(`scanned ${inv.root}: ${inv.upstreams.length} upstreams, ${cache.result.risks.length} risks`);
      }
      return cache.result;
    },
  };
  log(`ready: repo ${path.basename(repo)}, ${changes.filter((c) => c.verified).length} verified change items`);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let msg: unknown;
    try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n"); continue; }
    if (Array.isArray(msg)) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "batches not supported" } }) + "\n"); continue; }
    const res = await handleMessage(msg, ctx);
    if (res) process.stdout.write(JSON.stringify(res) + "\n");
  }
}

main();
