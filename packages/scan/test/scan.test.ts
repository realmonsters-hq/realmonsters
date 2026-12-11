import { describe, it, expect, beforeAll } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "../src/scan.js";
import { redact } from "../src/redact.js";
import type { Inventory } from "@realmonsters/core";

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../fixtures/northwind");
let inv: Inventory;
let json: string;
const find = (id: string) => inv.upstreams.find((u) => u.id === id);

beforeAll(async () => { inv = await scan(FIXTURE); json = JSON.stringify(inv); });

describe("scan: inventory shape", () => {
  it("has the schema and only a basename root", () => {
    expect(inv.schema).toBe("realmonsters.inventory/0.1");
    expect(inv.root).toBe("northwind");
    expect(inv.root).not.toContain("/");
  });
  it("finds npm packages with declared versions", () => {
    expect(find("package:npm/react")?.evidence.some((e) => e.token === "react@^19.2.0")).toBe(true); // declared range kept as evidence; lockfile version wins
    expect(find("package:npm/@anthropic-ai/sdk")).toBeTruthy();
    expect(find("package:npm/@xyflow/react")).toBeTruthy();
    expect(find("package:npm/vitest")).toBeTruthy();
  });
  it("finds python packages", () => {
    expect(find("package:pypi/ortools")?.version).toBe("9.15.6400");
  });
  it("finds runtimes from engines, .nvmrc, Dockerfile and workflow", () => {
    const node = find("runtime:other/node");
    expect(node).toBeTruthy();
    expect(node!.evidence.length).toBeGreaterThanOrEqual(3);
    expect(find("runtime:other/python")).toBeTruthy();
    expect(find("runtime:other/postgres")?.version).toBe("14");
  });
  it("finds container images and GitHub Actions", () => {
    expect(find("container-image:docker/node")?.version).toBe("20-slim");
    expect(find("github-action:github-actions/actions/checkout")?.version).toBe("v4");
    expect(find("github-runner:github-actions/ubuntu-latest")).toBeTruthy();
  });
  it("finds LLM model IDs with file:line evidence", () => {
    const m = find("llm-model:anthropic/claude-sonnet-4-5-20250929");
    expect(m).toBeTruthy();
    expect(m!.evidence.some((e) => e.file === "src/agents/summarize.ts" && e.line === 4)).toBe(true);
    expect(m!.evidence.some((e) => e.file === "src/config/models.ts")).toBe(true);
    expect(find("llm-model:openai/gpt-4o-mini")).toBeTruthy();
  });
  it("finds external API hosts and skips noise hosts", () => {
    expect(find("api-host:other/api.notion.com")).toBeTruthy();
    expect(find("api-host:other/api.anthropic.com")).toBeTruthy();
    expect(inv.upstreams.some((u) => u.name === "example.com")).toBe(false);
  });
});

describe("scan: never leaks", () => {
  it("does not read real .env files", () => {
    expect(json).not.toContain("REAL_DB_PASSWORD");
  });
  it("does not include secrets that appear in source or .env.example", () => {
    expect(json).not.toContain("sk-ant-api03-");
    expect(json).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(json).not.toContain("ghp_");
    expect(json).not.toContain("hunter2");
    expect(inv.stats.redactions).toBeGreaterThan(0);
  });
  it("evidence tokens are never whole source lines", () => {
    for (const u of inv.upstreams) for (const e of u.evidence) {
      expect(e.token.length).toBeLessThan(160);
      expect(e.token).not.toMatch(/\bconst\b|\bimport\b|\breturn\b/);
    }
  });
});

describe("redact", () => {
  it("redacts known credential shapes", () => {
    for (const s of [
      "AKIAIOSFODNN7EXAMPLE",
      "ghp_" + "a".repeat(36),
      "ghs_" + "b".repeat(500),
      "github_pat_" + "c".repeat(60),
      "sk-ant-api03-" + "d".repeat(40),
      "sk-proj-" + "e".repeat(40),
      "xoxb-123-456-" + "f".repeat(20),
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      "-----BEGIN RSA PRIVATE KEY-----",
      "postgres://app:hunter2@db.internal:5432/app",
      "api_key = 'abcdefghijklmnop'",
    ]) expect(redact(s).redacted, s).toBe(true);
  });
  it("leaves ordinary tokens alone", () => {
    for (const s of ["react@^19.2.0", "claude-sonnet-4-5-20250929", "api.notion.com", "node 22"]) expect(redact(s).redacted, s).toBe(false);
  });
});
