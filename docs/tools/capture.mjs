#!/usr/bin/env node
// Regenerates every captured output block in docs/*.md (and in the root and package READMEs) by running the real commands.
//
//   node docs/tools/capture.mjs            rewrite the blocks in place
//   node docs/tools/capture.mjs --check    exit 1 if any block is out of date (for CI and for the launch-day check)
//   node docs/tools/capture.mjs --today 2027-01-12   capture as of another date
//
// Run it from a clone after `npm ci --ignore-scripts`. It runs the CLI and the MCP server from source (`tsx`), with a fixed
// `--today` so day counts do not change from one run to the next. A block is marked in the Markdown like this:
//
//   <!-- capture: demo-check -->
//   ```text
//   ...replaced on every run...
//   ```
//
// Nothing here touches the network. Temporary repositories are created under the OS temp directory and removed.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------------------
// The constants a maintainer changes on launch day

/** The date every capture is evaluated as of. Change it, rerun, review the diff. */
let TODAY = "2026-12-11";
/** How the docs pin the Action until the v1.0.0 release commit exists. Replace with the full SHA on launch day. */
const ACTION_REF = "realmonsters-hq/realmonsters@<v1.0.0 commit SHA>  # v1.0.0 (available at launch)";
/** actions/checkout, pinned exactly as in .github/workflows/ci.yml. */
const CHECKOUT_REF = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1  # v7.0.1";

// ---------------------------------------------------------------------------

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(DOCS, "..");
const TSX = path.join(ROOT, "node_modules/.bin/tsx");
const CLI = path.join(ROOT, "packages/scan/src/cli.ts");
const MCP = path.join(ROOT, "packages/mcp/src/server.ts");
const NORTHWIND = path.join(ROOT, "fixtures/northwind");

const argv = process.argv.slice(2);
const CHECK = argv.includes("--check");
if (argv.includes("--today")) TODAY = argv[argv.indexOf("--today") + 1];
if (!/^\d{4}-\d{2}-\d{2}$/.test(TODAY)) throw new Error("--today must be YYYY-MM-DD");

const SCRATCH = mkdtempSync(path.join(tmpdir(), "rm-docs-"));
process.on("exit", () => rmSync(SCRATCH, { recursive: true, force: true }));

/** A throwaway repository with the given files, in a folder with the given name (the name shows in the output). */
function repo(name, files) {
  const dir = path.join(SCRATCH, "repos", name);
  rmSync(dir, { recursive: true, force: true });
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

function run(cmd, args, { cwd = ROOT, input, expect } = {}) {
  const r = spawnSync(cmd, args, { cwd, input, encoding: "utf8", env: { ...process.env, NO_COLOR: "1" } });
  if (r.error) throw r.error;
  if (expect !== undefined && r.status !== expect) throw new Error(`${cmd} ${args.join(" ")}: exit ${r.status}, expected ${expect}\n${r.stderr}`);
  return { out: r.stdout, err: r.stderr, code: r.status };
}

/** `realmonsters check <dir> ...` from source, evaluated as of TODAY unless the args set --today themselves. */
const check = (dir, args = [], opts = {}) => run(TSX, [CLI, "check", dir, ...(args.includes("--today") ? [] : ["--today", TODAY]), ...args], opts);
const scanner = (args, opts = {}) => run(TSX, [CLI, ...args], opts);

/** Sends JSON-RPC lines to the MCP server and returns { byId, log }. */
function mcp(repoDir, messages, extra = []) {
  const input = messages.map((m, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, ...m })).join("\n") + "\n";
  const r = run(TSX, [MCP, "--repo", repoDir, "--today", TODAY, ...extra], { input });
  const byId = {};
  for (const line of r.out.trim().split("\n").filter(Boolean)) { const m = JSON.parse(line); byId[m.id] = m; }
  return { byId, log: r.err };
}
/** Captures that run the built bundles need them built from the same data as the source tree. */
function builtFromSource() {
  return once("dist", () => {
    for (const pkg of ["scan", "mcp"]) {
      const data = path.join(ROOT, "packages", pkg, "dist/data/lifecycle");
      let files;
      try { files = readdirSync(path.join(ROOT, "data/lifecycle")).filter((f) => f.endsWith(".json")); } catch { files = []; }
      for (const f of files) {
        let a = "", b = "";
        try { a = readFileSync(path.join(data, f), "utf8"); b = readFileSync(path.join(ROOT, "data/lifecycle", f), "utf8"); } catch { /* missing */ }
        if (!a || a !== b) throw new Error(`packages/${pkg}/dist is missing or carries different data. Run: node packages/scan/build.mjs && node packages/mcp/build.mjs`);
      }
    }
    return true;
  });
}

