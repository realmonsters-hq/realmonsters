// Full-library smoke test: the frozen fixtures keep behavior tests stable, so this one runs the matcher over the LIVE
// library with an inventory that uses every model id in it, and checks invariants that must hold for any data.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import type { Inventory, LifecycleFile } from "@realmonsters/core";
import { changeItemsFrom } from "../src/changes-core.js";
import { match } from "../src/match.js";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/lifecycle");
const files: LifecycleFile[] = readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(DIR, f), "utf8")));
const TODAY = "2026-12-10";
const models = files.flatMap((f) => f.entries).filter((e) => e.upstream.startsWith("llm-model:"));
/** The id code would carry: the exact upstream name, or for a family pattern (trailing *) the entry's cycle. */
const idOf = (e: { upstream: string; cycle: string }) => {
  const name = e.upstream.slice(e.upstream.indexOf("/") + 1);
  return name.endsWith("*") ? e.cycle : name;
};
const inv = {
  schema: "realmonsters.inventory/0.1", root: "app", generatedAt: `${TODAY}T00:00:00Z`, scanner: { name: "t", version: "0" }, files: 1,
  upstreams: models.map((e, i) => {
    const eco = e.upstream.slice("llm-model:".length).split("/")[0];
    // Azure pins a version in deployment config ("gpt-4o" + "2024-08-06"); give each Azure id its version, as IaC would.
    const version = eco === "azure-openai" && / /.test(e.cycle) ? e.cycle.split(" ")[1] : undefined;
    return { id: `llm-model:${eco}/${idOf(e)}`, kind: "llm-model", ecosystem: eco, name: idOf(e), versions: version ? [version] : [], versionConflict: false,
      evidence: [{ file: version ? "infra/main.bicep" : "src/llm.ts", line: i + 1, kind: "literal", token: e.cycle, ...(version ? { version } : {}) }], callSites: [] };
  }),
} as unknown as Inventory;
const changes = changeItemsFrom(files, TODAY);
const res = match(inv, changes, { tenant: "smoke", today: TODAY, includeUnverified: true });

describe("live library smoke test", () => {
  it("produces findings", () => expect(res.risks.length).toBeGreaterThan(100));
  it("never says calls fail unless the vendor says calls fail and the retirement date has passed", () => {
    const byId = new Map(changes.map((c) => [c.id, c]));
    const bad = res.risks.filter((r) => /calls to it fail/.test(r.whyThisSeverity)).filter((r) => {
      const c = byId.get(r.changeItemId)!;
      return !(c.deadlineKind === "retirement" && c.deadline! <= TODAY && c.onRetirement === "fails");
    }).map((r) => r.title);
    expect(bad).toEqual([]);
  });
  it("a deprecation date alone never yields High or Critical", () => {
    const byId = new Map(changes.map((c) => [c.id, c]));
    const bad = res.risks.filter((r) => r.severity >= 4 && byId.get(r.changeItemId)!.deadlineKind === "deprecation" && r.type !== "security").map((r) => r.title);
    expect(bad).toEqual([]);
  });
  it("no Critical from a date the vendor has not committed to, or from a reroute", () => {
    const byId = new Map(changes.map((c) => [c.id, c]));
    const bad = res.risks.filter((r) => r.severity === 5).filter((r) => { const c = byId.get(r.changeItemId)!; return c.onRetirement === "redirects" || (c.dateBasis !== undefined && c.dateBasis !== "vendor"); }).map((r) => r.title);
    expect(bad).toEqual([]);
  });
  it("at most one Azure version fires for an Azure model seen without a version", () => {
    const noVersion = { ...inv, upstreams: [{ id: "llm-model:azure-openai/gpt-4o", kind: "llm-model", ecosystem: "azure-openai", name: "gpt-4o", versions: [], versionConflict: false,
      evidence: [{ file: "src/a.ts", line: 1, kind: "literal" }], callSites: [] }] } as unknown as Inventory;
    const r = match(noVersion, changes, { tenant: "smoke", today: TODAY });
    expect(r.risks.length).toBeLessThanOrEqual(1);
    if (r.risks.length) expect(r.risks[0].whyThisSeverity).toMatch(/Azure version not found/);
  });
  it("every model id in the library is reachable by the matcher (its own entry matches it)", () => {
    const hit = new Set(res.risks.flatMap((r) => r.subjects));
    const dated = models.filter((e) => e.type && e.type !== "info");
    const unreachable = dated.filter((e) => !hit.has(`model:${e.upstream.slice("llm-model:".length).split("/")[0]}/${idOf(e)}`)).map((e) => `${e.upstream} ${e.cycle}`);
    expect(unreachable).toEqual([]);
  });
});
