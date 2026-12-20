// Matcher: change items (global) x inventory + installs (tenant) -> risks.
// Severity follows Plan v1.0 §4.3, computed per tenant per asset:
//   Critical  confirmed usage; a retirement (stops working) is past or within 14 days (Plan v1.0 §4.3)
//   High      confirmed usage; deadline within 90 days, already past end of life, or security
//   Medium    breaking change you are on, deadline more than 90 days out or undated
//   Low       deprecation / EOL with a far deadline, upgrade-path breaking changes, or usage we cannot confirm
//   Info      previews and anything else worth knowing
// Declared-but-unused packages drop one level; unknown usage is capped at Low. References found only in tests,
// fixtures, docs, examples or evals drop one level and are capped at Medium.
// Verification (19 §4.7): verified items are served in full; machine items are capped at Low and labelled; stale items
// keep serving for STALE_GRACE_DAYS then are withheld, unless their deadline has passed; candidate and retracted never.
// One risk per change item: every matched subject is listed on it, so its rsk_ id does not depend on subject order.
import { createHash } from "node:crypto";
import type { CallSite, ChangeItem, Inventory, MatchResult, Risk, Severity, Usage } from "@realmonsters/core";
import { SEVERITY_LABEL, SERVED_STATES, STALE_GRACE_DAYS, isVendorDate, subjectId } from "@realmonsters/core";
import { daysBetween, olderThanCycle, onCycle } from "./versions.js";

/** A self-hosted install (for example a server you run for a customer). Versions are what actually runs there. */
export interface Install { name: string; owner?: string; runtimes: Record<string, string> }

interface Subject {
  id: string;
  kind: string;
  locations: { file: string; line: number; version?: string; install?: string }[];
  callSites: CallSite[];
}

// reposPrefixed: file paths start with a repository directory (several repositories merged into one inventory), so the first segment is not a path hint.
export interface MatchOptions { tenant: string; today: string; includeUnverified?: boolean; reposPrefixed?: boolean }

function subjects(inv: Inventory, installs: Install[]): Map<string, Subject> {
  const map = new Map<string, Subject>();
  const get = (id: string, kind: string) => {
    let s = map.get(id);
    if (!s) { s = { id, kind, locations: [], callSites: [] }; map.set(id, s); }
    return s;
  };
  for (const u of inv.upstreams) {
    const s = get(subjectId(u), u.kind);
    for (const e of u.evidence) s.locations.push({ file: e.file, line: e.line, ...(e.version ? { version: e.version } : {}) });
    s.callSites.push(...u.callSites);
  }
  for (const ins of installs) {
    for (const [rt, version] of Object.entries(ins.runtimes)) {
      get(`runtime:${rt}`, "runtime").locations.push({ file: `install:${ins.name}`, line: 0, version, install: ins.name });
    }
  }
  return map;
}

function matchesPattern(pattern: string, id: string): boolean {
  return pattern.endsWith("*") ? id.startsWith(pattern.slice(0, -1)) : id === pattern;
}

/** How specific a pattern is: an exact id beats any wildcard, a longer prefix beats a shorter one. */
const specificity = (pattern: string) => (pattern.endsWith("*") ? pattern.length - 1 : Number.MAX_SAFE_INTEGER);

/**
 * Model families nest (gpt-4o* also covers gpt-4o-mini, which has its own dates), so for a model id only the most
 * specific matching change items apply. Several items with equally specific patterns all apply.
 */
function bestModelSpecificity(changes: ChangeItem[], subjectIds: Iterable<string>): Map<string, number> {
  const best = new Map<string, number>();
  for (const id of subjectIds) {
    if (!id.startsWith("model:")) continue;
    for (const c of changes) if (matchesPattern(c.subject, id)) best.set(id, Math.max(best.get(id) ?? -1, specificity(c.subject)));
  }
  return best;
}

