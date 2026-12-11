// Shared types for the realMonsters PoC. Vocabulary follows Plan v1.0 §4.3.

export const INVENTORY_SCHEMA = "realmonsters.inventory/0.1" as const;

export type UpstreamKind =
  | "package"        // npm / PyPI / etc.
  | "runtime"        // node, python, postgres (declared via .nvmrc, engines, Dockerfile base, Terraform)
  | "container-image"
  | "github-action"
  | "github-runner"
  | "llm-model"
  | "api-host";

export type Ecosystem = "npm" | "pypi" | "docker" | "github-actions"
  | "anthropic" | "openai" | "google" | "mistral" | "meta" | "cohere" | "xai"     // model vendors' own APIs
  | "aws-bedrock" | "vertex-ai" | "azure-openai"                                    // cloud platforms: same models, their own schedules
  | "other";

/** Where we saw it. `token` is only the matched text, never the whole line. */
export interface Evidence {
  file: string;     // path relative to the scanned root, forward slashes
  line: number;     // 1-based
  token: string;    // rebuilt from parsed parts, never a raw line; ≤120 chars, safe charset
  version?: string; // the version this evidence declares, when it declares one
}

/** A place in code that uses the upstream (Day 2: import graph). */
export interface CallSite {
  file: string;
  line: number;
  symbol?: string;
}

export interface Upstream {
  id: string;              // `${kind}:${ecosystem}/${name}` — stable across scans
  kind: UpstreamKind;
  ecosystem: Ecosystem;
  name: string;
  version?: string;        // best single version: lockfile if present, else the first declared
  versionSource?: "manifest" | "lockfile" | "dockerfile" | "runtime-file" | "terraform" | "iac" | "inferred";
  versions: string[];      // every distinct version seen (sorted); the matcher evaluates all of them
  versionConflict: boolean; // true when declared versions disagree (e.g. .nvmrc 22 vs Dockerfile node:20)
  evidence: Evidence[];
  callSites: CallSite[];
}

export interface Inventory {
  schema: typeof INVENTORY_SCHEMA;
  generatedAt: string;     // ISO
  root: string;            // basename of the scanned directory only; never an absolute path
  scanner: { name: string; version: string };
  upstreams: Upstream[];
  stats: {
    filesScanned: number;
    filesSkipped: number;   // unreadable, binary, too large, symlinks, or failed to parse
    redactions: number;     // tokens or lines withheld because they looked like secrets
    tokensDropped: number;  // tokens that failed the output allow-list
    hostsWithheld: number;  // hostnames seen but not reported (not a known public vendor)
    byKind: Record<string, number>;
  };
}

export type Severity = "info" | "low" | "medium" | "high" | "critical";
export type RiskType = "breaking" | "deprecation" | "eol" | "security" | "behavioral" | "info";
export type RiskStatus = "open" | "in_progress" | "resolved" | "accepted" | "dismissed";

/** One upstream change from the watch, before matching (Day 3). */
export interface RiskSource {
  id: string;              // rsk_…
  upstreamId: string;      // matches Upstream.id, or a pattern like "llm-model:anthropic/claude-sonnet-4-5*"
  type: RiskType;
  title: string;
  deadline?: string;       // ISO date
  affectedVersions?: string; // semver range or free text
  recommendedTarget?: string;
  evidence: { quote: string; url: string; seenAt: string };
  notes?: string;
}

// ---------------------------------------------------------------------------
// Lifecycle dataset (product/data/lifecycle/*.json). One entry per release line
// (a model ID, a runtime major, a tool major). Every dated claim carries a quote.

export type LifecycleStatus = "supported" | "maintenance" | "deprecated" | "eol" | "retired" | "preview";

/**
 * Who verified a change and how (19-ingestion-architecture §4.7). A record, not a flag.
 *   candidate  extracted, not reviewed: never served
 *   machine    extracted, not reviewed within 72 h: served capped at Low, labelled, never files issues
 *   verified   a human checked the quote against the snapshot
 *   stale      verified, but the source is unreachable or the quote is gone while the deadline is still ahead
 *   retracted  the vendor reversed it, or it was wrong: never served
 */
/**
 * candidate: not served. machine: extracted, not all checks passed (capped at Low). quote-checked: the vendor quote was found on
 * the live page and contains the id and the date (served in full, labeled "not yet reviewed by a person"). verified: a person
 * reviewed it. community: quote-checked, then confirmed against the vendor page by two contributors, at least one of them a
 * Checker (scripts/community-tiers.mjs); served like quote-checked, labeled "confirmed by the community". stale: the quote has
 * gone from the page. retracted: withdrawn.
 */
