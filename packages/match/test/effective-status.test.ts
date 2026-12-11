import { describe, expect, it } from "vitest";
import { effectiveStatus, type LifecycleEntry } from "@realmonsters/core";
import { changeItemsFrom, lifecycleIndex } from "../src/changes-core.js";

const src = { url: "https://example.com/deprecations", quote: "gpt-x | 2026-12-11", seenAt: "2026-11-08" };

describe("effectiveStatus: status follows the dates, not the stored field", () => {
  it("retires a deprecated model on its retirement date, not before", () => {
    const e = { status: "deprecated" as const, retirementDate: "2026-12-11" };
    expect(effectiveStatus(e, "2026-12-10")).toBe("deprecated");
    expect(effectiveStatus(e, "2026-12-11")).toBe("retired");
  });
  it("moves a supported release line to eol once its eolDate passes", () => {
    expect(effectiveStatus({ status: "supported", eolDate: "2026-11-12" }, "2026-12-10")).toBe("eol");
    expect(effectiveStatus({ status: "maintenance", eolDate: "2027-04-30" }, "2026-12-10")).toBe("maintenance");
  });
  it("never moves a line backwards and leaves undated lines alone", () => {
    expect(effectiveStatus({ status: "retired", retirementDate: "2030-01-01" }, "2026-12-10")).toBe("retired");
    expect(effectiveStatus({ status: "eol" }, "2026-12-10")).toBe("eol");
    expect(effectiveStatus({ status: "preview" }, "2026-12-10")).toBe("preview");
  });
});

describe("change items and lifecycle lines use the effective status", () => {
  const entry: LifecycleEntry = { upstream: "llm-model:openai/gpt-x", cycle: "gpt-x", status: "deprecated", type: "eol", retirementDate: "2026-12-11", source: src, verification: { state: "verified" as const, method: "legacy" as const } };
  const files = [{ schema: "realmonsters.lifecycle/0.1" as const, updatedAt: "2026-11-08", entries: [entry] }];
  it("reports the stored status before the date and retired after it", () => {
    expect(changeItemsFrom(files, "2026-12-10")[0].status).toBe("deprecated");
    expect(changeItemsFrom(files, "2026-12-12")[0].status).toBe("retired");
    expect(lifecycleIndex(files, "2026-12-12")[0].status).toBe("retired");
  });
  it("keeps the change id stable across the status flip", () => {
    expect(changeItemsFrom(files, "2026-12-10")[0].id).toBe(changeItemsFrom(files, "2026-12-12")[0].id);
  });
});

describe("model matching: the most specific pattern wins", async () => {
  const { match } = await import("../src/match.js");
  const item = (subject: string, id: string, retirementDate: string) => ({
    id, subject, cycle: subject, appliesTo: "subject" as const, type: "eol" as const, title: `${subject} retires ${retirementDate}`, status: "deprecated" as const,
    deadline: retirementDate, evidence: src, verification: { state: "verified" as const }, verified: true,
  });
  const inv = (ids: string[]) => ({
    schema: "realmonsters.inventory/0.1", scannedAt: "2026-12-10T00:00:00Z", root: ".", stats: {},
    upstreams: ids.map((id) => ({ id: `llm-model:openai/${id}`, kind: "llm-model", ecosystem: "openai", name: id, evidence: [{ file: "src/a.ts", line: 1, token: id }], callSites: [] })),
  }) as never;
  const changes = [item("model:openai/gpt-4o*", "chg_aaaaaaaaaa", "2027-01-14"), item("model:openai/gpt-4o-mini", "chg_bbbbbbbbbb", "2027-03-01")];
  it("gives gpt-4o-mini only its own dates, not the gpt-4o family's", () => {
    const r = match(inv(["gpt-4o-mini"]), changes, { tenant: "t", today: "2026-12-10" });
    expect(r.risks.map((x) => x.changeItemId)).toEqual(["chg_bbbbbbbbbb"]);
  });
  it("still applies the family pattern to ids with no more specific entry", () => {
    const r = match(inv(["gpt-4o-2024-08-06"]), changes, { tenant: "t", today: "2026-12-10" });
    expect(r.risks.map((x) => x.changeItemId)).toEqual(["chg_aaaaaaaaaa"]);
  });
});

describe("a deprecation date is not a shutdown (N11)", async () => {
  const { match } = await import("../src/match.js");
  const { toChangeItem } = await import("../src/changes-core.js");
  const inv = { schema: "realmonsters.inventory/0.1", scannedAt: "2026-12-10T00:00:00Z", root: ".", stats: {},
    upstreams: [{ id: "llm-model:cohere/command-r-03-2024", kind: "llm-model", ecosystem: "cohere", name: "command-r-03-2024", evidence: [{ file: "src/a.ts", line: 1, token: "x" }], callSites: [] }] } as never;
  const deprecatedOnly = toChangeItem({ upstream: "llm-model:cohere/command-r-03-2024", cycle: "command-r-03-2024", status: "deprecated", type: "deprecation",
    deprecationDate: "2025-09-15", source: src, verification: { state: "verified" as const, method: "legacy" as const } }, "2026-12-10")!;
  it("a model deprecated long ago, with no shutdown date, is not Critical and never says calls fail", () => {
    expect(deprecatedOnly.deadlineKind).toBe("deprecation");
    const r = match(inv, [deprecatedOnly], { tenant: "t", today: "2026-12-10" }).risks[0];
    expect(r.severity).toBeLessThanOrEqual(2);
    expect(r.whyThisSeverity).toMatch(/no shutdown date announced/);
    expect(r.whyThisSeverity).not.toMatch(/calls to it fail/);
  });
  it("the same model with a passed retirement date is Critical", () => {
    const retiredItem = toChangeItem({ upstream: "llm-model:cohere/command-r-03-2024", cycle: "command-r-03-2024", status: "deprecated", type: "eol",
      deprecationDate: "2025-09-15", retirementDate: "2026-11-01", source: src, verification: { state: "verified" as const, method: "legacy" as const } }, "2026-12-10")!;
    expect(match(inv, [retiredItem], { tenant: "t", today: "2026-12-10" }).risks[0].severityLabel).toBe("critical");
  });
});

