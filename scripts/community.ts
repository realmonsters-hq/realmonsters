// Community checks collector (runs in the daily refresh-data workflow, before the refresh).
//
//   npx tsx scripts/community.ts [--repo realmonsters-hq/realmonsters] [--data data/lifecycle] [--community data/community]
//                                [--report community-report.md] [--today YYYY-MM-DD] [--exclude handle,...]
//
// 1. Reads new comments and issue bodies in the public repository with lines like
//      /confirm openai/whisper-1 https://platform.openai.com/docs/deprecations
//      /dispute openai/whisper-1 https://platform.openai.com/docs/deprecations The table now says March 3
//    from GitHub accounts at least 30 days old (no bots), checks each against the library (scripts/community-tiers.mjs),
//    and appends the accepted ones to data/community/checks.json.
// 2. Recomputes every contributor's tier (data/community/contributors.json) from those checks, merged data pull requests
//    and accepted reports (closed issues labeled "accepted").
// 3. Applies the checks to the library: promotions to "community" or "verified" (a Keeper), and dispute flags.
// Everything lands in the rolling data-refresh pull request; nothing is merged without the maintainer.
// GitHub comments are untrusted input: they are parsed by a strict pattern, never executed, and only their handle,
// time, link and the parsed fields are stored.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isoToday, type LifecycleEntry, type LifecycleFile } from "@realmonsters/core";
import { hostAllowed } from "../packages/match/src/gates.js";
// @ts-expect-error plain ESM module shared with the site build
import { contributors, decide, entryKey, fingerprint, parseCommands, rejectReason, RULES, HANDLE } from "./community-tiers.mjs";

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const repo = arg("--repo", "realmonsters-hq/realmonsters")!;
const dataDir = arg("--data", "data/lifecycle")!;
const comDir = arg("--community", "data/community")!;
const reportPath = arg("--report", "community-report.md")!;
const today = arg("--today", isoToday())!;
const exclude: string[] = (arg("--exclude", process.env.RM_MAINTAINERS ?? "") ?? "").split(",").map((s) => s.trim()).filter(Boolean);

interface Check { kind: "confirm" | "dispute"; key: string; by: string; at: string; ref: string; fp: string; url: string; reason?: string; resolved?: boolean }
interface Log { schema: "realmonsters.community-checks/0.1"; through: string; checks: Check[] }

const read = <T>(p: string, d: T): T => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
mkdirSync(comDir, { recursive: true });
const logPath = path.join(comDir, "checks.json"), keepersPath = path.join(comDir, "keepers.json"), peoplePath = path.join(comDir, "contributors.json");
const log = read<Log>(logPath, { schema: "realmonsters.community-checks/0.1", through: "2026-12-01T00:00:00Z", checks: [] });
// keepers.json: "keepers" are invited by the maintainer (tier 3). Maintainers come from --exclude or RM_MAINTAINERS
// (set in the private workflow) and are left off the board and the tiers.
const roles = read<{ keepers: string[] }>(keepersPath, { keepers: [] });
const keepers: string[] = (roles.keepers ?? []).filter((h) => HANDLE.test(h));

const names = readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort();
const files = new Map<string, LifecycleFile>(names.map((f) => [f, JSON.parse(readFileSync(path.join(dataDir, f), "utf8"))]));
const byKey = new Map<string, LifecycleEntry[]>();
for (const doc of files.values()) for (const e of doc.entries) byKey.set(entryKey(e), [...(byKey.get(entryKey(e)) ?? []), e]);

