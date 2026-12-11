import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../src/check.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DATA = path.join(ROOT, "fixtures/lifecycle"); // frozen 2026-11-08 snapshot
let dir: string, out: string[];
const run = async (...args: string[]) => {
  out = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((s: string | Uint8Array) => { out.push(String(s)); return true; });
  try { return await runCheck([dir, "--data", DATA, "--today", "2026-11-09", ...args]); } finally { spy.mockRestore(); }
};

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "rm-check-"));
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "src/llm.ts"), [
    `export const A = "claude-sonnet-4-5-20250929";`,   // in the frozen data: deprecated, retires 2026-11-30
    `export const B = "o1-preview";`,                   // retired 2025-07-28
    `export const C = "grok-9-imaginary";`,             // not in the library
  ].join("\n"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("realmonsters check", () => {
  it("default fail-on none: exit 0 even with Critical risks", async () => {
    expect(await run("--quiet")).toBe(0);
    expect(out.join("")).toMatch(/Critical/);
  });
  it("--fail-on high: exit 1 when a High or Critical risk is open", async () => {
    expect(await run("--fail-on", "high", "--quiet")).toBe(1);
    expect(out.join("")).toMatch(/fail-on high: \d+ at or above/);
  });
  it("bad options are usage errors (exit 2)", async () => {
    expect(await runCheck(["--fail-on", "sometimes"])).toBe(2);
    expect(await runCheck(["--today", "tomorrow"])).toBe(2);
  });
  it("says what it checked, lists model ids the library does not know, and warns on stale data", async () => {
    await run("--today", "2027-01-15");
    const text = out.join("");
    expect(text).toMatch(/of 3 model ids are in the library/);
    expect(text).toContain("Not in the library yet: grok-9-imaginary");
    expect(text).toMatch(/Warning: the lifecycle data is \d+ days old/);
  });
  it("writes SARIF 2.1.0 with one result per location and safe relative paths", async () => {
    const f = path.join(dir, "out.sarif");
    await run("--sarif", f, "--quiet");
    const s = JSON.parse(await readFile(f, "utf8"));
    expect(s.version).toBe("2.1.0");
    const run0 = s.runs[0];
    expect(run0.tool.driver.name).toBe("realMonsters");
    expect(run0.results.length).toBeGreaterThan(0);
    for (const r of run0.results) {
      expect(r.locations[0].physicalLocation.artifactLocation.uri).toBe("src/llm.ts");
      expect(["error", "warning", "note"]).toContain(r.level);
      expect(run0.tool.driver.rules.some((x: { id: string }) => x.id === r.ruleId)).toBe(true);
    }
  });
  it("never prints a line that starts a GitHub Actions workflow command", async () => {
    await run();
    expect(out.join("").split("\n").some((l) => l.startsWith("::"))).toBe(false);
  });
});
