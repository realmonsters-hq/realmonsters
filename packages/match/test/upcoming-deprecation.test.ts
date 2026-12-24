import { describe, expect, it } from "vitest";
import { toChangeItem } from "../src/changes.js";
import { FAIL_WORDS, formatShift, keepsReplacement, tokenRe } from "../src/gates.js";
import { match } from "../src/match.js";
import type { Inventory } from "@realmonsters/core";

const inv = { schema: "realmonsters.inventory/0.1", root: "app", generatedAt: "2026-12-19T00:00:00Z", scanner: { name: "t", version: "0" }, files: 1,
  upstreams: [{ id: "llm-model:cohere/parse-v5.0", kind: "llm-model", ecosystem: "cohere", name: "parse-v5.0", versions: [], versionConflict: false,
    evidence: [{ file: "app/src/parse.ts", line: 1, kind: "literal" }], callSites: [] }] } as unknown as Inventory;
const item = (type: string, deprecationDate: string) => toChangeItem({ upstream: "llm-model:cohere/parse-v5.0", cycle: "parse-v5.0", status: "deprecated", type, deprecationDate,
  replacement: "parse-v5.1", source: { url: "https://docs.cohere.com/docs/deprecations.md", quote: `${deprecationDate} parse-v5.0 parse-v5.1`, seenAt: "2026-12-19" }, verification: { state: "verified", method: "review", by: "t", at: "2026-12-19" } } as never)!;
const risk = (type: string, date: string) => match(inv, [item(type, date)], { tenant: "t", today: "2026-12-19" }).risks[0];

describe("an upcoming deprecation date (N11: calls keep working after it)", () => {
  it("is Medium within 90 days and Low further out, never High", () => {
    expect(risk("deprecation", "2027-02-15").severityLabel).toBe("medium");
    expect(risk("deprecation", "2027-06-30").severityLabel).toBe("low");
    expect(risk("deprecation", "2027-02-15").whyThisSeverity).toMatch(/calls keep working/);
  });
  it("leaves breaking changes to their own rules", () => {
    expect(risk("breaking", "2027-02-15").severity).toBeGreaterThanOrEqual(4);
  });
});

describe("re-quote keeps the named replacement", () => {
  it("passes when the replacement is still named, fails when the vendor changed it", () => {
    expect(keepsReplacement("x | Dec 12, 2025 | gemini-4-live", "x | Dec 12, 2025 | gemini-4-live (GA)", "x", "gemini-4-live")).toBe(true);
    expect(keepsReplacement("x | Dec 12, 2025 | gemini-4-live", "x | Dec 12, 2025 | gemini-live-1", "x", "gemini-4-live")).toBe(false);
  });
  it("is not satisfied by the entry's own id or by a longer id", () => {
    expect(keepsReplacement("gpt-3.5-turbo-0613 | gpt-3.5-turbo", "gpt-3.5-turbo-0613 | gpt-4o-mini", "gpt-3.5-turbo-0613", "gpt-3.5-turbo")).toBe(false);
    expect(keepsReplacement("m | gpt-4.1", "m | gpt-4.1-mini", "m", "gpt-4.1")).toBe(false);
  });
  it("keeps every alternative, and does nothing when the old quote never named one", () => {
    expect(keepsReplacement("a | 24.x or 26.x", "a | 26.x", "a", "24.x or 26.x")).toBe(false);
    expect(keepsReplacement("a | 24.x or 26.x", "a | 24.x or 26.x", "a", "24.x or 26.x")).toBe(true);
    expect(keepsReplacement("On Oct 1 Node.js 20 is disabled", "Node.js 20 is disabled on Oct 1", "20", "24.x or 26.x")).toBe(true);
  });
});

describe("evidence words", () => {
  it("an id is a whole token: 3.25 is not inside 3.25.0, but a sentence-ending period is fine", () => {
    expect(tokenRe("3.25").test("| 3.25.0 | 2028-11-01")).toBe(false);
    expect(tokenRe("3.25").test("v3.25 is supported until 2028.")).toBe(false);
    expect(tokenRe("3.25").test("Branch 3.25. Ends 2028-11-01")).toBe(true);
    expect(tokenRe("gpt-4.1").test("use gpt-4.1-mini")).toBe(false);
  });
  it("a shutdown with no rerouting says calls fail", () => {
    expect(FAIL_WORDS.test("were shut down on December 15, 2026, with no automatic rerouting")).toBe(true);
    expect(FAIL_WORDS.test("will be shut down. Requests reroute to x")).toBe(false);
  });
});

describe("refresh circuit breaker", () => {
  it("flags a page that loses many quotes at once, not a normal day's edits", () => {
    expect(formatShift(102, 50)).toBe(true);   // Mistral, Dec 24, 2026
    expect(formatShift(169, 4)).toBe(false);   // a busy normal day
    expect(formatShift(1, 1)).toBe(false);     // a one-entry page losing its row is a real edit
    expect(formatShift(20, 4)).toBe(false);    // 20% but fewer than 5
    expect(formatShift(40, 5)).toBe(false);    // 5 but only 12.5%
    expect(formatShift(30, 5)).toBe(true);     // 5 and 16.7%
    expect(formatShift(400, 10)).toBe(true);   // 10 at once, however big the page
    expect(formatShift(3, 3)).toBe(true);      // a whole small page
    expect(formatShift(2, 2)).toBe(false);
  });
});
