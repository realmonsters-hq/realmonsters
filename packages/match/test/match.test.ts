import { describe, it, expect, beforeAll } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "../../scan/src/scan.js";
import { loadChangeItems, toChangeItem } from "../src/changes.js";
import { match, type Install } from "../src/match.js";
import { onCycle, olderThanCycle, daysBetween } from "../src/versions.js";
import type { MatchResult, Inventory } from "@realmonsters/core";
import { subjectId } from "@realmonsters/core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const INSTALLS: Install[] = [
  { name: "acme-plant-1", owner: "infra", runtimes: { node: "20.18.0", postgres: "14.12", python: "3.10.12", ubuntu: "22.04" } },
  { name: "borealis", owner: "infra", runtimes: { node: "22.11.0", postgres: "16.4", python: "3.12.3" } },
];
let inv: Inventory, res: MatchResult;
const byTitle = (t: string) => res.risks.find((r) => r.title.includes(t));

beforeAll(async () => {
  inv = await scan(path.join(ROOT, "fixtures/northwind"));
  res = match(inv, loadChangeItems(path.join(ROOT, "fixtures/lifecycle")), { tenant: "northwind", today: "2026-11-08" }, INSTALLS);
});

describe("versions", () => {
  it("cycle matching", () => {
    expect(onCycle("20-slim", "20")).toBe(true);
    expect(onCycle("20.18.0", "20")).toBe(true);
    expect(onCycle(">=22", "22")).toBe(true);
    expect(onCycle("3.10.12", "3.10")).toBe(true);
    expect(onCycle("3.1", "3.10")).toBe(false);
    expect(onCycle("14.12", "14")).toBe(true);
    expect(onCycle("latest", "20")).toBe(false);
    expect(olderThanCycle("^0.52.0", "1")).toBe(true);
    expect(olderThanCycle("26.1.0", "26")).toBe(false);
    expect(daysBetween("2026-11-08", "2026-11-30")).toBe(22);
  });
});

describe("change items", () => {
  it("are global and stable", () => {
    const a = loadChangeItems(path.join(ROOT, "fixtures/lifecycle")), b = loadChangeItems(path.join(ROOT, "fixtures/lifecycle"));
    expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
    expect(a.every((c) => /^chg_[0-9a-f]{10}$/.test(c.id))).toBe(true);
  });
  it("info entries are not change items; new breaking majors apply to older cycles", () => {
    expect(toChangeItem({ upstream: "runtime:other/node", cycle: "24", status: "maintenance", type: "info", source: { url: "https://x", quote: "q", seenAt: "2026-11-06" }, verified: true })).toBeNull();
    const ts7 = toChangeItem({ upstream: "package:npm/typescript", cycle: "7", status: "supported", type: "breaking", source: { url: "https://x", quote: "q", seenAt: "2026-11-06" }, verified: true })!;
    expect(ts7.appliesTo).toBe("older-cycles");
    expect(ts7.subject).toBe("pkg:npm/typescript");
  });
});

describe("match on the northwind fixture", () => {
  it("uses canonical subjects and rsk_ ids", () => {
    expect(subjectId({ kind: "package", ecosystem: "npm", name: "react" })).toBe("pkg:npm/react");
    expect(res.risks.every((r) => /^rsk_[0-9a-f]{10}$/.test(r.id))).toBe(true);
    expect(new Set(res.risks.map((r) => r.id)).size).toBe(res.risks.length);
  });
  it("the Sonnet 4.5 retirement is High at 22 days (Critical only within 14) with three call sites", () => {
    const r = byTitle("claude-sonnet-4-5-20250929")!;
    expect(r.severityLabel).toBe("high");
    expect(r.severity).toBe(4);
    const late = match(inv, loadChangeItems(path.join(ROOT, "fixtures/lifecycle")), { tenant: "northwind", today: "2026-11-20" }, INSTALLS);
    expect(late.risks.find((x) => x.title.includes("claude-sonnet-4-5"))!.severityLabel).toBe("critical");
    expect(r.daysToDeadline).toBe(22);
    expect(r.recommendedTarget).toBeUndefined();               // not named in the vendor quote (N12)
    expect(r.possibleReplacement).toBe("claude-sonnet-5-5");
    expect(r.locations.map((l) => l.file)).toContain("src/agents/summarize.ts");
  });
  it("runtime EOLs evaluate every version, including installs", () => {
    const node20 = byTitle("Node.js 20 is past end of life")!;
    expect(node20.severityLabel).toBe("high");
    expect(node20.locations.some((l) => l.install === "acme-plant-1")).toBe(true);
    expect(node20.locations.some((l) => l.file === "Dockerfile")).toBe(true);
    expect(node20.locations.some((l) => l.install === "borealis")).toBe(false);
    const pg14 = byTitle("PostgreSQL 14")!;
    expect(pg14.severityLabel).toBe("high");
    expect(pg14.daysToDeadline).toBe(4);
    expect(res.risks.some((r) => r.title.startsWith("PostgreSQL 16"))).toBe(false); // info / unverified
  });
  it("platform-wide wildcards collapse to one unknown-usage risk shown as Info", () => {
    const gh = res.risks.filter((r) => r.title.startsWith("GitHub Actions: node20"));
    expect(gh).toHaveLength(1);
    expect(gh[0].usage).toBe("unknown");
    expect(gh[0].severityLabel).toBe("info");
    expect(gh[0].whyThisSeverity).toMatch(/platform-wide/);
  });
  it("declared-but-unimported tooling drops a level; previews are Info", () => {
    expect(byTitle("Vite 8")!.usage).toBe("declared");
    expect(byTitle("Vite 9")!.severityLabel).toBe("info");
  });
  it("unverified change items are withheld unless asked for", () => {
    expect(res.stats.unverifiedSkipped).toBeGreaterThan(0);
    const all = match(inv, loadChangeItems(path.join(ROOT, "fixtures/lifecycle")), { tenant: "northwind", today: "2026-11-08", includeUnverified: true }, INSTALLS);
    expect(all.risks.length).toBeGreaterThanOrEqual(res.risks.length);
  });
  it("orders by severity, then soonest upcoming deadline", () => {
    const highs = res.risks.filter((r) => r.severityLabel === "high");
    expect(highs[0].title).toContain("PostgreSQL 14");
    expect(highs[1].title).toContain("claude-sonnet-4-5");
  });
  it("is deterministic for a fixed date", () => {
    const again = match(inv, loadChangeItems(path.join(ROOT, "fixtures/lifecycle")), { tenant: "northwind", today: "2026-11-08" }, INSTALLS);
    expect(again.risks.map((r) => r.id)).toEqual(res.risks.map((r) => r.id));
  });
  it("version ranges are declared, not confirmed; API hosts give unknown usage; supported-line deprecations are titled honestly", () => {
    const node22 = byTitle("Node.js 22 end of life")!;
    expect(node22.matchedVersions).toContain(">=22");
    const sbom = res.risks.find((r) => r.title.includes("dependency-graph/sbom"));
    if (sbom) expect(sbom.usage).toBe("unknown");
    expect(res.risks.some((r) => /^TypeScript 5 deprecated$|^Node\.js 24 deprecated$/.test(r.title))).toBe(false);
  });
});

