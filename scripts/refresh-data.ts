// Daily refresh of the lifecycle library (runs in the scheduled `refresh-data` workflow, or by hand).
//
//   npx tsx scripts/refresh-data.ts [--data data/lifecycle] [--state data/refresh-state.json]
//                                   [--report refresh-report.md] [--today YYYY-MM-DD] [--offline]
//
// 1. Statuses: every entry whose retirement or end-of-life date has passed is rewritten to retired/eol, so the
//    published JSON is right even for readers that do not derive status themselves.
// 2. Sources (skipped with --offline): every page an entry cites is fetched once, politely (our user agent,
//    robots.txt honored, one request at a time, a pause per host). We keep only a hash of the page's text layer,
//    never the page (POLICY-fetching §8). For each page we report:
//      - changed: its text differs from the last run, so the vendor may have announced something new;
//      - quotes missing: an entry's quote is no longer on the page, so the vendor edited that row;
//      - unreachable: fetch failed or robots.txt disallows it.
// 3. A Markdown report for the pull request, and `review_needed=true|false` in $GITHUB_OUTPUT.
//
// The script never invents data: it changes statuses only from dates already in the file. New or edited
// entries come from a person (or an agent a person reviews) reading the changed pages.
import { appendFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { effectiveStatus, isoToday, type LifecycleEntry, type LifecycleFile } from "@realmonsters/core";
import { FAIL_WORDS, REDIRECT_WORDS, SOURCE_HOSTS, FORMAT_SHIFT, formatShift, keepsReplacement, tokenRe, datesIn, evidenceGates, hostAllowed, looseText, passesGates } from "../packages/match/src/gates.js";
import { checkQuote, layerHash, normQuote, parseRobots, robotsVerdict, textLayer, USER_AGENT, type RobotsRules, type TextLayer } from "../packages/ingest/src/index.js";

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const dataDir = arg("--data", "data/lifecycle")!;
const statePath = arg("--state", "data/refresh-state.json")!;
const reportPath = arg("--report", "refresh-report.md")!;
const today = arg("--today", isoToday())!;
const offline = process.argv.includes("--offline");

const SOURCE_HOST_SET = new Set(Object.values(SOURCE_HOSTS).flat());
const TIMEOUT_MS = 20_000, MAX_BYTES = 8 * 1024 * 1024, HOST_PAUSE_MS = 1_500;

interface PageState { hash: string; kind: TextLayer; fetchedFrom: string; checkedAt: string; changedAt?: string }
interface State { schema: "realmonsters.refresh-state/0.1"; pages: Record<string, PageState> }

// ---------- 1. statuses ----------
const names = readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort();
const files = new Map<string, LifecycleFile>(names.map((f) => [f, JSON.parse(readFileSync(path.join(dataDir, f), "utf8"))]));
const statusChanges: { file: string; e: LifecycleEntry; from: string }[] = [];
for (const [name, doc] of files) {
  let touched = false;
  for (const e of doc.entries) {
    const s = effectiveStatus(e, today);
    if (s !== e.status) { statusChanges.push({ file: name, e, from: e.status }); e.status = s; touched = true; }
  }
  if (touched) doc.updatedAt = today > doc.updatedAt ? today : doc.updatedAt;
}
// Stale flips and recoveries also change a file; mark it updated at the end (see below).

// ---------- 2. sources ----------
const state: State = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { schema: "realmonsters.refresh-state/0.1", pages: {} };
const byUrl = new Map<string, { file: string; e: LifecycleEntry }[]>();
for (const [name, doc] of files) for (const e of doc.entries) {
  const list = byUrl.get(e.source.url) ?? [];
  list.push({ file: name, e });
  byUrl.set(e.source.url, list);
}

const changed: { url: string; entries: number; firstSeen: boolean }[] = [];
const missing: { url: string; e: LifecycleEntry }[] = [];
const outcomeMissing: { url: string; e: LifecycleEntry }[] = [];
const unreachable: { url: string; why: string }[] = [];
const shifted: { url: string; missing: number; of: number }[] = [];
const staleFlips: LifecycleEntry[] = [], recovered: LifecycleEntry[] = [];
const requoted: { url: string; e: LifecycleEntry; old: string }[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const robotsCache = new Map<string, RobotsRules>();
const lastHit = new Map<string, number>();

async function get(url: string, accept: string): Promise<{ status: number; type: string; body: string }> {
  const host = new URL(url).host;
  const wait = (lastHit.get(host) ?? 0) + HOST_PAUSE_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastHit.set(host, Date.now());
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT, accept, "accept-language": "en-US,en;q=0.9" }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  // A redirect must stay on a vendor documentation host; the size cap is enforced while streaming, not after.
  if (!SOURCE_HOST_SET.has(new URL(res.url || url).host)) { await res.body?.cancel(); throw new Error(`redirected off the vendor hosts to ${new URL(res.url).host}`); }
  const chunks: Uint8Array[] = []; let size = 0;
  if (res.body) for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) { await res.body.cancel().catch(() => {}); throw new Error(`body over ${MAX_BYTES} bytes`); }
    chunks.push(chunk);
  }
  const buf = new Uint8Array(size); let off = 0; for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return { status: res.status, type: res.headers.get("content-type") ?? "", body: new TextDecoder().decode(buf) };
}