const tool = (name, args) => ({ method: "tools/call", params: { name, arguments: args } });
const result = (m) => JSON.stringify(m.result?.structuredContent ?? m.result ?? m.error, null, 2);

// ---------------------------------------------------------------------------
// Sample inputs shown in the docs

/**
 * The demo id is chosen for its date, not its popularity. It needs a firm vendor date (not an inferred alias date), a quote
 * that contains the id and the date, a vendor-named replacement, and High severity from soft-public through at least 30 days
 * after the loud launch. whisper-1 retires 2027-02-26 (verified): High from 2026-12-11 (77 days) through 2027-01-27 (30 days).
 * Before changing TODAY past that, or if the launch moves, pick a new id with the same properties (gate G27).
 */
const DEMO_FILE = `export const MODEL = "whisper-1";\n`;
const demo = () => repo("try-realmonsters", { "app.ts": DEMO_FILE });

const RECOMMENDED_WORKFLOW = `name: realMonsters
on:
  pull_request:
  push:
    branches: [main]
  schedule:
    - cron: "17 9 * * 1"   # Mondays: deadlines move closer even when your code does not change
permissions:
  contents: read
jobs:
  upstream-risks:
    runs-on: ubuntu-24.04
    steps:
      - uses: ${CHECKOUT_REF}
        with:
          persist-credentials: false
      - uses: ${ACTION_REF}
`;

const CLOUD_FILES = {
  "src/clients.ts": [
    `export const BEDROCK = "us.anthropic.claude-sonnet-4-5-20250929-v1:0";`,
    `export const VERTEX = "claude-sonnet-4-5@20250929";`,
    `export const GEMINI = "gemini-4-argon";`,
    `export const MISTRAL = "codestral-2508";`,
  ].join("\n") + "\n",
  "infra/openai.tf": `resource "azurerm_cognitive_deployment" "chat" {
  name                 = "chat"
  cognitive_account_id = azurerm_cognitive_account.ai.id
  model {
    format  = "OpenAI"
    name    = "gpt-4o"
    version = "2024-08-06"
  }
}
`,
};

const LIB_COUNTS_JS = `import { readdirSync, readFileSync } from "node:fs";
const dir = "data/lifecycle";
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
  const { updatedAt, entries } = JSON.parse(readFileSync(\`\${dir}/\${f}\`, "utf8"));
  const states = {};
  for (const e of entries) states[e.verification.state] = (states[e.verification.state] ?? 0) + 1;
  console.log(f, updatedAt, entries.length, JSON.stringify(states));
}`;

const LIB_UPCOMING_JS = `// Usage: node upcoming.mjs [from YYYY-MM-DD] [days]. AI model retirements in the next N days (default 30).
import { readFileSync } from "node:fs";
const from = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const until = new Date(Date.parse(from) + (Number(process.argv[3] ?? 30)) * 864e5).toISOString().slice(0, 10);
const { entries } = JSON.parse(readFileSync("data/lifecycle/llm-models.json", "utf8"));
entries
  .filter((e) => ["verified", "quote-checked"].includes(e.verification.state))
  .filter((e) => e.retirementDate && e.retirementDate >= from && e.retirementDate <= until)
  .sort((a, b) => a.retirementDate.localeCompare(b.retirementDate) || a.cycle.localeCompare(b.cycle))
  .forEach((e) => console.log(e.retirementDate, e.upstream.split(":")[1].split("/")[0], e.cycle, e.dateBasis ?? "vendor", e.verification.state));`;

const LIB_MISTRAL_PY = `import json, sys, datetime
since = sys.argv[1] if len(sys.argv) > 1 else datetime.date.today().isoformat()
data = json.load(open("data/lifecycle/llm-models.json"))
for e in sorted(data["entries"], key=lambda e: (e.get("retirementDate", ""), e["cycle"])):
    if e["upstream"].startswith("llm-model:mistral/") and e.get("retirementDate", "") >= since:
        print(e["retirementDate"], e["cycle"], e["verification"]["state"], e["source"]["url"])`;

