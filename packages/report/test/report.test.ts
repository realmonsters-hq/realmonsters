import { describe, it, expect, beforeAll } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "../../scan/src/scan.js";
import { loadChangeItems } from "../../match/src/changes.js";
import { match } from "../../match/src/match.js";
import { weeklyMarkdown, weeklySlack } from "../src/report.js";
import type { MatchResult } from "@realmonsters/core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
let res: MatchResult, md: string;
beforeAll(async () => {
  const inv = await scan(path.join(ROOT, "fixtures/northwind"));
  res = match(inv, loadChangeItems(path.join(ROOT, "fixtures/lifecycle")), { tenant: "northwind", today: "2026-11-08" },
    [{ name: "acme-plant-1", runtimes: { node: "20.18.0", postgres: "14.12", python: "3.10.12" } }]);
  md = weeklyMarkdown(res);
});

describe("weekly report", () => {
  it("has at most three action items, most urgent first", () => {
    const actions = md.split("## Act this week")[1].split("## Also open")[0];
    expect((actions.match(/^### \d\./gm) ?? []).length).toBeLessThanOrEqual(3);
    expect(actions.indexOf("High · PostgreSQL 14")).toBeLessThan(actions.indexOf("High · claude-sonnet-4-5"));
    expect(actions).toContain("claude-sonnet-4-5");
  });
  it("every action quotes the vendor with a URL and a date, and names an IDE prompt", () => {
    const actions = md.split("## Also open")[0];
    const n = (actions.match(/^### \d\./gm) ?? []).length;
    expect((actions.match(/^> ".+" — <https:\/\/\S+>, seen \d{4}-\d{2}-\d{2}$/gm) ?? []).length).toBe(n);
    expect((actions.match(/plan the migration for rsk_[0-9a-f]{10}/g) ?? []).length).toBe(n);
  });
  it("uses plain vocabulary only", () => {
    expect(md).not.toMatch(/monster|kaiju|kraken|troll|goblin|slain|hunt/i);
  });
  it("Slack payload is valid Block Kit shape", () => {
    const s = weeklySlack(res);
    expect(s.text).toContain("High");
    expect((s.blocks[0] as any).type).toBe("header");
    expect(JSON.stringify(s).length).toBeLessThan(50_000);
  });
});