export type VerificationState = "candidate" | "machine" | "quote-checked" | "community" | "verified" | "stale" | "retracted";
export interface Verification {
  state: VerificationState;
  by?: string;
  at?: string;                 // ISO time
  pr?: number;
  snapshot?: string;           // sha256 of the raw snapshot the quote was checked against
  method?: "review" | "self-review" | "migration" | "legacy" | "live-quote-match" | "community-check";
  /** GitHub handles whose /confirm promoted this entry to "community" (two or more, distinct). */
  confirmedBy?: string[];
  /** A contributor disputed this entry with a vendor link. Shown with every finding until the maintainer resolves it; never hides it. */
  disputed?: { at: string; ref: string };
  staleSince?: string;         // ISO date the item became stale
}

/**
 * Pre-0.2 files carry only `verified: boolean`. That flag never recorded who checked what, so it reads as `machine`
 * (served, capped at Low), never as reviewed by a person (N7). The dataset lint rejects the bare flag in data/.
 */
export function verificationOf(e: { verification?: Verification; verified?: boolean }): Verification {
  if (e.verification) return e.verification;
  return e.verified ? { state: "machine", method: "legacy" } : { state: "candidate", method: "legacy" };
}

/** Served states: everything except candidate and retracted. Trusted states may decide "avoid" and reach High/Critical. */
export const SERVED_STATES: ReadonlySet<VerificationState> = new Set(["machine", "quote-checked", "community", "verified", "stale"]);
export const TRUSTED_STATES: ReadonlySet<VerificationState> = new Set(["quote-checked", "community", "verified", "stale"]);

/** What a date is: stated by the vendor, the vendor's earliest possible date, or the earliest of several Regions. */
export type DateBasis = "vendor" | "earliest-possible" | "earliest-region";
/** What happens to calls after the retirement date. Absent means unknown. */
export type OnRetirement = "fails" | "redirects" | "unknown";
/** True when a date is a firm vendor date (absent dateBasis means vendor). Only firm dates flip a status. */
export const isVendorDate = (basis?: string) => !basis || basis === "vendor";

/**
 * The status an entry has on `today` (YYYY-MM-DD). Stored statuses go stale the day a date passes, so every reader derives
 * status from the dates: a model past its retirementDate is retired, a release line past its eolDate is eol. A date never
 * moves a line backwards (a stored retired/eol stays), and lines without a passed date keep their stored status.
 */
export function effectiveStatus(e: { status: LifecycleStatus; retirementDate?: string; eolDate?: string; dateBasis?: string }, today: string): LifecycleStatus {
  if (e.status === "retired") return "retired";
  if (e.status === "eol") return "eol";
  // "No earlier than" and earliest-Region dates never flip a status: the vendor has not committed to them (N5, N6).
  if (!isVendorDate(e.dateBasis)) return e.status;
  if (e.retirementDate && e.retirementDate <= today) return "retired";
  if (e.eolDate && e.eolDate <= today) return "eol";
  return e.status;
}

/** Today's date in UTC as YYYY-MM-DD. */
export const isoToday = (): string => new Date().toISOString().slice(0, 10);

/** Stale items keep serving for this many days, then are withheld for a human, unless their deadline has passed. */
export const STALE_GRACE_DAYS = 14;

export interface LifecycleEntry {
  /** Change-item id, assigned once from provenance and never re-derived (19 §4.6). Absent in pre-0.2 files. */
  id?: string;
  /** Matches Upstream.id. Trailing `*` is a prefix wildcard. e.g. "llm-model:anthropic/claude-sonnet-4-5*", "runtime:other/node". */
  upstream: string;
  /** Release line this entry describes: a version, major, or model ID. "*" when it covers the whole upstream. */
  cycle: string;
  status: LifecycleStatus;
  /** ISO dates; omit when unknown. */
  releaseDate?: string;
  deprecationDate?: string;
  eolDate?: string;          // end of support / end of life
  retirementDate?: string;   // stops working (models, APIs)
  replacement?: string;
  type?: RiskType;           // what kind of risk this line represents when it applies
  source: { url: string; quote: string; seenAt: string };
  /** Pre-0.2 flag; superseded by `verification`. */
  verified?: boolean;
  verification?: Verification;
  /** Basis of retirementDate/eolDate; absent = "vendor" (a date the vendor stated). */
  dateBasis?: DateBasis;
  /** For an undated alias: the cycle (in the same ecosystem) of the snapshot it points to. The deadline is derived from it. */
  aliasOf?: string;
  /** What happens to calls after retirement; absent = unknown. "redirects" requires a quote that states it. */
  onRetirement?: OnRetirement;
  /** The vendor's own sentence stating what happens after retirement, when \`source.quote\` (the dated row) does not say it. */
  outcomeSource?: { url: string; quote: string; seenAt: string };
  /** Ids this entry replaces; the dataset build fails if an id vanishes without a tombstone (19 §4.6). */
  supersedes?: string[];
  notes?: string;
}