const VERIFY_IMPORTS = `grep -ohE '(from ?|import\\(|require\\()"[^"./][^"]*"' "$PKG"/dist/*.js | sort | uniq -c`;

// ---------------------------------------------------------------------------
// Captures. Each returns the exact text of one fenced block.

const lines = (s) => s.replace(/\n+$/, "");
const memo = new Map();
const once = (k, f) => (memo.has(k) ? memo.get(k) : (memo.set(k, f()), memo.get(k)));

const northwindFiles = () => once("nw-files", () => {
  const out = path.join(SCRATCH, "nw-out");
  mkdirSync(out, { recursive: true });
  check(NORTHWIND, ["-q", "--fail-on", "high", "--sarif", "rm.sarif", "--report", "report.md", "--json", "risks.json", "--outputs", "outputs.txt"], { cwd: out, expect: 1 });
  scanner([NORTHWIND, "--out", "inventory.json", "--quiet"], { cwd: out, expect: 0 });
  return out;
});
const northwindMcp = () => once("nw-mcp", () => mcp(NORTHWIND, [
  { method: "initialize", params: { protocolVersion: "2025-11-25" } },
  tool("list_risks", { limit: 2 }),
  tool("get_risk", { risk_id: "rsk_376b8bb048" }),
  tool("get_impact", { risk_id: "rsk_ff7586146e" }),
  tool("check_upgrade", { subject: "runtime:node", version: "22" }),
  tool("check_upgrade", { subject: "runtime:node" }),
  tool("check_upgrade", { subject: "gpt-4o" }),
  tool("check_upgrade", { subject: "model:openai/gpt-4o-mini" }),
  tool("check_upgrade", { subject: "model:anthropic/claude-sonnet-4-5-20250929" }),
  { method: "prompts/get", params: { name: "plan_migration", arguments: { risk_id: "rsk_376b8bb048" } } },
  tool("get_risk", { risk_id: "rsk_123" }),
  tool("get_risk", { risk_id: "rsk_0000000000" }),
]));