describe("references only in tests, fixtures, docs or examples", () => {
  const changes = () => loadChangeItems(path.join(ROOT, "fixtures/lifecycle"));
  const retired = () => changes().find((c) => c.subject.startsWith("model:") && c.deadlineKind === "retirement" && c.deadline! < "2026-11-01" && !c.subject.endsWith("*"))!;
  const invWith = (files: string[]): Inventory => {
    const [eco, ...name] = retired().subject.slice("model:".length).split("/");
    return { schema: "realmonsters.inventory/0.1", root: "app", generatedAt: "2026-11-09T00:00:00Z", scanner: { name: "t", version: "0" }, files: files.length,
      upstreams: [{ id: `llm-model:${eco}/${name.join("/")}`, kind: "llm-model", ecosystem: eco, name: name.join("/"), versions: [], versionConflict: false,
        evidence: files.map((f, i) => ({ file: f, line: i + 1, kind: "literal" })), callSites: [] }] } as unknown as Inventory;
  };
  const riskFor = (files: string[]) => match(invWith(files), changes(), { tenant: "t", today: "2026-11-09" }).risks.find((r) => r.changeItemId === retired().id);

  it("a retired model in production code is Critical", () => {
    const r = riskFor(["app/src/llm.ts"]);
    expect(r?.severityLabel).toBe("critical");
    expect(r?.usage).toBe("confirmed");
  });
  it("the same model only in tests, fixtures and docs is declared and capped at Medium, so no issue is filed", () => {
    const r = riskFor(["app/test/hostile.test.ts", "app/fixtures/x.json", "app/docs/models.md", "app/src/llm.spec.ts", "app/evals/run.py"]);
    expect(r?.usage).toBe("declared");
    expect(r!.severity).toBeLessThanOrEqual(3);
    expect(r!.whyThisSeverity).toContain("only found in tests, fixtures, docs or examples");
  });
  it("one production reference keeps it confirmed", () => {
    expect(riskFor(["app/test/a.test.ts", "app/src/llm.ts"])?.usage).toBe("confirmed");
  });
});

describe("non-production judged per matching line", () => {
  it("Node 20 only in fixtures is not High just because Node 24 runs in production", async () => {
    const inv = { schema: "realmonsters.inventory/0.1", root: "app", generatedAt: "2026-11-09T00:00:00Z", scanner: { name: "t", version: "0" }, files: 2,
      upstreams: [{ id: "runtime:node/node", kind: "runtime", ecosystem: "node", name: "node", versions: ["20", "24"], versionConflict: true, callSites: [],
        evidence: [{ file: "app/.nvmrc", line: 1, kind: "runtime-file", version: "24" }, { file: "app/fixtures/old/Dockerfile", line: 1, kind: "dockerfile", version: "20" }] }] } as unknown as Inventory;
    const r = match(inv, loadChangeItems(path.join(ROOT, "fixtures/lifecycle")), { tenant: "t", today: "2026-11-09" }).risks.find((x) => x.title.startsWith("Node.js 20"));
    expect(r?.usage).toBe("declared");
    expect(r!.severity).toBeLessThanOrEqual(3);
  });
  it("a repo named docs is not demoted when paths carry the repo name (hosted merge)", async () => {
    const { isNonProductionPath } = await import("../src/match.js");
    expect(isNonProductionPath("docs/src/llm.ts", true)).toBe(false);
    expect(isNonProductionPath("app/docs/models.md", true)).toBe(true);
    expect(isNonProductionPath("src/llm.ts")).toBe(false);
  });
});