const gh = (p: string): unknown => JSON.parse(execFileSync("gh", ["api", "--paginate", "--slurp", p], { encoding: "utf8", maxBuffer: 128 << 20 })).flat();
const report: string[] = ["## Community checks", ""];
if (!exclude.length) report.push("Note: no maintainers given (--exclude or RM_MAINTAINERS), so nobody is left off the board.", "");
let reachable = true;
type Item = { body?: string; user?: { login?: string; type?: string }; created_at: string; html_url: string; pull_request?: unknown };
let items: Item[] = [];
try {
  const comments = gh(`repos/${repo}/issues/comments?since=${encodeURIComponent(log.through)}&per_page=100`) as Item[];
  const issues = (gh(`repos/${repo}/issues?state=all&since=${encodeURIComponent(log.through)}&per_page=100`) as Item[]).filter((i) => !i.pull_request);
  items = [...issues, ...comments].filter((i) => i.created_at > log.through);
} catch (err) {
  reachable = false;
  report.push(`Skipped: ${repo} is not reachable with this token (${String((err as Error).message).split("\n")[0].slice(0, 160)}).`, "");
}

// ---------- 1. new commands ----------
const ageCache = new Map<string, number>();
const accountDays = (h: string): number => {
  if (!ageCache.has(h)) {
    try { const u = JSON.parse(execFileSync("gh", ["api", `users/${h}`], { encoding: "utf8" })) as { created_at: string }; ageCache.set(h, Math.floor((Date.parse(today) - Date.parse(u.created_at)) / 864e5)); }
    catch { ageCache.set(h, -1); }
  }
  return ageCache.get(h)!;
};
const seen = new Set(log.checks.map((c) => `${c.ref}|${c.key}`));
const accepted: Check[] = [], rejected: { ref: string; by: string; line: string; why: string }[] = [];
let through = log.through;
for (const it of items.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
  if (it.created_at > through) through = it.created_at;
  const by = it.user?.login ?? "";
  const cmds = parseCommands(it.body);
  if (!cmds.length) continue;
  if (!HANDLE.test(by) || it.user?.type === "Bot" || /\[bot\]$/.test(by)) continue;
  const days = accountDays(by);
  for (const cmd of cmds) {
    const line = `/${cmd.kind} ${cmd.key}`;
    if (seen.has(`${it.html_url}|${cmd.key}`)) continue;
    if (days < RULES.minAccountDays) { rejected.push({ ref: it.html_url, by, line, why: `GitHub accounts must be at least ${RULES.minAccountDays} days old` }); continue; }
    const found = byKey.get(cmd.key) ?? [];
    if (found.length > 1) { rejected.push({ ref: it.html_url, by, line, why: "that name matches more than one entry; add @cycle" }); continue; }
    const e = found[0];
    const why = rejectReason(cmd, e, { hostAllowed: (x: LifecycleEntry, url: string) => hostAllowed({ upstream: x.upstream, source: { ...x.source, url } }) });
    if (why) { rejected.push({ ref: it.html_url, by, line, why }); continue; }
    const check: Check = { kind: cmd.kind, key: cmd.key, by, at: it.created_at.slice(0, 10), ref: it.html_url, fp: fingerprint(e), url: cmd.url, ...(cmd.reason ? { reason: cmd.reason.slice(0, 300) } : {}) };
    accepted.push(check);
    seen.add(`${it.html_url}|${cmd.key}`);
  }
}
log.checks.push(...accepted);
log.through = through;

