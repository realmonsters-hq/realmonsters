#!/usr/bin/env node
// Security gate: nothing is installed on a design partner's machine until this passes and
// SECURITY-GATE.md is signed off. Run: `npm run security-gate`. Exit 0 only if every required check passes.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
// Private layout: the code lives in product/ inside the repository. Public layout: the code is the repository root.
const REPO = existsSync(path.join(ROOT, ".git")) ? ROOT : path.resolve(ROOT, "..");
const SCAN = path.join(ROOT, "packages/scan");
const TMP = realpathSync(mkdtempSync(path.join(os.tmpdir(), "rm-gate-")));
const results = [];
const record = (id, name, status, detail = "") => { results.push({ id, name, status, detail }); console.log(`${status.padEnd(7)} ${id} ${name}${detail ? " — " + detail : ""}`); };
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
const has = (bin) => run("sh", ["-c", `command -v ${bin}`]).status === 0;

// G1 tests (redaction corpus, hostile repo, parsers, lifecycle data)
{
  const r = run("npx", ["vitest", "run", "--reporter=dot"]);
  const m = /Tests\s+(\d+) passed(?: \((\d+)\))?/.exec(r.stdout + r.stderr);
  record("G1", "test suite (incl. redaction corpus + hostile repo)", r.status === 0 ? "PASS" : "FAIL", m ? `${m[1]} passed` : "see output");
}
// G2 type check
{
  const r = run("npx", ["tsc", "-p", "."]);
  record("G2", "type check (strict)", r.status === 0 ? "PASS" : "FAIL", r.status === 0 ? "" : r.stdout.split("\n").slice(0, 3).join(" | "));
}
// G3 build
{
  const r = run("node", ["build.mjs"], { cwd: SCAN });
  record("G3", "bundle builds", r.status === 0 ? "PASS" : "FAIL");
}
// G4 static check: no network or process modules in the shipped bundle
{
  const files = readdirSync(path.join(SCAN, "dist")).filter((f) => f.endsWith(".js"));
  const bad = [];
  const RE = /(?:from\s*["']|require\(\s*["']|import\(\s*["'])(?:node:)?(http|https|http2|net|tls|dns|dgram|child_process|cluster|worker_threads|undici)["']|\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b/g;
  for (const f of files) for (const m of readFileSync(path.join(SCAN, "dist", f), "utf8").matchAll(RE)) bad.push(`${f}: ${m[0]}`);
  record("G4", "no network/process modules in bundle", bad.length ? "FAIL" : "PASS", bad.slice(0, 3).join("; "));
}
// G5 runtime proof: run under Node's permission model (no --allow-net, no --allow-child-process, one writable file)
{
  const out = path.join(TMP, "inv.json");
  const r = run(process.execPath, ["--permission", `--allow-fs-read=${ROOT}/*`, `--allow-fs-write=${out}`, path.join(SCAN, "dist/cli.js"), path.join(ROOT, "fixtures/northwind"), "--out", out, "--quiet"]);
  const ok = r.status === 0 && existsSync(out) && JSON.parse(readFileSync(out, "utf8")).upstreams.length > 0;
  record("G5", "runs under --permission with no network, no child processes, one writable file", ok ? "PASS" : "FAIL", ok ? "" : (r.stderr || "").split("\n").slice(-3).join(" | "));
}
// G6 output check on our own repo (dogfood) and on the fixture: allow-listed strings only, no absolute paths, no secret shapes
{
  const out = path.join(TMP, "dogfood.json");
  const r = run(process.execPath, [path.join(SCAN, "dist/cli.js"), REPO, "--out", out, "--quiet"]);
  let detail = "", ok = r.status === 0;
  if (ok) {
    const inv = JSON.parse(readFileSync(out, "utf8"));
    const SAFE = /^[A-Za-z0-9@._/:^~<>=!*+,| -]{1,120}$/;
    const SECRET = /AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{20,}|sk-ant-|sk-proj-|[rs]k_live_|xox[abprs]-|-----BEGIN|eyJ[A-Za-z0-9_-]{10,}\./;
    const json = JSON.stringify(inv);
    const bad = [];
    for (const u of inv.upstreams) for (const s of [u.name, u.version, ...(u.versions ?? []), ...u.evidence.flatMap((e) => [e.token, e.version, e.file]), ...u.callSites.flatMap((c) => [c.symbol, c.file])]) {
      if (s !== undefined && !SAFE.test(s)) bad.push(s);
    }
    if (json.includes(os.homedir()) || /\/Users\/|\/home\/|[A-Z]:\\\\/.test(json)) bad.push("absolute path");
    if (SECRET.test(json)) bad.push("secret-shaped string");
    ok = bad.length === 0;
    detail = ok ? `${inv.upstreams.length} upstreams, ${inv.stats.redactions} redactions, ${inv.stats.hostsWithheld} hosts withheld` : bad.slice(0, 3).join("; ");
  }
  record("G6", "dogfood scan of this repo: output passes allow-list", ok ? "PASS" : "FAIL", detail);
}
// G7 dependency audit (runtime deps)
{
  const r = run("npm", ["audit", "--omit=dev", "--audit-level=high", "--json"]);
  let detail = "", status = "FAIL";
  try { const j = JSON.parse(r.stdout); const v = j.metadata?.vulnerabilities ?? {}; detail = `high ${v.high ?? 0}, critical ${v.critical ?? 0}, moderate ${v.moderate ?? 0}`; status = (v.high ?? 0) + (v.critical ?? 0) === 0 ? "PASS" : "FAIL"; } catch { detail = "npm audit unavailable (offline?)"; status = "FAIL"; }
  record("G7", "npm audit, runtime deps, no high/critical", status, detail);
}
// G8 dependency budget
{
  const r = run("npm", ["ls", "--omit=dev", "--all", "--parseable", "-w", "@realmonsters/scan"]);
  const deps = r.stdout.split("\n").filter((l) => l.includes("node_modules")).length;
  record("G8", "runtime dependency budget (< 10)", deps < 10 ? "PASS" : "FAIL", `${deps} installed runtime packages`);
}
// G9 SBOM
{
  mkdirSync(path.join(ROOT, "sbom"), { recursive: true });
  const r = run("npm", ["sbom", "--sbom-format", "cyclonedx", "--omit=dev", "-w", "@realmonsters/scan"]);
  if (r.status === 0) writeFileSync(path.join(ROOT, "sbom/scan.cdx.json"), r.stdout);
  record("G9", "CycloneDX SBOM generated", r.status === 0 ? "PASS" : "FAIL", r.status === 0 ? "sbom/scan.cdx.json" : (r.stderr || "").split("\n")[0]);
}
// G10 tarball: contents allow-list, sha256, install-from-tarball and run under plain node
let tarball = "", sha = "";
{
  const r = run("npm", ["pack", "-w", "@realmonsters/scan", "--pack-destination", TMP, "--json"]);
  let ok = r.status === 0, detail = "";
  if (ok) {
    const info = JSON.parse(r.stdout)[0];
    tarball = path.join(TMP, info.filename);
    sha = createHash("sha256").update(readFileSync(tarball)).digest("hex");
    const files = info.files.map((f) => f.path);
    const unexpected = files.filter((f) => !/^(dist\/[\w.-]+\.js|dist\/data\/lifecycle\/[\w.-]+\.json|package\.json|README\.md|LICENSE)$/.test(f));
    if (unexpected.length) { ok = false; detail = `unexpected files: ${unexpected.join(", ")}`; }
    else {
      const app = path.join(TMP, "app"); mkdirSync(app);
      writeFileSync(path.join(app, "package.json"), "{}");
      const inst = run("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline", tarball], { cwd: app });
      const bin = path.join(app, "node_modules/.bin/realmonsters-scan");
      const ran = inst.status === 0 ? run(bin, [path.join(ROOT, "fixtures/northwind"), "--quiet"], { cwd: app }) : inst;
      // `realmonsters check` from the tarball: bundled data, no --data, plain node.
      const checkBin = path.join(app, "node_modules/.bin/realmonsters");
      const chk = ran.status === 0 ? run(checkBin, ["check", path.join(ROOT, "fixtures/northwind"), "--quiet"], { cwd: app }) : ran;
      ok = ran.status === 0 && ran.stdout.includes('"realmonsters.inventory/0.1"') && chk.status === 0 && /upstream risks?:/.test(chk.stdout);
      detail = ok ? `${files.length} files, sha256 ${sha.slice(0, 16)}…; check runs from tarball` : `install/run failed: ${((chk.stderr || ran.stderr) || "").split("\n").slice(-2).join(" | ")}`;
    }
  }
  record("G10", "tarball contents allow-listed; installs and runs from tarball (scan and check)", ok ? "PASS" : "FAIL", detail);
}
// G14–G17 the local MCP server (@realmonsters/mcp), same standard as the scanner.
const MCP = path.join(ROOT, "packages/mcp");
{
  const b = run("node", ["build.mjs"], { cwd: MCP });
  const bad = [];
  const RE = /(?:from\s*["']|require\(\s*["']|import\(\s*["'])(?:node:)?(http|https|http2|net|tls|dns|dgram|child_process|cluster|worker_threads|undici)["']|\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\bwriteFile|\bappendFile|\bcreateWriteStream|\bunlink|\brmSync\b|\bmkdir/g;
  if (b.status === 0) for (const m of readFileSync(path.join(MCP, "dist/server.js"), "utf8").matchAll(RE)) bad.push(m[0]);
  record("G14", "MCP: bundle builds; no network, process or file-write APIs", b.status === 0 && !bad.length ? "PASS" : "FAIL", bad.slice(0, 4).join("; "));
}
const mcpSession = (serverJs, extraRead = []) => {
  const lines = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "gate", version: "0" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_risks", arguments: { limit: 3 } } },
  ].map((m) => JSON.stringify(m)).join("\n") + "\n";
  const r = spawnSync(process.execPath, ["--permission", `--allow-fs-read=${ROOT}/*`, ...extraRead.map((d) => `--allow-fs-read=${d}/*`), serverJs, "--repo", path.join(ROOT, "fixtures/northwind"), "--today", "2026-11-08"], { input: lines, encoding: "utf8", timeout: 60000 });
  try {
    const out = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    const tools = out[1].result.tools;
    return { ok: out[0].result.serverInfo.name === "realmonsters" && tools.length === 4 && tools.every((t) => t.annotations.readOnlyHint) && out[2].result.structuredContent.risks.length > 0, detail: `${tools.length} read-only tools; top risk: ${out[2].result.structuredContent.risks[0].title}` };
  } catch { return { ok: false, detail: (r.stderr || "").split("\n").slice(-2).join(" | ") }; }
};
{
  const res = mcpSession(path.join(MCP, "dist/server.js"));
  record("G15", "MCP: serves under --permission (no network, no child processes, no writes)", res.ok ? "PASS" : "FAIL", res.detail);
}
{
  const r = run("npm", ["ls", "--omit=dev", "--all", "--parseable", "-w", "@realmonsters/mcp"]);
  const deps = r.stdout.split("\n").filter((l) => l.includes("node_modules")).length;
  record("G16", "MCP: runtime dependency budget (< 10)", deps < 10 ? "PASS" : "FAIL", `${deps} installed runtime packages`);
}
let mcpTarball = "", mcpSha = "";
{
  const r = run("npm", ["pack", "-w", "@realmonsters/mcp", "--pack-destination", TMP, "--json"]);
  let ok = r.status === 0, detail = "";
  if (ok) {
    const info = JSON.parse(r.stdout)[0];
    mcpTarball = path.join(TMP, info.filename);
    mcpSha = createHash("sha256").update(readFileSync(mcpTarball)).digest("hex");
    const files = info.files.map((f) => f.path);
    const unexpected = files.filter((f) => !/^(dist\/server\.js|dist\/data\/lifecycle\/[\w-]+\.json|package\.json|README\.md|LICENSE)$/.test(f));
    if (unexpected.length) { ok = false; detail = `unexpected files: ${unexpected.join(", ")}`; }
    else {
      const app = path.join(TMP, "mcpapp"); mkdirSync(app);
      writeFileSync(path.join(app, "package.json"), "{}");
      const inst = run("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline", mcpTarball], { cwd: app });
      const res = inst.status === 0 ? mcpSession(path.join(app, "node_modules/@realmonsters/mcp/dist/server.js"), [app]) : { ok: false, detail: "install failed" };
      ok = res.ok; detail = ok ? `${files.length} files, sha256 ${mcpSha.slice(0, 16)}…` : res.detail;
    }
  }
  record("G17", "MCP: tarball allow-listed; installs and serves from tarball under --permission", ok ? "PASS" : "FAIL", detail);
}