async function allowed(url: string): Promise<boolean> {
  const u = new URL(url);
  let rules = robotsCache.get(u.origin);
  if (!rules) {
    try { const r = await get(`${u.origin}/robots.txt`, "text/plain"); rules = parseRobots(r.status, r.body); }
    catch { rules = parseRobots(0, ""); }
    robotsCache.set(u.origin, rules);
  }
  return robotsVerdict(rules, url) === "allow";
}

/** Docs sites serve a Markdown twin at <url>.md; it is cleaner and is what most quotes were taken from. */
function candidates(url: string): { url: string; kind: TextLayer }[] {
  const u = new URL(url);
  const out: { url: string; kind: TextLayer }[] = [];
  if (!/\.[a-z0-9]{1,5}$/i.test(u.pathname) && !u.search && !u.pathname.endsWith("/")) out.push({ url: `${url}.md`, kind: "md" });
  // llms.txt files are Markdown too (Mistral): read them as Markdown, so link targets are stripped like on any .md page.
  // Read as HTML, a moved link target alone made all 102 Mistral quotes look gone (Dec 24, 2026).
  if (/\.(md|txt)$/i.test(u.pathname)) out.push({ url, kind: "md" });
  else out.push({ url, kind: "html-text" });
  return out;
}

type Layer = { layer: string; kind: TextLayer; from: string; missing: LifecycleEntry[] };

/**
 * The page's text layer that best backs its quotes. The Markdown twin is tried first; if any quote is missing there
 * (some sites serve stale twins), the HTML page is fetched too and the layer with fewer missing quotes wins.
 */
async function layerFor(url: string, entries: LifecycleEntry[]): Promise<Layer | { error: string }> {
  let lastError = "no candidate fetched", best: Layer | undefined;
  for (const c of candidates(url)) {
    if (!(await allowed(c.url))) { lastError = `robots.txt disallows ${c.url}`; continue; }
    try {
      const r = await get(c.url, c.kind === "md" ? "text/markdown, text/plain;q=0.9" : "text/html");
      if (r.status !== 200) { lastError = `HTTP ${r.status} from ${c.url}`; continue; }
      if (c.kind === "md" && /text\/html/i.test(r.type)) { lastError = `${c.url} served HTML`; continue; }
      const t = textLayer(r.body, c.kind);
      const loose = tableLoose(t.layer);
      const miss = entries.filter((e) => !quoteOnPage(t.layer, loose, e.source.quote, t.kind));
      if (!best || miss.length < best.missing.length) best = { layer: t.layer, kind: t.kind, from: c.url, missing: miss };
      if (!miss.length) break;
    } catch (e) { lastError = `${c.url}: ${e instanceof Error ? e.message : String(e)}`; }
  }
  return best ?? { error: lastError };
}

/**
 * Quotes of table rows are stored as cells joined with " | ", but an HTML table's text layer separates cells with
 * spaces (or nothing, on CSS-grid pages), and some quotes keep Markdown backticks. The strict check runs first; the fallback
 * compares both sides with table pipes, backticks and whitespace removed. Every other character must still match, in order.
 */
