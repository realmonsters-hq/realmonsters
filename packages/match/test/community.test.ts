import { describe, expect, it } from "vitest";
// @ts-expect-error plain ESM module
import { contributors, decide, entryKey, fingerprint, parseCommands, rejectReason, tierOf } from "../../../scripts/community-tiers.mjs";

const entry = (over: Record<string, unknown> = {}) => ({
  upstream: "llm-model:openai/whisper-1", cycle: "whisper-1", status: "deprecated", retirementDate: "2027-02-26",
  source: { url: "https://platform.openai.com/docs/deprecations", quote: "2027-02-26 whisper-1 gpt-4o-transcribe", seenAt: "2026-12-11" },
  verification: { state: "quote-checked", method: "live-quote-match" }, ...over,
});
const check = (e: ReturnType<typeof entry>, by: string, kind = "confirm", extra = {}) =>
  ({ kind, key: entryKey(e), by, at: "2026-12-12", ref: `https://github.com/o/r/issues/1#issuecomment-${by.length}`, fp: fingerprint(e), url: e.source.url, ...extra });

describe("community checks", () => {
  it("names entries the way people type them", () => {
    expect(entryKey(entry())).toBe("openai/whisper-1");
    expect(entryKey({ upstream: "llm-model:azure/gpt-4o", cycle: "2024-08-06" })).toBe("azure/gpt-4o@2024-08-06");
    expect(entryKey({ upstream: "runtime:other/node", cycle: "20" })).toBe("other/node@20");
  });

  it("parses commands strictly, one per line", () => {
    const cmds = parseCommands("thanks!\n/confirm openai/whisper-1 https://platform.openai.com/docs/deprecations\n/dispute openai/whisper-1 https://platform.openai.com/docs/deprecations The page now says March 3\n/confirm x javascript:alert(1)\n/approve all");
    expect(cmds).toEqual([
      { kind: "confirm", key: "openai/whisper-1", url: "https://platform.openai.com/docs/deprecations", reason: undefined },
      { kind: "dispute", key: "openai/whisper-1", url: "https://platform.openai.com/docs/deprecations", reason: "The page now says March 3" },
    ]);
  });

  it("a confirmation must cite the entry's own vendor page; a dispute needs an allow-listed page and a reason", () => {
    const e = entry(), hostAllowed = (_: unknown, u: string) => u.startsWith("https://platform.openai.com/");
    expect(rejectReason({ kind: "confirm", key: "k", url: "https://platform.openai.com/docs/deprecations#x" }, e, { hostAllowed })).toBeNull();
    expect(rejectReason({ kind: "confirm", key: "k", url: "https://example.com/" }, e, { hostAllowed })).toMatch(/own vendor page/);
    expect(rejectReason({ kind: "dispute", key: "k", url: "https://example.com/", reason: "x" }, e, { hostAllowed })).toMatch(/allow-list/);
    expect(rejectReason({ kind: "dispute", key: "k", url: "https://platform.openai.com/x" }, e, { hostAllowed })).toMatch(/reason/);
    expect(rejectReason({ kind: "confirm", key: "k", url: e.source.url }, undefined, { hostAllowed })).toMatch(/no library entry/);
  });

  it("tiers: Spotter, Checker, Keeper", () => {
    expect(tierOf({})).toBe(0);
    expect(tierOf({ confirms: 1 })).toBe(1);
    expect(tierOf({ fixes: 2, reports: 1, confirms: 10 })).toBe(2);
    expect(tierOf({ fixes: 9, confirms: 9 })).toBe(1);
    expect(tierOf({ keeper: true })).toBe(3);
  });

  it("two confirmations promote only when one is from a Checker", () => {
    const e = entry();
    const two = [check(e, "ann"), check(e, "bob")];
    expect(decide(e, two, new Map([["ann", 1], ["bob", 1]]), "2026-12-13")).toBeNull();
    const next = decide(e, two, new Map([["ann", 2], ["bob", 1]]), "2026-12-13");
    expect(next).toMatchObject({ state: "community", method: "community-check", confirmedBy: ["ann", "bob"] });
    // the same person twice is one confirmation
    expect(decide(e, [check(e, "ann"), check(e, "ANN")], new Map([["ann", 2]]), "2026-12-13")).toBeNull();
  });

  it("a Keeper's confirmation marks the entry reviewed by a person", () => {
    const e = entry();
    expect(decide(e, [check(e, "kay")], new Map([["kay", 3]]), "2026-12-13")).toMatchObject({ state: "verified", method: "review", by: "kay" });
  });

  it("checks lapse when the vendor link or quote changes, and the entry returns to quote-checked", () => {
    const old = entry();
    const checks = [check(old, "ann"), check(old, "bob")];
    const changed = entry({ source: { ...old.source, quote: "2027-03-03 whisper-1" }, verification: { state: "community", method: "community-check", confirmedBy: ["ann", "bob"] } });
    const next = decide(changed, checks, new Map([["ann", 2], ["bob", 2]]), "2026-12-20");
    expect(next).toMatchObject({ state: "quote-checked" });
    expect(next.confirmedBy).toBeUndefined();
  });

  it("a dispute flags the entry and never changes its state; resolving it clears the flag", () => {
    const e = entry();
    const d = check(e, "dee", "dispute", { reason: "moved" });
    expect(decide(e, [d], new Map(), "2026-12-13")).toMatchObject({ state: "quote-checked", disputed: { at: "2026-12-12", ref: d.ref } });
    const flagged = entry({ verification: { state: "quote-checked", disputed: { at: "2026-12-12", ref: d.ref } } });
    expect(decide(flagged, [{ ...d, resolved: true }], new Map(), "2026-12-14")).toEqual({ state: "quote-checked" });
  });

  it("the board leaves out maintainers and people with nothing accepted", () => {
    const people = contributors({ checks: [{ kind: "confirm", by: "ann" }], fixes: { me: 5, bob: 3 }, reports: {}, keepers: ["kay"], exclude: ["me"] });
    expect(people.map((p: { handle: string; tier: number }) => [p.handle, p.tier]).sort()).toEqual([["ann", 1], ["bob", 1], ["kay", 3]]);
  });
});
