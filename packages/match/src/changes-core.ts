// Lifecycle entries -> global change items (chg_). No filesystem access here (runs in Workers too). Pure function of the dataset: the same
// change item ID for every tenant, so a change is classified once and matched many times.
import { createHash } from "node:crypto";
import type { ChangeItem, LifecycleEntry, LifecycleFile, VerificationState } from "@realmonsters/core";
import { effectiveStatus, isVendorDate, isoToday, subjectPattern, verificationOf } from "@realmonsters/core";
import { cycleNumbers } from "./versions.js";

const DISPLAY: Record<string, string> = {
  node: "Node.js", python: "Python", postgres: "PostgreSQL", mysql: "MySQL", mariadb: "MariaDB", redis: "Redis", nginx: "nginx",
  ubuntu: "Ubuntu", debian: "Debian", alpine: "Alpine Linux", openssl: "OpenSSL",
  "@anthropic-ai/sdk": "Anthropic SDK", typescript: "TypeScript", vite: "Vite", vitest: "Vitest", react: "React", "@vitejs/plugin-react": "Vite React plugin",
  "api.github.com": "GitHub API", "acme-v02.api.letsencrypt.org": "Let's Encrypt", "api.anthropic.com": "Anthropic API", "api.notion.com": "Notion API",
  "vercel.com": "Vercel", "ubuntu-latest": "GitHub runner ubuntu-latest", "ubuntu-22.04": "GitHub runner ubuntu-22.04", "*": "GitHub Actions",
};

function display(upstream: string): string {
  const raw = upstream.split("/").slice(1).join("/");
  if (raw === "*") return DISPLAY["*"];
  const name = raw.replace(/\*$/, "") || upstream;
  return DISPLAY[name] ?? DISPLAY[name.replace(/-$/, "")] ?? name.replace(/-$/, "");
}

function title(e: LifecycleEntry): string {
  const n = display(e.upstream);
  const isVersion = cycleNumbers(e.cycle) !== null;
  const scope = isVersion ? `${n} ${e.cycle}` : e.upstream.startsWith("llm-model:") ? e.cycle : `${n}: ${e.cycle}`;
  if (e.upstream.startsWith("llm-model:") && e.retirementDate) {
    const target = e.replacement ? ` to ${e.replacement}` : "";
    if (e.dateBasis === "earliest-possible") return `${scope} retires no earlier than ${e.retirementDate}`;
    if (e.dateBasis === "earliest-region") return `${scope} retires from ${e.retirementDate} (earliest Region)`;
    if (e.onRetirement === "redirects") return `${scope} ${e.status === "retired" ? "rerouted" : "reroutes"}${target} on ${e.retirementDate}`;
    return `${scope} ${e.status === "retired" ? "retired" : "retires"} ${e.retirementDate}`;
  }
  switch (e.type) {
    case "eol": return e.status === "eol" || e.status === "retired" ? `${scope} is past end of life` : `${scope} end of life${e.eolDate ? ` ${e.eolDate}` : ""}`;
    case "deprecation":
      // A supported line can carry deprecations *inside* it (APIs, options) without the line itself being deprecated.
      if (e.status === "supported" || e.status === "maintenance") return isVersion ? `${scope}: deprecations announced in this release line` : `${scope}: deprecation announced`;
      return `${scope} deprecated${e.deprecationDate || e.retirementDate ? ` (${e.retirementDate ?? e.deprecationDate})` : ""}`;
    case "breaking": return isVersion && e.status !== "eol" ? `${scope}: breaking changes when you upgrade` : `${scope}: breaking change`;
    case "behavioral": return `${scope}: behavior change`;
    case "security": return `${scope}: security change`;
    default: return scope;
  }
}

/** The pre-0.2 id: a hash of mutable fields. Only for entries that have no persisted id yet; migration freezes it. */
export function legacyChangeId(e: Pick<LifecycleEntry, "upstream" | "cycle" | "type">): string {
  return "chg_" + createHash("sha256").update(`${e.upstream}|${e.cycle}|${e.type}`).digest("hex").slice(0, 10);
}

/** Lowercase, alphanumerics only: "Claude Opus 4.5" and "claude-opus-4-5" compare equal. */
export const looseId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** "vendor" when the vendor's own quote names the replacement id; otherwise it is our inference (N12). */
function replacementBasis(e: LifecycleEntry): "vendor" | "inferred" | undefined {
  if (!e.replacement) return undefined;
  return looseId(e.source.quote).includes(looseId(e.replacement)) ? "vendor" : "inferred";
}