const tableLoose = (s: string) => s.replace(/[`|\s]/g, "");
function quoteOnPage(layer: string, loose: string, quote: string, kind: TextLayer): boolean {
  if (checkQuote(layer, quote, kind).ok) return true;
  const q = tableLoose(normQuote(quote, kind));
  return q.length > 0 && loose.includes(q);
}

/**
 * Vendors reword notes and reshape tables without changing a date (Google, Dec 2026; OpenAI added a column). When an
 * entry's quote is gone, look on the same page for one line, or up to four consecutive lines, that still names the id
 * and states the entry's own date, and (for an entry that says calls fail or are rerouted, without outcomeSource) still
 * says so. The shortest such passage, at most 300 characters, becomes the new quote. Nothing else about the entry
 * changes; the pull request lists every re-quote for the maintainer to compare. No passage: the entry goes stale as before.
 */
const NARROWED = /\bcannot\b|can't|no longer (?:available|served|accessible)|\bonly\b|\bexisting projects\b|\bfail/i;
function requote(layer: string, loose: string, kind: TextLayer, e: LifecycleEntry): string | undefined {
  const d = e.retirementDate ?? e.eolDate ?? e.deprecationDate;
  if (!d) return undefined;
  const idRe = tokenRe(e.cycle);
  const needs = !e.outcomeSource && e.onRetirement === "redirects" ? (q: string) => REDIRECT_WORDS.test(q) && !!e.replacement && looseText(q).includes(looseText(e.replacement))
    : !e.outcomeSource && e.onRetirement === "fails" ? (q: string) => FAIL_WORDS.test(q) : () => true;
  const lines = layer.split("\n");
  let best: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    for (let k = 1; k <= 4 && i + k <= lines.length; k++) {
      const q = lines.slice(i, i + k).join("\n").trim();
      if (!q || q.length > 300 || (best && q.length >= best.length)) continue;
      if (/<\/?[a-z][^>]*>/i.test(q)) continue; // never quote markup
      if (/^\s*>/m.test(q)) continue; // never quote a fragment of a callout box; its table row says the same
      // New failure wording on a reroute ("new projects cannot call it") changes what happens: a person must look.
      if (e.onRetirement === "redirects" && NARROWED.test(q) && !NARROWED.test(e.source.quote)) continue;
      if (!idRe.test(q) || !datesIn(q).has(d) || !needs(q) || !keepsReplacement(e.source.quote, q, e.cycle.split(" ")[0], e.replacement)) continue;
      if (!quoteOnPage(layer, loose, q, kind)) continue;
      best = q;
    }
  }
  return best;
}

if (!offline) {
  for (const [url, entries] of [...byUrl].sort(([a], [b]) => a.localeCompare(b))) {
    if (/\.pdf$/i.test(new URL(url).pathname)) { unreachable.push({ url, why: "PDF source: not machine-checked; review by hand" }); continue; }
    // Only vendor documentation hosts are fetched (the dataset lint enforces the same list on every entry).
    if (!entries.every(({ e }) => hostAllowed(e))) { unreachable.push({ url, why: "host not on the source allow-list; not fetched" }); continue; }
    const got = await layerFor(url, entries.map((x) => x.e));
    if ("error" in got) { unreachable.push({ url, why: got.error }); continue; }
    // Circuit breaker: too many quotes gone at once means a format change, not a vendor edit of every row. Nothing on the
    // page is re-quoted, marked stale or recovered; it is reported first, and the next run checks it again.
    // Count only quotes lost since the last run: entries already stale are old news and must not add up to a trip.
    const lostToday = got.missing.filter((e) => e.verification?.state !== "stale").length;
    const shift = formatShift(entries.length, lostToday);
    if (shift) shifted.push({ url, missing: lostToday, of: entries.length });
    // Re-quote what the vendor only reworded; what is left is really missing.
    const loose = tableLoose(got.layer);
    for (const e of shift ? [] : [...got.missing]) {
      const q = requote(got.layer, loose, got.kind, e);
      if (!q) continue;
      const old = e.source.quote;
      e.source = { ...e.source, quote: q, seenAt: today };
      if (!passesGates(evidenceGates(e))) { e.source = { ...e.source, quote: old }; continue; }
      requoted.push({ url, e, old });
      got.missing.splice(got.missing.indexOf(e), 1);
    }
    if (!shift) for (const e of got.missing) missing.push({ url, e });
    // Verification upkeep: a quote that left the page makes its entry stale; one that is back is re-gated.
    for (const { e } of shift ? [] : entries) {
      const st = e.verification?.state;
      if (got.missing.includes(e)) {
        if (st === "quote-checked" || st === "community" || st === "verified" || st === "machine") { e.verification = { ...e.verification!, state: "stale", staleSince: today }; staleFlips.push(e); }
      } else if (st === "stale") {
        e.verification = passesGates(evidenceGates(e)) ? { state: "quote-checked", method: "live-quote-match", by: "refresh-data", at: today } : { state: "machine", method: "migration", at: today };
        recovered.push(e);
      }
    }
    const { hash } = await layerHash(got.layer);
    const prev = state.pages[url];
    if (!prev || prev.hash !== hash) changed.push({ url, entries: entries.length, firstSeen: !prev });
    state.pages[url] = { hash, kind: got.kind, fetchedFrom: got.from, checkedAt: today, ...(prev && prev.hash !== hash ? { changedAt: today } : prev?.changedAt ? { changedAt: prev.changedAt } : {}) };
  }
  for (const url of Object.keys(state.pages)) if (!byUrl.has(url)) delete state.pages[url]; // no entry cites it any more

  // Outcome sentences ("requests fail", "routed to X") are re-checked too: a vendor can change its policy (launch fix P1).
  const outcomeByUrl = new Map<string, LifecycleEntry[]>();
  for (const doc of files.values()) for (const e of doc.entries) if (e.outcomeSource) outcomeByUrl.set(e.outcomeSource.url, [...(outcomeByUrl.get(e.outcomeSource.url) ?? []), e]);
  for (const [url, entries] of [...outcomeByUrl].sort(([a], [b]) => a.localeCompare(b))) {
    if (!entries.every((e) => hostAllowed({ upstream: e.upstream, source: { ...e.source, url } }))) { unreachable.push({ url, why: "outcome source host not on the allow-list; not fetched" }); continue; }
    const asSource = entries.map((e) => ({ ...e, source: { ...e.source, url, quote: e.outcomeSource!.quote } }));
    const got = await layerFor(url, asSource);
    if ("error" in got) { unreachable.push({ url, why: `outcome source: ${got.error}` }); continue; }
    for (const m of got.missing) outcomeMissing.push({ url, e: entries[asSource.indexOf(m)] });
  }
}

// ---------- 3. write data, state, report ----------
for (const [name, doc] of files) {
  if (doc.entries.some((e) => staleFlips.includes(e) || recovered.includes(e) || requoted.some((r) => r.e === e)) && today > doc.updatedAt) doc.updatedAt = today;
  writeFileSync(path.join(dataDir, name), JSON.stringify(doc, null, 2) + "\n");
}
if (!offline) writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");

const realChanges = changed.filter((c) => !c.firstSeen);
const all = [...files.values()].flatMap((d) => d.entries);
const in30 = new Date(Date.parse(today) + 30 * 864e5).toISOString().slice(0, 10);
const upcoming = all.filter((e) => { const d = e.retirementDate ?? e.eolDate; return d && d > today && d <= in30; })
  .sort((a, b) => (a.retirementDate ?? a.eolDate)!.localeCompare((b.retirementDate ?? b.eolDate)!));
const md = (s: string) => s.replace(/[|\\`*_[\]<>]/g, (c) => `\\${c}`);

