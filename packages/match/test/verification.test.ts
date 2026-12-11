import { describe, it, expect } from "vitest";
import type { Inventory, LifecycleFile, Verification } from "@realmonsters/core";
import { verificationOf } from "@realmonsters/core";
import { changeItemsFrom, lifecycleIndex, legacyChangeId } from "../src/changes-core.js";
import { match } from "../src/match.js";
import { checkUpgrade } from "../../mcp/src/tools.js";

const TODAY = "2026-11-09";
// A model retiring in 10 days (Critical when verified and used) and two dated ids under one wildcard.
const entry = (verification?: Verification, extra: Record<string, unknown> = {}) => ({
  upstream: "llm-model:anthropic/claude-test-1*", cycle: "claude-test-1", status: "deprecated" as const, type: "eol" as const,
  retirementDate: "2026-11-19", replacement: "claude-test-2",
  source: { url: "https://example.test/deprecations", quote: "claude-test-1 | Deprecated | November 19, 2026", seenAt: TODAY },
  ...(verification ? { verification } : { verified: true }), ...extra,
});
const file = (...entries: ReturnType<typeof entry>[]): LifecycleFile => ({ schema: "realmonsters.lifecycle/0.2", updatedAt: TODAY, entries });
const inv: Inventory = {
  schema: "realmonsters.inventory/0.1", root: "app", generatedAt: `${TODAY}T00:00:00Z`, scanner: { name: "t", version: "0" }, files: 2,
  upstreams: ["claude-test-1", "claude-test-1-20260101"].map((name, i) => ({
    id: `llm-model:anthropic/${name}`, kind: "llm-model", ecosystem: "anthropic", name, versions: [], versionConflict: false, callSites: [],
    evidence: [{ file: `app/src/llm${i}.ts`, line: 3, kind: "literal" }],
  })),
} as unknown as Inventory;
const run = (f: LifecycleFile, today = TODAY) => match(inv, changeItemsFrom([f]), { tenant: "t", today });

describe("verification record", () => {
  it("pre-0.2 booleans never claim a person checked them: true reads as machine (served, capped at Low)", () => {
    expect(verificationOf({ verified: true })).toEqual({ state: "machine", method: "legacy" });
    expect(verificationOf({ verified: false })).toEqual({ state: "candidate", method: "legacy" });
    const [c] = changeItemsFrom([file(entry())]);
    expect(c.verified).toBe(false);
    expect(c.verification.state).toBe("machine");
  });
  it("a persisted id wins; without one the legacy hash is used (and migration freezes it)", () => {
    expect(changeItemsFrom([file(entry(undefined, { id: "chg_7q3k9v2m4x1a" }))])[0].id).toBe("chg_7q3k9v2m4x1a");
    expect(changeItemsFrom([file(entry())])[0].id).toBe(legacyChangeId(entry()));
  });
});

describe("matcher by state", () => {
  it("verified: full severity, one risk per change listing every matched subject", () => {
    const r = run(file(entry({ state: "verified", by: "maintainer", method: "self-review" }))).risks;
    expect(r).toHaveLength(1);
    expect(r[0].severityLabel).toBe("critical");
    expect(r[0].subjects).toEqual(["model:anthropic/claude-test-1", "model:anthropic/claude-test-1-20260101"]);
    expect(r[0].locations).toHaveLength(2);
    expect(r[0].verification).toBe("verified");
  });
  it("the rsk_ id depends on tenant and change only, not on which subjects matched", () => {
    const both = run(file(entry({ state: "verified" }))).risks[0].id;
    const one = match({ ...inv, upstreams: inv.upstreams.slice(1) }, changeItemsFrom([file(entry({ state: "verified" }))]), { tenant: "t", today: TODAY }).risks[0].id;
    expect(one).toBe(both);
  });
  it("machine: served, capped at Low, labelled", () => {
    const res = run(file(entry({ state: "machine" })));
    expect(res.risks[0].severityLabel).toBe("low");
    expect(res.risks[0].whyThisSeverity).toContain("no person has reviewed it");
  });
  it("candidate and retracted are never served", () => {
    for (const state of ["candidate", "retracted"] as const) {
      const res = run(file(entry({ state })));
      expect(res.risks).toEqual([]);
      expect(res.stats.unverifiedSkipped).toBe(1);
    }
  });
  it("stale keeps serving for 14 days, then is withheld while the deadline is ahead", () => {
    const f = (since: string) => file(entry({ state: "stale", staleSince: since }, { retirementDate: "2027-06-01" }));
    expect(run(f("2026-11-01")).risks[0].whyThisSeverity).toContain("source unreachable or changed since 2026-11-01");
    const late = run(f("2026-10-01"));
    expect(late.risks).toEqual([]);
    expect(late.stats.staleWithheld).toBe(1);
  });
  it("a past-deadline item is never withheld, however long it has been stale (vendors prune retired rows)", () => {
    const res = run(file(entry({ state: "stale", staleSince: "2026-01-01" }, { retirementDate: "2026-06-01", status: "retired" })));
    expect(res.risks).toHaveLength(1);
    expect(res.risks[0].severityLabel).toBe("critical");
  });
});

describe("check_upgrade by state", () => {
  const verdict = (v: Verification) => {
    const f = file(entry(v));
    return checkUpgrade(changeItemsFrom([f]), TODAY, "model:anthropic/claude-test-1", undefined, lifecycleIndex([f]));
  };
  it("only verified or stale data can say avoid", () => {
    expect(verdict({ state: "verified" }).verdict).toBe("avoid");
    expect(verdict({ state: "stale", staleSince: TODAY }).verdict).toBe("avoid");
  });
  it("machine data lowers the verdict to ok_with_deadline and is flagged unverified", () => {
    const r = verdict({ state: "machine" });
    expect(r.verdict).toBe("ok_with_deadline");
    expect(r.changes.every((c: { unverified: boolean }) => c.unverified)).toBe(true);
  });
  it("candidate data is not used at all", () => {
    expect(verdict({ state: "candidate" }).verdict).toBe("unknown");
  });
});