/** Azure pins a model version in deployment config: cycle "gpt-4o 2024-08-06" on upstream azure-openai/gpt-4o applies to that version. */
function azureVersion(e: LifecycleEntry): string | undefined {
  if (!e.upstream.startsWith("llm-model:azure-openai/")) return undefined;
  const name = e.upstream.slice(e.upstream.indexOf("/") + 1).replace(/\*$/, "");
  const m = /^(\S+) (\S+)$/.exec(e.cycle);
  return m && m[1] === name ? m[2] : undefined;
}

/** The entry as of `today`: status derived from its dates (see effectiveStatus). */
function asOf(e: LifecycleEntry, today: string): LifecycleEntry {
  const status = effectiveStatus(e, today);
  return status === e.status ? e : { ...e, status };
}

export function toChangeItem(entry: LifecycleEntry, today: string = isoToday()): ChangeItem | null {
  const e = asOf(entry, today);
  if (!e.type || e.type === "info") return null;
  const numeric = cycleNumbers(e.cycle) !== null;
  const isModel = e.upstream.startsWith("llm-model:");
  // A breaking/preview line ahead of you is an upgrade-path risk for everyone on an older line.
  const azure = azureVersion(e);
  const appliesTo: ChangeItem["appliesTo"] = azure ? "cycle" : isModel || !numeric ? "subject"
    : e.type === "breaking" && (e.status === "supported" || e.status === "preview") ? "older-cycles" : "cycle";
  // A persisted id wins. Pre-0.2 entries fall back to the legacy content hash, which migration freezes into the file.
  const id = e.id ?? legacyChangeId(e);
  const verification = verificationOf(e);
  return {
    id, subject: subjectPattern(e.upstream), cycle: azure ?? e.cycle, appliesTo, type: e.type, title: title(e), status: e.status,
    deadline: e.retirementDate ?? e.eolDate ?? e.deprecationDate,
    deadlineKind: e.retirementDate ? "retirement" : e.eolDate ? "eol" : e.deprecationDate ? "deprecation" : undefined,
    ...(e.dateBasis && !isVendorDate(e.dateBasis) ? { dateBasis: e.dateBasis } : {}),
    ...(e.onRetirement ? { onRetirement: e.onRetirement } : {}),
    replacement: e.replacement, replacementBasis: replacementBasis(e), evidence: e.source,
    verification, verified: verification.state === "verified",
  };
}

/** Change items from already-loaded lifecycle files (used where there is no filesystem, e.g. Workers). */
export function changeItemsFrom(files: LifecycleFile[], today: string = isoToday()): ChangeItem[] {
  const out: ChangeItem[] = [];
  const entries = files.flatMap((d) => d.entries);
  const eco = (u: string) => u.slice(0, u.indexOf("/"));
  const byCycle = new Map(entries.map((e) => [`${eco(e.upstream)}|${e.cycle}`, e]));
  for (const e of entries) {
    const c = toChangeItem(e, today);
    if (!c) continue;
    // An undated alias takes its snapshot's retirement date, labeled as our inference, never as the vendor's (N2).
    const target = e.aliasOf && !e.retirementDate ? byCycle.get(`${eco(e.upstream)}|${e.aliasOf}`) : undefined;
    if (target?.retirementDate) {
      c.deadline = target.retirementDate;
      c.deadlineKind = "retirement";
      c.dateBasis = "inferred-from-snapshot";
      c.inferredFrom = { subject: subjectPattern(target.upstream), quote: target.source.quote, url: target.source.url };
      c.title = `${e.cycle} (alias of ${e.aliasOf}) ${target.retirementDate <= today ? "snapshot retired" : "snapshot retires"} ${target.retirementDate}`;
    }
    out.push(c);
  }
  return out;
}

/** Every verified-or-not lifecycle line keyed by canonical subject, including "info"/supported lines that are not change items. */
export interface LifecycleLine { subject: string; cycle: string; status: LifecycleEntry["status"]; eolDate?: string; retirementDate?: string; replacement?: string; verified: boolean; state: VerificationState; source: LifecycleEntry["source"] }

export function lifecycleIndex(files: LifecycleFile[], today: string = isoToday()): LifecycleLine[] {
  const out: LifecycleLine[] = [];
  for (const doc of files) for (const entry of doc.entries) {
    const e = asOf(entry, today);
    if (cycleNumbers(e.cycle) === null && !e.upstream.startsWith("llm-model:")) continue; // descriptive scopes are change items, not release lines
    out.push({ subject: subjectPattern(e.upstream), cycle: e.cycle, status: e.status, eolDate: e.eolDate, retirementDate: e.retirementDate, replacement: e.replacement, ...(() => { const v = verificationOf(e); return { verified: v.state === "verified", state: v.state }; })(), source: e.source });
  }
  return out;
}