/** Paths where a model ID or image name is usually a string under test or in prose, not what production runs. */
const NON_PRODUCTION = /(^|\/)(tests?|__tests__|specs?|fixtures?|__fixtures__|__mocks__|mocks?|testdata|docs?|examples?|samples?|evals?|benchmarks?)(\/|$)|\.(test|spec)\.[cm]?[jt]sx?$|(_test|_spec)\.(py|go|rb)$|(^|\/)test_[^/]+\.py$|\.(md|mdx|rst|txt|ipynb)$/i;
export const isNonProductionPath = (file: string, reposPrefixed = false) => NON_PRODUCTION.test(reposPrefixed ? file.replace(/^[^/]*\//, "") : file);

/** Platform-wide wildcards ("action:*") match everything of a kind; we cannot tell which items are affected. */
const isBroadWildcard = (pattern: string) => /^[a-z]+:\*$/.test(pattern);

function usageOf(s: Subject, c: ChangeItem, locs: Subject["locations"], reposPrefixed = false): { usage: Usage; note?: string } {
  if (isBroadWildcard(c.subject)) return { usage: "unknown", note: "we cannot yet tell which of your workflows or actions are affected" };
  if (s.kind === "package") return s.callSites.length ? { usage: "confirmed" } : { usage: "declared", note: "declared in a manifest but no import found" };
  // Calling a vendor API host does not tell us which endpoint or API version is used.
  if (s.kind === "api-host" && c.appliesTo === "subject") return { usage: "unknown", note: "we see the API host in your code but cannot tell which endpoint or API version you use" };
  if (!locs.length) return { usage: "unknown" };
  // Judge only the references this change applies to (e.g. the Node 20 lines, not the Node 24 ones).
  if (locs.every((l) => !l.install && isNonProductionPath(l.file, reposPrefixed))) return { usage: "declared", note: "only found in tests, fixtures, docs or examples" };
  return { usage: "confirmed" };
}

const inDays = (n: number) => `in ${n} day${n === 1 ? "" : "s"}`;

function severityOf(c: ChangeItem, usage: Usage, days: number | undefined, nonProduction = false): { level: 1 | 2 | 3 | 4 | 5; why: string } {
  // Only a stated retirement (shutdown) date, or a line already retired, makes this a retirement. A deprecation date
  // is not a shutdown: calls keep working after it (N11). Items built before deadlineKind existed fall back to the title.
  const retirement = c.deadlineKind ? c.deadlineKind === "retirement" || c.status === "retired"
    : c.status === "retired" || /retire|removed|shut/i.test(c.title);
  const past = days !== undefined && days <= 0;
  let level: number, why: string;
  // Dates the vendor has not committed to (no-earlier-than, earliest Region, an alias's snapshot) and reroutes (nothing
  // errors) are capped at High and never say "calls fail" (N2, N3, N5, N6).
  const soft = retirement && days !== undefined && (!isVendorDate(c.dateBasis) || c.onRetirement === "redirects");
  if (soft && c.status !== "preview") {
    const to = c.replacement ? ` to ${c.replacement}` : "";
    if (c.onRetirement === "redirects") {
      why = past ? `since ${c.deadline} these calls are answered by ${c.replacement ?? "another model"}; output and cost changed` : `will be rerouted${to} ${inDays(days!)}; calls keep working, output and cost change`;
      level = past || days! <= 90 ? 4 : days! <= 180 ? 3 : 2;
    } else if (c.dateBasis === "earliest-possible") {
      why = past ? `earliest possible retirement date passed on ${c.deadline}; the vendor may retire it at any time` : `could retire in as few as ${days} day${days === 1 ? "" : "s"} (the vendor's earliest possible date)`;
      level = past || days! <= 90 ? 4 : days! <= 180 ? 3 : 2;
    } else if (c.dateBasis === "earliest-region") {
      why = past ? `retired in at least one Region since ${c.deadline}; check your Region's date` : `retires from ${c.deadline} in the earliest Region (${inDays(days!)})`;
      level = past || days! <= 90 ? 4 : days! <= 180 ? 3 : 2;
    } else {
      why = past ? `the snapshot this alias points to retired on ${c.deadline} (inferred; the vendor gives no date for the alias)` : `the snapshot this alias points to retires ${inDays(days!)} (inferred; the vendor gives no date for the alias)`;
      level = past || days! <= 90 ? 4 : days! <= 180 ? 3 : 2;
    }
  }
  else if (c.status === "preview") { level = 1; why = "preview release; nothing to do yet"; }
  else if (c.deadlineKind === "deprecation" && c.status !== "retired" && past && c.type !== "security") { level = 2; why = `deprecated since ${c.deadline}; no shutdown date announced yet`; }
  // An upcoming deprecation date is not a shutdown either (N11): Medium when it is close, never High.
  else if (c.deadlineKind === "deprecation" && c.status !== "retired" && days !== undefined && c.type !== "security" && c.type !== "breaking") { level = days <= 90 ? 3 : 2; why = `deprecated ${inDays(days)}; calls keep working after that date unless the vendor announces a shutdown`; }
  else if (c.type === "security") { level = past || (days !== undefined && days <= 30) ? 5 : 4; why = "security change"; }
  else if (retirement && days !== undefined && days <= 14) {
    level = 5;
    why = !past ? `retires ${inDays(days)}` : c.onRetirement === "fails" ? "retired: calls to it fail"
      : `retired on ${c.deadline}; the vendor does not say whether calls fail or are rerouted`;
  }
  else if (retirement && days !== undefined && days <= 90) { level = 4; why = `retires ${inDays(days)}`; }
  else if (retirement && days !== undefined && days <= 180 && c.subject.startsWith("model:")) { level = 3; why = `retires ${inDays(days)}`; } // N9: model migrations take time
  else if (days !== undefined && days <= 0) { level = 4; why = "past end of life: no more fixes, including security"; }
  else if (days !== undefined && days <= 90) { level = 4; why = `deadline ${inDays(days)}`; }
  else if (c.status === "eol" && days === undefined) { level = 4; why = "already past end of life"; }
  else if (c.appliesTo === "older-cycles") { level = 2; why = "breaking changes in the next major when you upgrade"; }
  else if (c.type === "breaking") { level = 3; why = days !== undefined ? `breaking change, deadline ${inDays(days)}` : "breaking change on the version you use"; }
  else if (c.type === "behavioral") { level = 2; why = "behavior change on the version you use"; }
  else { level = 2; why = days !== undefined ? `${c.type === "eol" ? "end of life" : "deprecation"} ${inDays(days)}` : c.type === "eol" ? "end of life announced" : "deprecated"; }
  if (usage === "declared" && level > 1) { level -= 1; why += nonProduction ? "; only found in tests, fixtures, docs or examples, so one level lower" : "; declared but not imported, so one level lower"; }
  if (usage === "unknown" && level > 2) { level = 2; why += "; usage unconfirmed, capped at Low"; }
  if (nonProduction && level > 3) { level = 3; why += "; capped at Medium"; }
  return { level: level as 1 | 2 | 3 | 4 | 5, why };
}

const USAGE_RANK: Record<Usage, number> = { confirmed: 2, declared: 1, unknown: 0 };

/** One change matched several subjects (e.g. dated and undated model ids under one wildcard): one risk listing all of them. */
function mergeRisks(parts: Risk[], id: string): Risk {
  parts.sort((a, b) => b.severity - a.severity || USAGE_RANK[b.usage] - USAGE_RANK[a.usage] || (a.subject < b.subject ? -1 : 1));
  const top = parts[0];
  const callSites = parts.flatMap((p) => p.callSites);
  return {
    ...top, id,
    subjects: [...new Set(parts.map((p) => p.subject))].sort(),
    matchedVersions: [...new Set(parts.flatMap((p) => p.matchedVersions))].sort(),
    locations: parts.flatMap((p) => p.locations),
    callSites: [...new Map(callSites.map((c) => [`${c.file}:${c.line}:${c.symbol ?? ""}`, c])).values()],
  };
}

export function match(inv: Inventory, changes: ChangeItem[], opts: MatchOptions, installs: Install[] = []): MatchResult {
  const subs = subjects(inv, installs);
  // Only items we would serve may shadow a wildcard; an unverified exact entry must not hide a verified family one.
  const served = (c: ChangeItem) => opts.includeUnverified || SERVED_STATES.has((c.verification ?? { state: c.verified ? "verified" : "candidate" }).state);
  const bestModel = bestModelSpecificity(changes.filter(served), subs.keys());
  // Azure items apply per model version. When the version is unknown, only the earliest version not yet retired fires.
  const azureFallback = new Set<string>();
  {
    const bySubject = new Map<string, ChangeItem>();
    for (const c of changes.filter(served)) {
      if (c.appliesTo !== "cycle" || !c.subject.startsWith("model:azure-openai/") || !c.deadline || c.deadline <= opts.today) continue;
      const cur = bySubject.get(c.subject);
      if (!cur || c.deadline < cur.deadline!) bySubject.set(c.subject, c);
    }
    for (const c of bySubject.values()) azureFallback.add(c.id);
  }
  const risks: Risk[] = [];
  let unverifiedSkipped = 0, staleWithheld = 0;
  for (const c of changes) {
    const v = c.verification ?? { state: c.verified ? "verified" : "candidate" };
    const servable = SERVED_STATES.has(v.state);
    if (!servable && !opts.includeUnverified) { unverifiedSkipped++; continue; }
    const deadlineAhead = !!c.deadline && daysBetween(opts.today, c.deadline) > 0;
    const staleDays = v.state === "stale" && v.staleSince ? daysBetween(v.staleSince, opts.today) : 0;
    if (v.state === "stale" && deadlineAhead && staleDays > STALE_GRACE_DAYS && !opts.includeUnverified) { staleWithheld++; continue; }
    const perSubject: Risk[] = [];
    // Broad wildcards collapse into one risk over every matching subject (one finding per change, not per line).
    let candidates = [...subs.values()].filter((s) => matchesPattern(c.subject, s.id) && !(c.subject === "action:*" && s.id.startsWith("action:runner/"))
      && (!bestModel.has(s.id) || specificity(c.subject) >= bestModel.get(s.id)!));
    if (isBroadWildcard(c.subject) && candidates.length > 1) {
      candidates = [{ id: c.subject, kind: candidates[0].kind, locations: candidates.flatMap((x) => x.locations), callSites: candidates.flatMap((x) => x.callSites) }];
    }
    for (const s of candidates) {
      let locs = s.locations;
      let versionNote: string | undefined;
      if (c.appliesTo === "cycle" && azureFallback.has(c.id) && !locs.some((l) => l.version)) {
        // Azure model seen without its deployed version: warn once, on the earliest version still running.
        versionNote = "Azure version not found; check the deployment";
      }
      else if (c.appliesTo === "cycle") locs = locs.filter((l) => l.version && onCycle(l.version, c.cycle));
      else if (c.appliesTo === "older-cycles") locs = locs.filter((l) => l.version && olderThanCycle(l.version, c.cycle));
      if (c.appliesTo !== "subject" && locs.length === 0) continue;
      let { usage, note } = usageOf(s, c, locs, opts.reposPrefixed);
      if (versionNote) { usage = "declared"; note = versionNote; }
      const nonProduction = note === "only found in tests, fixtures, docs or examples";
      // Only ranges (">=20", "^14") matched: the constraint allows this line but does not prove it runs.
      if (usage === "confirmed" && c.appliesTo !== "subject" && locs.length && locs.every((l) => l.version && /^[\^~<>=]/.test(l.version))) {
        usage = "declared"; note = `declared as a version range (${locs[0].version}), not a pinned version`;
      }
      const days = c.deadline ? daysBetween(opts.today, c.deadline) : undefined;
      let { level, why } = severityOf(c, usage, days, nonProduction);
      if (versionNote) why = why.replace("declared but not imported, so one level lower", "deployed version unknown, so one level lower");
      // A platform-wide note (every GitHub Actions workflow, say) cannot tell whether this repository is affected: Info, not an
      // alert, so a first run is not a wall of maybes (P5). Security items keep their level.
      if (isBroadWildcard(c.subject) && level > 1 && c.type !== "security") { level = 1; why = why.replace(/; usage unconfirmed, capped at Low$/, "") + "; applies platform-wide and we cannot tell whether your workflows are affected, so shown as Info"; }
      if (v.state === "machine" && level > 2) { level = 2; why += "; not every evidence check passed and no person has reviewed it, so capped at Low"; }
      else if (v.state === "machine") why += "; not every evidence check passed and no person has reviewed it";
      if (v.state === "stale") why += `; source unreachable or changed since ${v.staleSince ?? "recently"}`;
      if (v.disputed) why += "; a contributor disputes this entry and the maintainer is reviewing it";
      perSubject.push({
        id: "", changeItemId: c.id, subject: s.id, subjects: [s.id], verification: v.state, title: c.title, type: c.type, severity: level, severityLabel: SEVERITY_LABEL[level],
        whyThisSeverity: note && !why.includes(note) ? `${why} (${note})` : why, status: "open", usage,
        deadline: c.deadline, daysToDeadline: days,
        matchedVersions: [...new Set(locs.map((l) => l.version).filter((v): v is string => !!v))].sort(),
        // Only a replacement the vendor names becomes the target an agent migrates to (N12).
        ...(c.replacement && c.replacementBasis !== "inferred" ? { recommendedTarget: c.replacement } : c.replacement ? { possibleReplacement: c.replacement } : {}),
        ...(c.dateBasis ? { dateBasis: c.dateBasis } : {}), ...(c.onRetirement ? { onRetirement: c.onRetirement } : {}),
        locations: locs, callSites: s.callSites, evidence: c.evidence,
        ...(v.confirmedBy?.length ? { confirmedBy: v.confirmedBy } : {}), ...(v.disputed ? { disputed: v.disputed } : {}),
      });
    }
    if (perSubject.length) risks.push(mergeRisks(perSubject, "rsk_" + createHash("sha256").update(`${opts.tenant}|${c.id}`).digest("hex").slice(0, 10)));
  }
  // Within a severity: soonest upcoming deadline first, then most recently passed, then undated.
  const urgency = (r: Risk) => r.daysToDeadline === undefined ? 1e6 : r.daysToDeadline >= 0 ? r.daysToDeadline : 1e5 - r.daysToDeadline;
  risks.sort((a, b) => b.severity - a.severity || urgency(a) - urgency(b) || (a.id < b.id ? -1 : 1));
  const bySeverity: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const r of risks) bySeverity[r.severityLabel]++;
  return {
    schema: "realmonsters.matched/0.1", tenant: opts.tenant, generatedAt: new Date().toISOString(), asOf: opts.today,
    inventoryRoot: inv.root, risks, stats: { changeItems: changes.length, unverifiedSkipped, staleWithheld, upstreams: subs.size, bySeverity },
  };
}