const lines: string[] = [];
lines.push(`# Library refresh ${today}`, "");
lines.push(`${all.length} entries in ${files.size} files · ${byUrl.size} source pages${offline ? " (offline: sources not checked)" : ""}.`, "");
if (shifted.length) {
  lines.push(`## ⚠ Pages that look reformatted: nothing on them was marked stale`, "",
    `Each lost ${FORMAT_SHIFT.many} or more quotes in one day, ${FORMAT_SHIFT.minMissing} or more that are at least ${FORMAT_SHIFT.fraction * 100}% of the page, or every quote on a page that has ${FORMAT_SHIFT.wholePageMin} or more. That is a format change (or a reader bug), not a vendor editing every row. Their entries keep their state and keep warning. Open the page: if the vendor really removed the rows, edit the entries by hand; if the format changed, fix the reader (\`packages/ingest\`, \`scripts/refresh-data.ts\`).`, "",
    `| Page | Quotes missing |`, `|---|---|`);
  for (const s of shifted) lines.push(`| ${s.url} | ${s.missing} of ${s.of} |`);
  lines.push("");
}
lines.push(`| | Count |`, `|---|---|`,
  `| Statuses updated from dates | ${statusChanges.length} |`,
  `| Source pages changed since last check | ${realChanges.length} |`,
  `| Quotes re-taken from a reworded page (same id and date) | ${requoted.length} |`,
  `| Quotes no longer on their page | ${missing.length} |`,
  `| Outcome sentences no longer on their page | ${outcomeMissing.length} |`,
  `| Pages that could not be checked | ${unreachable.length} |`,
  `| Pages that look reformatted (circuit breaker; nothing marked stale) | ${shifted.length} |`,
  `| Entries marked stale (quote gone) / recovered | ${staleFlips.length} / ${recovered.length} |`,
  `| Retirements or end of life in the next 30 days | ${upcoming.length} |`, "");