const CAPTURES = {
  // getting started
  "demo-file": () => DEMO_FILE.trimEnd(),
  "demo-check": () => lines(check(demo(), [], { expect: 0 }).out),
  "demo-mcp-list": () => result(mcp(demo(), [tool("list_risks", {})]).byId[1]),

  // cli
  "check-help": () => lines(scanner(["check", "--help"], { expect: 0 }).out),
  "northwind-check": () => lines(check(NORTHWIND, [], { expect: 0 }).out),
  "northwind-fail-high": () => lines(check(NORTHWIND, ["--fail-on", "high", "--quiet"], { expect: 1 }).out),
  "northwind-outputs": () => lines(readFileSync(path.join(northwindFiles(), "outputs.txt"), "utf8")),
  "northwind-report": () => {
    const all = readFileSync(path.join(northwindFiles(), "report.md"), "utf8").split("\n");
    const end = all.findIndex((l) => l.startsWith("### 2."));
    return all.slice(0, end).join("\n").trimEnd();
  },
  "northwind-json-risk": () => {
    const m = JSON.parse(readFileSync(path.join(northwindFiles(), "risks.json"), "utf8"));
    return JSON.stringify(m.risks.find((r) => r.title.startsWith("PostgreSQL 14")), null, 2);
  },
  "northwind-sarif-count": () => {
    const s = JSON.parse(readFileSync(path.join(northwindFiles(), "rm.sarif"), "utf8")).runs[0];
    return `${s.tool.driver.rules.length} rules, ${s.results.length} results`;
  },
  "northwind-sarif-result": () => {
    const s = JSON.parse(readFileSync(path.join(northwindFiles(), "rm.sarif"), "utf8")).runs[0];
    return JSON.stringify(s.results.find((r) => r.properties.severity === "high" && r.message.text.startsWith("PostgreSQL")), null, 2);
  },
  "northwind-ahead": () => lines(check(NORTHWIND, ["--today", "2027-01-31", "--min-severity", "high"], { expect: 0 }).out),
  "usage-errors": () => [
    ["--fail-on", "bogus"], ["--min-severity", "none"], ["--today", "12/11/2026"], ["extra-dir"], ["--bogus"], ["--fail-on=high"], ["--json"],
  ].map((a) => lines(check(NORTHWIND, a, { expect: 2 }).err)).join("\n"),
  "runtime-errors": () => [
    lines(check("does-not-exist", [], { expect: 3 }).err),
    lines(check(NORTHWIND, ["--data", "/nope"], { expect: 3 }).err),
  ].join("\n"),
  "empty-repo": () => lines(check(repo("empty", { "index.js": `console.log("hello");\n` }), [], { expect: 0 }).out),
  "unknown-model-file": () => `const a = "gpt-4o-mini";\nconst b = "grok-99-test";`,
  "unknown-model": () => lines(check(repo("demo-unknown", { "src/a.ts": `const a = "gpt-4o-mini";\nconst b = "grok-99-test";\n` }), [], { expect: 0 }).out),
  "scan-help": () => lines(scanner(["--help"], { expect: 0 }).out),
  "scan-summary": () => {
    const out = path.join(SCRATCH, "scan-out");
    mkdirSync(out, { recursive: true });
    return lines(scanner([NORTHWIND, "--out", "inventory.json"], { cwd: out, expect: 0 }).err);
  },
  "inventory-node": () => {
    const inv = JSON.parse(readFileSync(path.join(northwindFiles(), "inventory.json"), "utf8"));
    return JSON.stringify(inv.upstreams.find((u) => u.id === "runtime:other/node"), null, 2);
  },

  // github action
  "recommended-workflow": () => RECOMMENDED_WORKFLOW.trimEnd(),
  "workflow-only": () => lines(check(repo("my-service", { ".github/workflows/realmonsters.yml": RECOMMENDED_WORKFLOW }), [], { expect: 0 }).out),

  // mcp
  "mcp-log": () => lines(northwindMcp().log),
  "mcp-list": () => result(northwindMcp().byId[2]),
  "mcp-get-risk": () => result(northwindMcp().byId[3]),
  "mcp-get-impact": () => result(northwindMcp().byId[4]),
  "mcp-upgrade-node22": () => result(northwindMcp().byId[5]),
  "mcp-upgrade-node": () => result(northwindMcp().byId[6]),
  "mcp-upgrade-unprefixed": () => result(northwindMcp().byId[7]),
  "mcp-upgrade-gpt4omini": () => result(northwindMcp().byId[8]),
  "mcp-upgrade-sonnet": () => result(northwindMcp().byId[9]),
  "mcp-prompt": () => northwindMcp().byId[10].result.messages[0].content.text,
  "mcp-errors": () => [11, 12].map((i) => northwindMcp().byId[i].result.content[0].text).join("\n"),

  // library
  "lib-counts-js": () => LIB_COUNTS_JS,
  // Run each snippet the way library.md tells the reader to: saved as a .mjs file, `node <file>` from the clone root
  // (whose package.json has "type": "module").
  "lib-counts": () => {
    const f = path.join(SCRATCH, "count.mjs");
    writeFileSync(f, LIB_COUNTS_JS);
    return lines(run("node", [f], { expect: 0 }).out);
  },
  "lib-upcoming-js": () => LIB_UPCOMING_JS,
  "lib-upcoming": () => {
    const f = path.join(SCRATCH, "upcoming.mjs");
    writeFileSync(f, LIB_UPCOMING_JS);
    return lines(run("node", [f, TODAY], { expect: 0 }).out);
  },
  "lib-mistral-py": () => LIB_MISTRAL_PY,
  "lib-mistral": () => {
    const f = path.join(SCRATCH, "mistral.py");
    writeFileSync(f, LIB_MISTRAL_PY);
    return lines(run("python3", ["-I", f, TODAY], { expect: 0 }).out);
  },
  "lib-entry": () => {
    const { entries } = JSON.parse(readFileSync(path.join(ROOT, "data/lifecycle/llm-models.json"), "utf8"));
    return JSON.stringify(entries.find((e) => e.upstream === "llm-model:openai/gpt-4o-mini-2024-07-18"), null, 2);
  },

  // how it works
  "clouds-files": () => Object.entries(CLOUD_FILES).map(([f, t]) => `// ${f}\n${t.trimEnd()}`).join("\n\n"),
  "clouds-check": () => lines(check(repo("multicloud", CLOUD_FILES), [], { expect: 0 }).out),

  // trust and security
  "perm-fetch": () => lines(run("node", ["--permission", "-e", `fetch("https://example.com").then(() => console.log("network ok"), (e) => console.log(e.cause?.code))`], { expect: 0 }).out),
  "perm-clone-ok": () => {
    builtFromSource();
    const d = demo(), out = path.join(SCRATCH, "perm-out");
    mkdirSync(out, { recursive: true });
    return lines(run("node", ["--permission", `--allow-fs-read=${ROOT}/*`, `--allow-fs-read=${d}/*`, `--allow-fs-write=${out}/*`,
      "packages/scan/dist/cli.js", "check", d, "--today", TODAY, "--json", path.join(out, "risks.json")], { expect: 0 }).out);
  },
  "perm-write-denied": () => {
    builtFromSource();
    const d = demo();
    return lines(run("node", ["--permission", `--allow-fs-read=${ROOT}/*`, `--allow-fs-read=${d}/*`,
      "packages/scan/dist/cli.js", "check", d, "--today", TODAY, "--quiet", "--report", path.join(SCRATCH, "denied.md")], { expect: 3 }).err);
  },
  "perm-crash": () => {
    builtFromSource();
    const d = demo();
    const r = run("node", ["--permission", `--allow-fs-read=${ROOT}/packages/scan/*`, `--allow-fs-read=${d}/*`, "packages/scan/dist/cli.js", "check", d], { expect: 1 });
    return r.err.split("\n").filter((l) => l.startsWith("Error:"))[0];
  },
  "secret-grep": () => lines(run("grep", ["-cE", "sk-ant|AKIA|ghp_", "inventory.json", "risks.json", "rm.sarif", "report.md"], { cwd: northwindFiles() }).out),
  "verify-imports-cmd": () => `PKG="$(npm root -g)/@realmonsters/scan"\n${VERIFY_IMPORTS}`,
  "verify-imports": () => builtFromSource() && lines(run("bash", ["-c", VERIFY_IMPORTS.replaceAll('"$PKG"/dist/*.js', "packages/scan/dist/*.js")], { expect: 0 }).out),
  "verify-fetch": () => builtFromSource() && lines(run("bash", ["-c", "cd packages/scan && grep -c 'fetch(' dist/*.js"]).out),
  "verify-imports-mcp": () => builtFromSource() && lines(run("bash", ["-c", VERIFY_IMPORTS.replaceAll('"$PKG"/dist/*.js', "packages/mcp/dist/*.js")], { expect: 0 }).out),

  // faq
  "self-scan": () => lines(check(ROOT, ["--min-severity", "high"], { expect: 0 }).out),
};

