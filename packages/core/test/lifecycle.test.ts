import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LifecycleFile } from "../src/index.js";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../data/lifecycle");
const files = readdirSync(DIR).filter((f) => f.endsWith(".json"));
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^(package|runtime|container-image|github-action|github-runner|llm-model|api-host):[a-z-]+\/.+$/;

describe("lifecycle dataset", () => {
  // packages.json left the public library on 2026-12-10 (round-2 N1): it mirrored the alpha testers' stacks.
  it("has the three files", () => expect(files.sort()).toEqual(["llm-models.json", "platforms.json", "runtimes.json"]));
  for (const f of files) {
    const doc = JSON.parse(readFileSync(path.join(DIR, f), "utf8")) as LifecycleFile;
    it(`${f}: schema, ids, dates, sources`, () => {
      expect(doc.schema).toBe("realmonsters.lifecycle/0.2");
      expect(doc.entries.length).toBeGreaterThan(0);
      for (const e of doc.entries) {
        const at = `${f} ${e.upstream} ${e.cycle}`;
        expect(e.upstream, at).toMatch(ID);
        expect(e.cycle, at).toBeTruthy();
        for (const k of ["releaseDate", "deprecationDate", "eolDate", "retirementDate"] as const) if (e[k]) expect(e[k], `${at} ${k}`).toMatch(ISO);
        expect(e.source.url, at).toMatch(/^https:\/\//);
        expect(e.source.quote.trim().length, at).toBeGreaterThan(3); // vendor table cells can be short ("May 2025")
        expect(e.source.seenAt, at).toMatch(ISO);
        expect(e.verification?.state, at).toMatch(/^(candidate|machine|quote-checked|verified|stale|retracted)$/);
        expect((e as { verified?: unknown }).verified, at).toBeUndefined();
      }
    });
  }
});

describe("lifecycle dataset integrity (what the daily refresh must keep true)", () => {
  const all = files.flatMap((f) => (JSON.parse(readFileSync(path.join(DIR, f), "utf8")) as LifecycleFile).entries.map((e) => ({ f, e })));
  const models = all.filter(({ e }) => e.upstream.startsWith("llm-model:"));
  const eco = (u: string) => u.slice(u.indexOf(":") + 1, u.indexOf("/"));
  // Model ids, cycles and replacements reach coding agents and reports: plain characters only, no markup or control codes.
  const SAFE = /^[A-Za-z0-9][A-Za-z0-9 ._:@\/*+-]{0,119}$/;

  it("every model replacement is itself an entry of the same ecosystem", () => {
    const known = new Set(models.map(({ e }) => `${eco(e.upstream)}|${e.cycle}`));
    const bad = models.filter(({ e }) => e.replacement && !known.has(`${eco(e.upstream)}|${e.replacement}`)).map(({ e }) => `${e.upstream} ${e.cycle} -> ${e.replacement}`);
    expect(bad).toEqual([]);
  });
  it("no duplicate upstream + cycle + type", () => {
    const seen = new Set<string>(), dups: string[] = [];
    for (const { e } of all) { const k = `${e.upstream}|${e.cycle}|${e.type ?? ""}`; if (seen.has(k)) dups.push(k); seen.add(k); }
    expect(dups).toEqual([]);
  });
  it("an earliest possible date is only on a model the vendor has deprecated (docs/library.md#support-floors)", () => {
    const bad = all.filter(({ e }) => e.dateBasis === "earliest-possible" && e.status !== "deprecated" && e.status !== "retired").map(({ e }) => `${e.upstream} ${e.cycle} ${e.status}`);
    expect(bad).toEqual([]);
  });
  it("stored statuses agree with the dates as of the file's updatedAt", () => {
    const bad: string[] = [];
    for (const f of files) {
      const doc = JSON.parse(readFileSync(path.join(DIR, f), "utf8")) as LifecycleFile;
      for (const e of doc.entries) {
        if (e.retirementDate && e.retirementDate <= doc.updatedAt && e.status !== "retired") bad.push(`${e.cycle} ${e.status} retires ${e.retirementDate}`);
        if (e.status === "retired" && e.retirementDate && e.retirementDate > doc.updatedAt) bad.push(`${e.cycle} retired before ${e.retirementDate}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("model ids, cycles and replacements use a safe character set; quotes fit the 300-character cap", () => {
    const bad = models.filter(({ e }) => !SAFE.test(e.upstream) || !SAFE.test(e.cycle) || (e.replacement !== undefined && !SAFE.test(e.replacement))).map(({ e }) => `${e.upstream} ${e.cycle}`);
    expect(bad).toEqual([]);
    expect(all.filter(({ e }) => e.source.quote.length > 300).map(({ e }) => e.cycle)).toEqual([]);
  });
});