if (realChanges.length) {
  lines.push(`## Pages that changed: read these for new announcements`, "");
  for (const c of realChanges) lines.push(`- ${c.url} (${c.entries} entries cite it)`);
  lines.push("");
}
if (outcomeMissing.length) {
  lines.push(`## Outcome sentences no longer on the page: re-check "fails" or "rerouted" for these`, "", `| Entry | Page |`, `|---|---|`);
  for (const m of outcomeMissing) lines.push(`| \`${md(m.e.cycle)}\` (${md(m.e.upstream)}) | ${m.url} |`);
  lines.push("");
}
if (requoted.length) {
  lines.push(`## Re-quoted: the vendor reworded the page, the id and the date are unchanged`, "", "Compare before merging: the new quote is the vendor's current wording. State and dates are untouched.", "", `| Entry | Date | New quote |`, `|---|---|---|`);
  const cut = (q: string) => md(q.replace(/\s+/g, " ").slice(0, 160));
  for (const r of requoted) lines.push(`| \`${md(r.e.cycle)}\` (${md(r.url.replace(/^https:\/\//, ""))}) | ${r.e.retirementDate ?? r.e.eolDate ?? r.e.deprecationDate} | ${cut(r.e.source.quote)} |`);
  lines.push("");
}
if (missing.length) {
  lines.push(`## Quotes no longer on the page: the vendor edited these rows`, "", `| Entry | Page |`, `|---|---|`);
  for (const m of missing) lines.push(`| \`${md(m.e.cycle)}\` (${md(m.e.upstream)}) | ${m.url} |`);
  lines.push("");
}
if (statusChanges.length) {
  lines.push(`## Statuses updated (applied in this pull request)`, "", `| Entry | Was | Now | Date |`, `|---|---|---|---|`);
  for (const c of statusChanges) lines.push(`| \`${md(c.e.cycle)}\` (${md(c.e.upstream)}) | ${c.from} | ${c.e.status} | ${c.e.retirementDate ?? c.e.eolDate ?? ""} |`);
  lines.push("");
}
if (upcoming.length) {
  lines.push(`## Coming up in the next 30 days`, "", `| Date | Entry | Replacement |`, `|---|---|---|`);
  for (const e of upcoming) lines.push(`| ${e.retirementDate ?? e.eolDate} | \`${md(e.cycle)}\` (${md(e.upstream)}) | ${md(e.replacement ?? "")} |`);
  lines.push("");
}
if (unreachable.length) {
  lines.push(`## Could not check`, "");
  for (const u of unreachable) lines.push(`- ${u.url}: ${md(u.why)}`);
  lines.push("");
}
const firstSeen = changed.filter((c) => c.firstSeen).length;
if (firstSeen) lines.push(`_${firstSeen} pages were checked for the first time; their hashes are the baseline for tomorrow._`, "");
// GitHub caps a pull request body at 65,536 characters; keep the report under it.
let report = lines.join("\n");
if (report.length > 60_000) report = report.slice(0, 60_000).replace(/\n[^\n]*$/, "") + "\n\n_Report truncated; run the script locally for the full list._\n";
writeFileSync(reportPath, report);

const reviewNeeded = shifted.length > 0 || realChanges.length > 0 || missing.length > 0 || outcomeMissing.length > 0 || requoted.length > 0;
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `review_needed=${reviewNeeded}\nstatus_changes=${statusChanges.length}\nformat_shift=${shifted.length}\n`);
console.log(`refresh-data ${today}: ${statusChanges.length} statuses updated · ${realChanges.length} pages changed · ${requoted.length} re-quoted · ${missing.length} quotes missing · ${unreachable.length} unreachable · ${upcoming.length} due in 30 days → ${reportPath}`);