describe("round-2 severity rules", async () => {
  const { match } = await import("../src/match.js");
  const { changeItemsFrom } = await import("../src/changes-core.js");
  const V = { state: "quote-checked" as const, method: "live-quote-match" as const };
  const inv = (id: string) => ({ schema: "realmonsters.inventory/0.1", scannedAt: "2026-12-10T00:00:00Z", root: ".", stats: {},
    upstreams: [{ id, kind: "llm-model", ecosystem: id.split(":")[1].split("/")[0], name: id.split("/").pop(), evidence: [{ file: "src/a.ts", line: 1, token: "x" }], callSites: [] }] }) as never;
  const run = (entries: LifecycleEntry[], id: string, today = "2026-12-10") =>
    match(inv(id), changeItemsFrom([{ schema: "realmonsters.lifecycle/0.2", updatedAt: today, entries }], today), { tenant: "t", today }).risks[0];
  const q = (s: string) => ({ url: "https://example.com", quote: s, seenAt: "2026-12-10" });

  it("N9: a model retiring in 91–180 days with confirmed usage is Medium", () => {
    const r = run([{ upstream: "llm-model:openai/m1", cycle: "m1", status: "deprecated", type: "eol", retirementDate: "2027-04-09", source: q("m1 2027-04-09"), verification: V }], "llm-model:openai/m1");
    expect(r.severityLabel).toBe("medium");
  });
  it("N3: a past retirement that reroutes is High, says calls keep being answered, never 'calls fail'", () => {
    const r = run([{ upstream: "llm-model:google/m2", cycle: "m2", status: "retired", type: "eol", retirementDate: "2026-12-01", replacement: "m3", onRetirement: "redirects",
      source: q("m2 requests are rerouted to m3 on 2026-12-01"), verification: V }], "llm-model:google/m2");
    expect(r.severityLabel).toBe("high");
    expect(r.whyThisSeverity).toMatch(/answered by m3/);
    expect(r.title).toMatch(/rerouted to m3/);
  });
  it("N3: a past retirement with unknown behavior stays Critical but does not claim calls fail", () => {
    const r = run([{ upstream: "llm-model:openai/m4", cycle: "m4", status: "retired", type: "eol", retirementDate: "2026-12-01", source: q("m4 2026-12-01"), verification: V }], "llm-model:openai/m4");
    expect(r.severityLabel).toBe("critical");
    expect(r.whyThisSeverity).toMatch(/does not say whether calls fail or are rerouted/);
  });
  it("N6: an earliest-possible date is capped at High, worded as 'no earlier than', and never flips to retired", () => {
    const e: LifecycleEntry = { upstream: "llm-model:google/m5", cycle: "m5", status: "deprecated", type: "eol", retirementDate: "2026-12-15", dateBasis: "earliest-possible", source: q("m5 2026-12-15"), verification: V };
    const r = run([e], "llm-model:google/m5");
    expect(r.severityLabel).toBe("high");
    expect(r.title).toMatch(/no earlier than 2026-12-15/);
    expect(r.whyThisSeverity).toMatch(/as few as 5 days/);
    expect(effectiveStatus(e, "2027-01-01")).toBe("deprecated");
  });
  it("N2: an undated alias takes its snapshot's date, labeled inferred, capped at High", () => {
    const r = run([
      { upstream: "llm-model:openai/m6", cycle: "m6", status: "deprecated", type: "deprecation", aliasOf: "m6-2024-01-01", source: q("m6 deprecated"), verification: V },
      { upstream: "llm-model:openai/m6-2024-01-01", cycle: "m6-2024-01-01", status: "deprecated", type: "eol", retirementDate: "2026-12-20", source: q("m6-2024-01-01 2026-12-20"), verification: V },
    ], "llm-model:openai/m6");
    expect(r.title).toMatch(/m6 \(alias of m6-2024-01-01\) snapshot retires 2026-12-20/);
    expect(r.whyThisSeverity).toMatch(/inferred; the vendor gives no date for the alias/);
    expect(r.severityLabel).toBe("high");
  });
  it("N12: a replacement the quote does not name is a possibility, not the target", () => {
    const r = run([{ upstream: "llm-model:openai/m7", cycle: "m7", status: "deprecated", type: "eol", retirementDate: "2026-12-20", replacement: "m8", source: q("m7 2026-12-20"), verification: V }], "llm-model:openai/m7");
    expect(r.recommendedTarget).toBeUndefined();
    expect(r.possibleReplacement).toBe("m8");
  });
  it("N7: machine entries stay capped at Low; quote-checked entries are not", () => {
    const base = { upstream: "llm-model:openai/m9", cycle: "m9", status: "deprecated" as const, type: "eol" as const, retirementDate: "2026-12-12", source: q("m9 2026-12-12") };
    expect(run([{ ...base, verification: { state: "machine" } }], "llm-model:openai/m9").severityLabel).toBe("low");
    expect(run([{ ...base, verification: V }], "llm-model:openai/m9").severityLabel).toBe("critical");
  });
});