// G18–G22 cover the paused hosted service. They live in the private repository only (security-gate-hosted.mjs);
// without that file they are reported as SKIP.
const hostedGate = path.join(ROOT, "scripts/security-gate-hosted.mjs");
if (existsSync(hostedGate)) await (await import(pathToFileURL(hostedGate).href)).default({ ROOT, REPO, TMP, run, record });
else for (const [id, name] of [["G18", "Server bundle"], ["G19", "Server tests"], ["G20", "Server logs"], ["G21", "Partner workflow"], ["G22", "App scan job"]]) record(id, name, "SKIP", "paused hosted service is not in this repository");

// G11–G13 external scanners (required). Missing tool = FAIL with install hint.
const external = [
  ["G11", "secret scan of repo (gitleaks)", "gitleaks", ["detect", "--source", REPO, "--no-banner", "--redact", "--exit-code", "1", "--config", path.join(ROOT, "scripts/gitleaks.toml")]],
  // History alone misses files not yet committed (fixtures added before a commit slipped through once); scan the tree too.
  ["G11b", "secret scan of working tree (gitleaks, uncommitted files included)", "gitleaks", ["dir", REPO, "--no-banner", "--redact", "--exit-code", "1", "--config", path.join(ROOT, "scripts/gitleaks.toml")]],
  ["G12", "SAST (semgrep p/typescript p/nodejs, ERROR severity)", "semgrep", ["scan", "--config", "p/typescript", "--config", "p/nodejs", "--severity", "ERROR", "--error", "--quiet", path.join(ROOT, "packages")]],
  ["G13", "vulnerability scan of lockfile (osv-scanner)", "osv-scanner", ["scan", "--lockfile", path.join(ROOT, "package-lock.json")]],
];
// Tools may live outside PATH (semgrep is installed into a private venv on macOS where brew cannot build it).
const resolveBin = (bin) => {
  if (has(bin)) return bin;
  const venv = path.join(os.homedir(), ".local/share", `${bin}-venv`, "bin", bin);
  return existsSync(venv) ? venv : null;
};
for (const [id, name, bin, args] of external) {
  const exe = resolveBin(bin);
  if (!exe) { record(id, name, "MISSING", bin === "semgrep" ? "install: python3 -m venv ~/.local/share/semgrep-venv && ~/.local/share/semgrep-venv/bin/pip install semgrep" : `install: brew install ${bin}`); continue; }
  const r = run(exe, args);
  record(id, name, r.status === 0 ? "PASS" : "FAIL", r.status === 0 ? "" : (r.stdout + r.stderr).split("\n").filter(Boolean).slice(-2).join(" | "));
}