export interface LifecycleFile {
  schema: "realmonsters.lifecycle/0.1" | "realmonsters.lifecycle/0.2";
  updatedAt: string;
  entries: LifecycleEntry[];
}

// ---------------------------------------------------------------------------
// Canonical subject IDs (PRD OD-3, report 10 SubjectId): purl for packages;
// model:/runtime:/api:/action:/image: otherwise. Versions are never part of the ID.

export function subjectId(u: Pick<Upstream, "kind" | "ecosystem" | "name">): string {
  switch (u.kind) {
    case "package": return `pkg:${u.ecosystem}/${u.name}`;
    case "runtime": return `runtime:${u.name}`;
    case "llm-model": return `model:${u.ecosystem}/${u.name}`;
    case "api-host": return `api:${u.name}`;
    case "github-action": return `action:${u.name}`;
    case "github-runner": return `action:runner/${u.name}`;
    case "container-image": return `image:${u.name}`;
  }
}

/** Maps a lifecycle `upstream` pattern (scanner ID form, `*` suffix allowed) to a canonical subject pattern. */
export function subjectPattern(upstream: string): string {
  const m = /^([a-z-]+):([a-z-]+)\/(.+)$/.exec(upstream);
  if (!m) return upstream;
  return subjectId({ kind: m[1] as UpstreamKind, ecosystem: m[2] as Ecosystem, name: m[3] });
}

// Severity is an integer 1–5 plus a label (PRD OD-2).
export const SEVERITY_LEVEL: Record<Severity, 1 | 2 | 3 | 4 | 5> = { info: 1, low: 2, medium: 3, high: 4, critical: 5 };
export const SEVERITY_LABEL: Record<number, Severity> = { 1: "info", 2: "low", 3: "medium", 4: "high", 5: "critical" };

/** A global, tenant-independent upstream change (chg_). Derived from a verified lifecycle entry. */
export interface ChangeItem {
  id: string;                 // chg_<hash>
  subject: string;            // canonical subject pattern; trailing * = prefix
  cycle: string;              // release line it applies to, or a descriptive scope
  appliesTo: "cycle" | "older-cycles" | "subject";
  type: RiskType;
  title: string;
  status: LifecycleStatus;
  deadline?: string;          // ISO date: retirement, EOL or deprecation date
  /** Which date `deadline` is. A deprecation date is never a shutdown: calls keep working after it. */
  deadlineKind?: "retirement" | "eol" | "deprecation";
  /** Basis of the deadline; "inferred-from-snapshot" for an alias that takes its snapshot's date. Absent = vendor. */
  dateBasis?: DateBasis | "inferred-from-snapshot";
  /** For inferred dates: where the date came from. */
  inferredFrom?: { subject: string; quote: string; url: string };
  onRetirement?: OnRetirement;
  /** "vendor" when the vendor quote names the replacement; "inferred" otherwise (never sent to agents as a target). */
  replacementBasis?: "vendor" | "inferred";
  replacement?: string;
  evidence: { quote: string; url: string; seenAt: string };
  verification: Verification;
  /** Derived: `verification.state === "verified"`. Kept for one release for compatibility. */
  verified: boolean;
}

export type Usage = "confirmed" | "declared" | "unknown";