// ---------------------------------------------------------------------------

const BLOCK = /<!-- capture: ([a-z0-9-]+) -->\n```([a-z]*)\n(?:[\s\S]*?\n)??```(?=\n|$)/g;
let stale = 0, total = 0;
const unknown = [];
// docs/*.md, plus the landing pages outside docs/ (the root README and the npm READMEs), so a capture marker placed there
// is kept true by the same run and the same --check.
const LANDING = ["README.md", "packages/scan/README.md", "packages/mcp/README.md"];
const targets = [
  ...readdirSync(DOCS).filter((f) => f.endsWith(".md")).sort().map((f) => [f, path.join(DOCS, f)]),
  ...LANDING.map((f) => [`../${f}`, path.join(ROOT, f)]).filter(([, p]) => { try { readFileSync(p); return true; } catch { return false; } }),
];
for (const [f, file] of targets) {
  const before = readFileSync(file, "utf8");
  const after = before.replace(BLOCK, (_, name, lang) => {
    total++;
    const fn = CAPTURES[name];
    if (!fn) { unknown.push(`${f}: ${name}`); return _; }
    const text = fn();
    if (text.includes(SCRATCH) || text.includes(ROOT)) throw new Error(`${f}: capture ${name} contains a local path`);
    return `<!-- capture: ${name} -->\n\`\`\`${lang}\n${text}\n\`\`\``;
  });
  if (after !== before) {
    stale++;
    if (CHECK) console.log(`out of date: ${f}`);
    else { writeFileSync(file, after); console.log(`updated: ${f}`); }
  }
}
if (unknown.length) { console.error(`unknown captures:\n  ${unknown.join("\n  ")}`); process.exit(2); }
console.log(`${total} captured blocks as of ${TODAY}; ${stale} file${stale === 1 ? "" : "s"} ${CHECK ? "out of date" : "changed"}.`);
process.exit(CHECK && stale ? 1 : 0);