// Report into SECURITY-GATE.md between markers; keep the human-written sections.
const gateFile = path.join(ROOT, "SECURITY-GATE.md");
const passed = results.every((r) => r.status === "PASS" || r.status === "SKIP");
const stamp = new Date().toISOString();
let commit = "unknown";
try { commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim(); } catch {}
const block = [
  "<!-- gate:auto:start -->",
  `**Last run:** ${stamp} · commit \`${commit}\` · node ${process.version} · **${passed ? "ALL CHECKS PASS" : "GATE NOT PASSED"}**`,
  "",
  "| ID | Check | Result | Detail |",
  "|---|---|---|---|",
  ...results.map((r) => `| ${r.id} | ${r.name} | ${r.status} | ${r.detail.replace(/\|/g, "/")} |`),
  "",
  tarball ? `Tarball \`${path.basename(tarball)}\` sha256 \`${sha}\` (rebuilt each run; the hash given to the design partner is the one from the signed-off run).` : "",
  mcpTarball ? `Tarball \`${path.basename(mcpTarball)}\` sha256 \`${mcpSha}\`.` : "",
  "<!-- gate:auto:end -->",
].join("\n");
// The sign-off record (SECURITY-GATE.md) is a private release document; without it (public CI) only the checks count.
const hasRecord = existsSync(gateFile);
if (hasRecord) {
  const prev = readFileSync(gateFile, "utf8");
  writeFileSync(gateFile, prev.includes("<!-- gate:auto:start -->") ? prev.replace(/<!-- gate:auto:start -->[\s\S]*<!-- gate:auto:end -->/, block) : prev + "\n" + block + "\n");
}
const signed = !hasRecord || /^Signed off by: (?!_)\S.+$/m.test(readFileSync(gateFile, "utf8"));
console.log(`\n${passed ? "All automated checks pass." : "Gate NOT passed."}${hasRecord ? ` Sign-off ${signed ? "present" : "MISSING"} in SECURITY-GATE.md.` : ""}`);
rmSync(TMP, { recursive: true, force: true });
process.exit(passed && signed ? 0 : 1);
