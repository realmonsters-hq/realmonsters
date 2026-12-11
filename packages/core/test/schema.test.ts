// The published JSON Schema and the code must agree: same states, statuses, types, bases and field names.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const schema = JSON.parse(readFileSync(path.join(ROOT, "schemas/lifecycle-0.2.schema.json"), "utf8"));
const entry = schema.$defs.entry;
const coreSrc = readFileSync(path.join(ROOT, "packages/core/src/index.ts"), "utf8");
const union = (name: string) => [...(new RegExp(`export type ${name} = ([^;]+);`).exec(coreSrc)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();

describe("lifecycle JSON Schema matches the code", () => {
  it("enums", () => {
    expect([...entry.properties.verification.properties.state.enum].sort()).toEqual(union("VerificationState"));
    expect([...entry.properties.status.enum].sort()).toEqual(union("LifecycleStatus"));
    expect([...entry.properties.dateBasis.enum].sort()).toEqual(union("DateBasis"));
    expect([...entry.properties.onRetirement.enum].sort()).toEqual(union("OnRetirement"));
  });
  it("every field of every live entry is declared, and required fields are present", () => {
    const dir = path.join(ROOT, "data/lifecycle");
    const declared = new Set(Object.keys(entry.properties));
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const doc = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
      expect(doc.schema).toBe(schema.properties.schema.const);
      for (const e of doc.entries) {
        expect(Object.keys(e).filter((k) => !declared.has(k)), `${f} ${e.cycle}`).toEqual([]);
        for (const k of entry.required) expect(e[k], `${f} ${e.cycle} ${k}`).toBeDefined();
        expect(Object.keys(e.source).filter((k) => !(k in entry.properties.source.properties))).toEqual([]);
        expect(Object.keys(e.verification).filter((k) => !(k in entry.properties.verification.properties))).toEqual([]);
      }
    }
  });
});
