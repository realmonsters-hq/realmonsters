// Community checks: contributor tiers, the /confirm and /dispute commands, and what a set of checks does to an entry.
// Pure functions, no network. Used by scripts/community.ts (the collector), web/tools/contributors.mjs (the board and
// badges) and the tests. The rules are public on purpose: docs/contributing-data.md#community-checks explains them.
//
// What a check can and cannot do (decided 2026-12-11):
//   - Two /confirm from different people, at least one a Checker, promote "quote-checked" to "community".
//   - A Keeper's /confirm marks the entry "verified" (reviewed by a person). Keepers are invited by the maintainer.
//   - A /dispute flags the entry in every finding until the maintainer resolves it. It never hides a warning.
//   - A check counts only for the entry as it was when checked: if the vendor link or quote changes, old checks lapse.
import { createHash } from "node:crypto";

export const TIERS = [
  { level: 1, name: "Spotter", need: "One accepted report, fix or confirmation.", can: "Confirmations count toward promotion when a Checker also confirms." },
  { level: 2, name: "Checker", need: "3 merged fixes or accepted reports, and 10 recorded confirmations.", can: "Two confirmations, one from a Checker, mark an entry \"Confirmed by the community\"." },
  { level: 3, name: "Keeper", need: "Invited by the maintainer after sustained, careful checking.", can: "A Keeper's confirmation marks an entry \"Reviewed by a person\"." },
];
export const RULES = { checkerFixes: 3, checkerConfirms: 10, minAccountDays: 30, confirmsToPromote: 2, maxCommandsPerComment: 20 };
export const HANDLE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** 0 = not yet a contributor; 1 Spotter; 2 Checker; 3 Keeper. */
export function tierOf({ fixes = 0, reports = 0, confirms = 0, keeper = false }) {
  if (keeper) return 3;
  if (fixes + reports >= RULES.checkerFixes && confirms >= RULES.checkerConfirms) return 2;
  return fixes + reports + confirms > 0 ? 1 : 0;
}
export const tierName = (level) => TIERS.find((t) => t.level === level)?.name ?? null;

/**
 * The name people type for an entry: the upstream without its kind, plus "@cycle" when the cycle is not already its
 * last segment. "llm-model:openai/whisper-1" → "openai/whisper-1"; "llm-model:azure/gpt-4o" 2024-08-06 →
 * "azure/gpt-4o@2024-08-06"; "runtime:other/node" 20 → "other/node@20".
 */
export function entryKey(e) {
  const base = e.upstream.replace(/^[a-z-]+:/, "");
  const last = base.slice(base.lastIndexOf("/") + 1);
  return last === e.cycle ? base : `${base}@${e.cycle}`;
}

/** What a check is pinned to: the vendor link and quote as they were. A changed entry needs new checks. */
export const fingerprint = (e) => createHash("sha256").update(`${e.source.url}\n${e.source.quote}`).digest("hex").slice(0, 16);