// ---------- 2. tiers ----------
// Fall back to the last recorded counts when GitHub is not reachable, so a bad run never demotes anyone.
const prev = read<{ contributors: { handle: string; fixes: number; reports: number }[] }>(peoplePath, { contributors: [] }).contributors;
let fixes: Record<string, number> = Object.fromEntries(prev.map((c) => [c.handle, c.fixes]));
let reports: Record<string, number> = Object.fromEntries(prev.map((c) => [c.handle, c.reports]));
if (reachable) {
  try {
    const f2: Record<string, number> = {}, r2: Record<string, number> = {};
    const prs = JSON.parse(execFileSync("gh", ["pr", "list", "-R", repo, "--state", "merged", "--limit", "1000", "--json", "author,files"], { encoding: "utf8", maxBuffer: 128 << 20 })) as { author?: { login?: string; is_bot?: boolean }; files?: { path: string }[] }[];
    for (const pr of prs) if (pr.author?.login && !pr.author.is_bot && (pr.files ?? []).some((f) => f.path.startsWith("data/lifecycle/"))) f2[pr.author.login] = (f2[pr.author.login] ?? 0) + 1;
    const acc = JSON.parse(execFileSync("gh", ["issue", "list", "-R", repo, "--state", "closed", "--label", "accepted", "--limit", "1000", "--json", "author"], { encoding: "utf8", maxBuffer: 64 << 20 })) as { author?: { login?: string; is_bot?: boolean } }[];
    for (const i of acc) if (i.author?.login && !i.author.is_bot) r2[i.author.login] = (r2[i.author.login] ?? 0) + 1;
    fixes = f2; reports = r2;
  } catch (err) { report.push(`Contributor counts kept from the last run: ${String((err as Error).message).split("\n")[0].slice(0, 160)}`, ""); }
}
const people = contributors({ checks: log.checks.filter((c) => !c.resolved), fixes, reports, keepers, exclude });
const tiers = new Map<string, number>(people.map((p: { handle: string; tier: number }) => [p.handle.toLowerCase(), p.tier]));

// ---------- 3. apply ----------
const changes: string[] = [];
for (const [name, doc] of files) {
  let touched = false;
  for (const e of doc.entries) {
    const next = decide(e, log.checks, tiers, today);
    if (!next) continue;
    const from = e.verification?.state, k = entryKey(e);
    e.verification = next;
    touched = true;
    changes.push(next.state !== from ? `- \`${k}\`: ${from} → **${next.state}**${next.confirmedBy ? ` (confirmed by ${next.confirmedBy.map((h: string) => `@${h}`).join(", ")})` : next.by ? ` (@${next.by})` : ""}`
      : next.disputed ? `- \`${k}\`: **disputed** ([comment](${next.disputed.ref}))` : `- \`${k}\`: dispute cleared`);
  }
  if (touched) { doc.updatedAt = today > doc.updatedAt ? today : doc.updatedAt; writeFileSync(path.join(dataDir, name), JSON.stringify(doc, null, 2) + "\n"); }
}
if (accepted.length || through !== read<Log>(logPath, log).through || !existsSync(logPath)) writeFileSync(logPath, JSON.stringify(log, null, 2) + "\n");
// Rewrite only on a real change, so a quiet day leaves no diff (and no pull request).
const sortedPeople = people.sort((a: { handle: string }, b: { handle: string }) => a.handle.localeCompare(b.handle));
const prevPeople = read<{ contributors?: unknown[] }>(peoplePath, {}).contributors;
if (JSON.stringify(prevPeople) !== JSON.stringify(sortedPeople)) writeFileSync(peoplePath, JSON.stringify({ schema: "realmonsters.contributors/0.1", updatedAt: today, contributors: sortedPeople }, null, 2) + "\n");

report.push(`${accepted.length} new check(s) recorded, ${rejected.length} rejected. ${people.length} contributor(s) with a tier.`, "");
if (changes.length) report.push("**Library changes from checks** (review before merging):", "", ...changes, "");
if (accepted.length) report.push("**Recorded:**", "", ...accepted.map((c) => `- @${c.by} ${c.kind} \`${c.key}\` ([comment](${c.ref}))${c.reason ? `: ${c.reason.replace(/[`*_<>[\]]/g, "")}` : ""}`), "");
if (rejected.length) report.push("**Not recorded** (reply on the comment so the contributor knows why):", "", ...rejected.map((r) => `- @${r.by} \`${r.line}\` ([comment](${r.ref})): ${r.why}`), "");
writeFileSync(reportPath, report.join("\n") + "\n");
if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `community_changes=${changes.length > 0 || rejected.length > 0}\n`, { flag: "a" });
console.log(report.join("\n"));
