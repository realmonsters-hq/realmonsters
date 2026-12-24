// Evidence gates for lifecycle entries (round-2 decision N7). An entry may be served as `quote-checked` (full severity,
// labeled "not yet reviewed by a person") only when its own quote proves what it claims: the date is in the quote, the
// id is in the quote, and the quote comes from the vendor's own documentation host. Anything less is `machine` (Low).
import type { LifecycleEntry } from "@realmonsters/core";

/** Vendor documentation hosts per model ecosystem, and for runtimes/platforms. Adding a vendor is a reviewed code change. */
export const SOURCE_HOSTS: Record<string, readonly string[]> = {
  openai: ["developers.openai.com", "platform.openai.com"],
  anthropic: ["platform.claude.com", "docs.anthropic.com", "docs.claude.com"],
  google: ["aistudio.google.com", "ai.google.dev"],
  mistral: ["docs.mistral.ai"],
  cohere: ["docs.cohere.com"],
  xai: ["docs.grok.com", "docs.x.ai"],
  "azure-openai": ["learn.microsoft.com"],
  "vertex-ai": ["docs.cloud.google.com", "cloud.google.com"],
  "aws-bedrock": ["docs.aws.amazon.com"],
  meta: ["llama.developer.meta.com", "www.llama.com"],
  other: [
    "github.com", "github.blog", "blog.github.com", "docs.github.com", "devguide.python.org", "www.postgresql.org", "ubuntu.com", "www.debian.org", "wiki.debian.org",
    "openssl-library.org", "openssl-corporation.org", "www.oracle.com", "mariadb.org", "redis.io", "nginx.org", "alpinelinux.org", "nodejs.org",
    "letsencrypt.org", "platform.claude.com", "developers.notion.com", "vercel.com", "devblogs.microsoft.com", "react.dev", "vite.dev", "vitest.dev",
  ],
};

export const ecosystemOf = (upstream: string) => upstream.startsWith("llm-model:") ? upstream.slice("llm-model:".length).split("/")[0] : "other";
export const hostAllowed = (e: Pick<LifecycleEntry, "upstream" | "source">) => {
  try { return (SOURCE_HOSTS[ecosystemOf(e.upstream)] ?? []).includes(new URL(e.source.url).host); } catch { return false; }
};

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : undefined);
const mon = (s: string) => MONTHS[s.toLowerCase().replace(/\.$/, "").slice(0, s.toLowerCase().startsWith("sept") ? 4 : 3)] ?? MONTHS[s.toLowerCase().slice(0, 3)];

/** Every calendar date written in a text, as YYYY-MM-DD: ISO, "Dec 11, 2026", "11 Dec 2026", "12/11/2026" (US order). */
export function datesIn(text: string): Set<string> {
  const out = new Set<string>();
  const add = (v?: string) => { if (v) out.add(v); };
  const t = text.replace(/\*\*|`|\^\d+\^/g, "");
  for (const m of t.matchAll(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/g)) add(iso(+m[1], +m[2], +m[3]));
  for (const m of t.matchAll(new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"))) add(iso(+m[3], mon(m[1]), +m[2]));
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MON},?\\s+(\\d{4})\\b`, "gi"))) add(iso(+m[3], mon(m[2]), +m[1]));
  for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) add(iso(+m[3], +m[1], +m[2]));
  return out;
}

/** Lowercase alphanumerics only, so "Claude Opus 4.5", "claude-opus-4-5" and "`gpt-4o` | 2024-08-06" compare by content. */
export const looseText = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** A regex for `id` as a whole token: not part of a longer id ("gpt-4.1" does not match inside "gpt-4.1-mini"). */
export function tokenRe(id: string): RegExp {
  const esc = id.split("").map((c) => (/[.*+?^${}()|[\]\\]/.test(c) ? "\\" + c : c)).join("");
  return new RegExp(`(^|[^A-Za-z0-9._-])${esc}(?=$|[^A-Za-z0-9._-]|\\.(?![A-Za-z0-9]))`, "i");
}

/**
 * Whether `quote` still names the replacement `oldQuote` named, as a whole token, with the entry's own id removed first
 * (so "gpt-3.5-turbo-0613 → gpt-3.5-turbo" is not satisfied by the id itself). Every alternative in "a or b" must stay.
 * True when the old quote never named the replacement: then there is nothing to keep.
 */
export function keepsReplacement(oldQuote: string, quote: string, id: string, replacement: string | undefined): boolean {
  if (!replacement) return true;
  const strip = (q: string) => q.replace(new RegExp(tokenRe(id).source, "gi"), "$1 ");
  const names = replacement.split(/\s+or\s+|,\s*/).map((r) => r.split(" ")[0]).filter((r) => r.length >= 2);
  const named = names.filter((r) => tokenRe(r).test(strip(oldQuote)));
  return named.every((r) => tokenRe(r).test(strip(quote)));
}

/** The date this entry is about: the shutdown, end-of-life or deprecation date. */
/**
 * The refresh's circuit breaker: when one page loses many quotes at once, the page changed format (or our reader broke),
 * not every row at once. Normal days lose 0 to 4 quotes per page. On Dec 24, 2026 a link move on Mistral's page made 50 of
 * 102 quotes look gone; marking them stale would have withheld 50 warnings. Such a page is flagged for a person instead.
 */
// Trips on: 10 or more gone; or 5 or more that are at least 15% of the page; or every quote on a page with 3 or more.
// Erring low is cheap: a false trip costs one look.
export const FORMAT_SHIFT = { many: 10, minMissing: 5, fraction: 0.15, wholePageMin: 3 } as const;
export const formatShift = (total: number, missing: number) =>
  missing >= FORMAT_SHIFT.many || (missing >= FORMAT_SHIFT.minMissing && missing / Math.max(total, 1) >= FORMAT_SHIFT.fraction) || (total >= FORMAT_SHIFT.wholePageMin && missing === total);

export const deadlineOf = (e: LifecycleEntry) => e.retirementDate ?? e.eolDate ?? e.deprecationDate;

export interface GateResult { date: boolean; id: boolean; host: boolean }
/** Gates (b) date in quote, (c) id in quote, (d) vendor host. Gate (a), quote found on the live page, is the daily job's. */
export function evidenceGates(e: LifecycleEntry): GateResult {
  const d = deadlineOf(e);
  return {
    date: !d || datesIn(e.source.quote).has(d),
    id: looseText(e.source.quote).includes(looseText(e.cycle)),
    host: hostAllowed(e),
  };
}
export const passesGates = (g: GateResult) => g.date && g.id && g.host;

/** Quote wording that states calls are rerouted rather than failing. `redirects` needs this plus the replacement id. */
export const REDIRECT_WORDS = /rerout|redirect|auto-?upgrad|automatically\s+(?:\w+\s+){0,3}(?:upgrad|rout|migrat)|\broute[sd]? to|served by|point(?:s|ed)? to/i;

/** Quote wording that states calls fail after retirement. \`fails\` needs this in the dated quote or in outcomeSource. */
export const FAIL_WORDS = /\bfail|shut down[^.]{0,120}\bno (?:automatic )?rerout|\b4\d\d\b|4xx|not_found|no longer (?:available|served|accessible)|will return (?:an )?error/i;

/** Notes are maintainer-only text, but they still go public with the data: absolute dates only. */
export const RELATIVE_TIME = /\b(?:yesterday|today|tomorrow|\d+ days? ago|(?:one|two|three|four|five|six|seven|\d+) (?:days?|weeks?) (?:before|after) (?:this|the|our) check)\b/i;