const CMD = /^\/(confirm|dispute)[ \t]+([A-Za-z0-9][A-Za-z0-9._:@\/*-]{1,160})[ \t]+(https:\/\/[^\s<>"'`]{1,400})(?:[ \t]+(.{1,300}))?[ \t]*$/;
/** Commands in a comment, one per line. /dispute needs a reason after the link. */
export function parseCommands(body) {
  const out = [];
  for (const raw of String(body ?? "").split(/\r?\n/)) {
    const m = CMD.exec(raw.trim());
    if (!m) continue;
    const [, kind, key, url, reason] = m;
    out.push({ kind, key, url, reason: reason?.trim() || undefined });
    if (out.length >= RULES.maxCommandsPerComment) break;
  }
  return out;
}

const sameUrl = (a, b) => { try { const x = new URL(a), y = new URL(b); x.hash = y.hash = ""; return x.href.replace(/\/$/, "") === y.href.replace(/\/$/, ""); } catch { return false; } };

/**
 * Why a command cannot be recorded, or null when it can. `hostAllowed(entry, url)` is the vendor-host allow-list check.
 * A confirmation must cite the entry's own vendor page (the link the daily job re-reads), so it says "I read that page
 * and the date is right". A dispute may cite any allow-listed vendor page (the vendor may have moved the date elsewhere).
 */
export function rejectReason(cmd, entry, { hostAllowed }) {
  if (!entry) return `no library entry is named ${cmd.key}`;
  const st = entry.verification?.state;
  if (st === "candidate" || st === "retracted") return `${cmd.key} is not served, so it cannot be checked`;
  if (cmd.kind === "confirm" && !sameUrl(cmd.url, entry.source.url) && !(entry.outcomeSource && sameUrl(cmd.url, entry.outcomeSource.url))) return "a confirmation must link the entry's own vendor page";
  if (cmd.kind === "dispute" && !hostAllowed(entry, cmd.url)) return "a dispute must link a vendor page on the allow-list";
  if (cmd.kind === "dispute" && !cmd.reason) return "a dispute needs a short reason after the link";
  return null;
}

/**
 * What the recorded checks do to one entry. `checks` are records {kind, key, by, at, ref, fp, resolved?};
 * `tiers` maps a lowercased handle to its tier. Returns the new verification, or null when nothing changes.
 */
export function decide(entry, checks, tiers, today) {
  const fp = fingerprint(entry), key = entryKey(entry);
  const mine = checks.filter((c) => c.key === key && c.fp === fp && !c.resolved);
  const v = entry.verification ?? { state: "machine" };
  let next = { ...v };
  const confirms = [...new Map(mine.filter((c) => c.kind === "confirm").map((c) => [c.by.toLowerCase(), c])).values()];
  const keeper = confirms.find((c) => (tiers.get(c.by.toLowerCase()) ?? 0) >= 3);
  if (keeper && v.state !== "verified" && v.state !== "stale") next = { ...next, state: "verified", method: "review", by: keeper.by, at: today };
  else if (v.state === "quote-checked" && confirms.length >= RULES.confirmsToPromote && confirms.some((c) => (tiers.get(c.by.toLowerCase()) ?? 0) >= 2))
    next = { ...next, state: "community", method: "community-check", confirmedBy: confirms.map((c) => c.by).sort((a, b) => a.localeCompare(b)), at: today };
  else if (v.state === "community" && !(confirms.length >= RULES.confirmsToPromote && confirms.some((c) => (tiers.get(c.by.toLowerCase()) ?? 0) >= 2))) {
    // The entry changed since it was confirmed (or a confirmation was resolved away): back to quote-checked until re-confirmed.
    next = { ...next, state: "quote-checked", method: "live-quote-match", at: today };
    delete next.confirmedBy;
  }
  const dispute = mine.filter((c) => c.kind === "dispute").sort((a, b) => b.at.localeCompare(a.at))[0];
  if (dispute) next.disputed = { at: dispute.at, ref: dispute.ref };
  else delete next.disputed;
  return JSON.stringify(next) === JSON.stringify(v) ? null : next;
}

/** Per-contributor counts and tier. `fixes`/`reports` come from GitHub; confirms from the recorded checks. */
export function contributors({ checks = [], fixes = {}, reports = {}, keepers = [], exclude = [] }) {
  const ex = new Set(exclude.map((h) => h.toLowerCase())), keep = new Set(keepers.map((h) => h.toLowerCase()));
  const by = new Map();
  const get = (h) => { const k = h.toLowerCase(); if (!by.has(k)) by.set(k, { handle: h, fixes: 0, reports: 0, confirms: 0, disputes: 0 }); return by.get(k); };
  for (const [h, n] of Object.entries(fixes)) get(h).fixes += n;
  for (const [h, n] of Object.entries(reports)) get(h).reports += n;
  for (const c of checks) get(c.by)[c.kind === "confirm" ? "confirms" : "disputes"]++;
  for (const h of keepers) get(h);
  return [...by.values()]
    .filter((c) => HANDLE.test(c.handle) && !ex.has(c.handle.toLowerCase()))
    .map((c) => ({ ...c, tier: tierOf({ ...c, keeper: keep.has(c.handle.toLowerCase()) }) }))
    .filter((c) => c.tier > 0);
}