/** A tenant-scoped risk (rsk_): one change item matched against this tenant's inventory. */
export interface Risk {
  id: string;                 // rsk_<hash of tenant + change item>
  changeItemId: string;
  subject: string;            // canonical subject the tenant actually uses
  title: string;
  type: RiskType;
  severity: 1 | 2 | 3 | 4 | 5;
  severityLabel: Severity;
  whyThisSeverity: string;
  status: RiskStatus;
  usage: Usage;
  deadline?: string;
  daysToDeadline?: number;
  matchedVersions: string[];
  recommendedTarget?: string;
  locations: { file: string; line: number; version?: string; install?: string }[];
  callSites: CallSite[];
  evidence: { quote: string; url: string; seenAt: string };
  /** Every subject this change matched (one risk per change item, not per subject). `subject` is the first. */
  subjects: string[];
  /** Verification state of the change item behind this risk; `machine` risks never file issues. */
  verification: VerificationState;
  /** For "community": the contributors who confirmed it. */
  confirmedBy?: string[];
  /** A contributor disputed the entry; the link is their comment. Never hides the risk. */
  disputed?: { at: string; ref: string };
  /** A replacement we inferred (not named in the vendor quote): shown as a possibility, never as the target. */
  possibleReplacement?: string;
  dateBasis?: ChangeItem["dateBasis"];
  onRetirement?: OnRetirement;
}

export interface MatchResult {
  schema: "realmonsters.matched/0.1";
  /** The checked directory's name (\`realmonsters check\` sets it). The field name is kept for compatibility. */
  tenant: string;
  generatedAt: string;
  asOf: string;               // the "today" used for deadlines
  inventoryRoot: string;
  risks: Risk[];
  stats: { changeItems: number; unverifiedSkipped: number; staleWithheld: number; upstreams: number; bySeverity: Record<Severity, number> };
}

// ---------------------------------------------------------------------------
// Output safety for dataset-derived text (titles, ids, quotes, URLs). Lifecycle data is written by people and
// agents from vendor pages, then shown to coding agents, PR comments, Slack and CI logs. Everything that leaves
// the process goes through these helpers: it stays one line of inert text, never markup, a mention or an
// instruction channel. Data is data, not instructions.

/** Control characters, zero-width characters and bidirectional overrides (Trojan Source) are removed outright. */
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** One line of plain text: invisible characters removed, whitespace collapsed, capped at `max` characters. */
export function cleanText(s: unknown, max = 300): string {
  if (typeof s !== "string") return "";
  const t = s.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

/** Ids, model names, versions and replacements: a strict allow-list, or undefined when the value does not fit it. */
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9 ._:@\/*+-]{0,119}$/;
export function safeId(s: unknown): string | undefined {
  return typeof s === "string" && SAFE_ID.test(s) ? s : undefined;
}

/**
 * Descriptive labels (release-line names such as "pull_request_target (public repos)", replacements such as "17, 18 or 19"):
 * one line of plain text without markup characters, or undefined.
 */
export const SAFE_LABEL = /^[^<>`[\]\\]{1,160}$/;
export function safeLabel(s: unknown): string | undefined {
  const t = cleanText(s, 200);
  return t && SAFE_LABEL.test(t) ? t : undefined;
}

/** https URLs only, normalized by the URL parser; anything else is dropped. */
export function safeUrl(s: unknown): string | undefined {
  if (typeof s !== "string") return undefined;
  try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password ? u.href : undefined; } catch { return undefined; }
}

/**
 * A vendor quote as readable text. Quotes are stored verbatim, often as a Markdown table row ("| **Jan 14, 2027** | `gpt-4o` |"),
 * which is right for checking them against the page and wrong for showing them: drop emphasis and code markers, the row's
 * outer pipes, and show cell breaks as " · ". The words, numbers and ids are unchanged.
 */
export function displayQuote(s: unknown, max = 500): string {
  return cleanText(s, max * 2).replace(/\*\*|__|`/g, "").replace(/^\|\s*|\s*\|$/g, "").replace(/\s*\|\s*/g, " · ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

/** Markdown text: markup characters escaped and @mentions defused, so data cannot format, link, embed or ping. */
export function mdText(s: unknown, max = 300): string {
  return cleanText(s, max).replace(/[\\`*_{}[\]()<>#+!|~]/g, (c) => `\\${c}`).replace(/@/g, "&#64;");
}

/** Slack mrkdwn text: &, < and > escaped per Slack's rules, so data cannot create links, mentions or channel pings. */
export function slackText(s: unknown, max = 300): string {
  return cleanText(s, max).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A line printed in a CI log: a leading or embedded `::` must not start a GitHub Actions workflow command. */
export function logLine(s: string): string {
  return s.replace(/::/g, ":‌:");
}
