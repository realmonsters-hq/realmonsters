// Protocol tests: spawn the server over stdio exactly as a client would.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
let proc: ChildProcessWithoutNullStreams;
const pending = new Map<number, (v: any) => void>();
let nextId = 1;
const call = (method: string, params?: unknown) => new Promise<any>((resolve) => {
  const id = nextId++; pending.set(id, resolve);
  proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }) + "\n");
});
const tool = async (name: string, args: unknown = {}) => (await call("tools/call", { name, arguments: args })).result;

beforeAll(() => {
  proc = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "packages/mcp/src/server.ts"), "--repo", path.join(ROOT, "fixtures/northwind"), "--data", path.join(ROOT, "fixtures/lifecycle"), "--today", "2026-11-08"], { cwd: ROOT });
  createInterface({ input: proc.stdout }).on("line", (l) => { const m = JSON.parse(l); pending.get(m.id)?.(m); pending.delete(m.id); });
});
afterAll(() => proc.kill());

describe("local MCP server", () => {
  it("negotiates the protocol version and advertises tools and prompts", async () => {
    const r = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    expect(r.result.protocolVersion).toBe("2025-06-18");
    expect(r.result.capabilities.tools).toBeTruthy();
    const old = await call("initialize", { protocolVersion: "1999-01-01" });
    expect(old.result.protocolVersion).toBe("2025-11-25");
  });
  it("lists exactly the four read-only tools", async () => {
    const r = await call("tools/list");
    expect(r.result.tools.map((t: any) => t.name)).toEqual(["list_risks", "get_risk", "get_impact", "check_upgrade"]);
    expect(r.result.tools.every((t: any) => t.annotations.readOnlyHint === true && t.annotations.destructiveHint === false && t.annotations.openWorldHint === false)).toBe(true);
  });
  it("list_risks puts the most urgent High risks first (Medium and above by default)", async () => {
    const r = await tool("list_risks", { limit: 3 });
    expect(r.isError).toBe(false);
    expect(r.structuredContent.risks[0].title).toContain("PostgreSQL 14");
    expect(r.structuredContent.risks.map((x: any) => x.title).join(" ")).toContain("claude-sonnet-4-5-20250929");
    expect(r.structuredContent.risks.every((x: any) => x.severity >= 3)).toBe(true);
    expect(r.structuredContent.risks).toHaveLength(3);
  });
  it("get_risk and get_impact return evidence and locations, never source", async () => {
    const first = (await tool("list_risks", { limit: 5 })).structuredContent.risks.find((x: any) => x.title.includes("claude-sonnet-4-5")).risk_id;
    const risk = (await tool("get_risk", { risk_id: first })).structuredContent;
    expect(risk.evidence.source_url).toMatch(/^https:\/\//);
    // The frozen quote does not name claude-sonnet-5-5, so it is offered as a possibility, never as the target (N12).
    expect(risk.recommended_target).toBeNull();
    expect(risk.possible_replacement_not_named_by_vendor).toBe("claude-sonnet-5-5");
    expect(risk.checked).toMatch(/person/);
    const impact = (await tool("get_impact", { risk_id: first })).structuredContent;
    expect(impact.used_at.map((u: any) => u.file)).toContain("src/agents/summarize.ts");
    expect(JSON.stringify(impact)).not.toMatch(/messages\.create|import Anthropic|max_tokens/);
  });
  it("check_upgrade gives verdicts consistent with the risks", async () => {
    const v = async (subject: string, version?: string) => (await tool("check_upgrade", { subject, ...(version ? { version } : {}) })).structuredContent.verdict;
    expect(await v("runtime:node", "20")).toBe("avoid");
    expect(await v("runtime:node", "24")).not.toBe("avoid");   // our own Node 20 advice says move to 24 or 26
    expect(await v("runtime:node", "26")).toBe("ok_with_deadline");
    expect(await v("runtime:node")).toBe("unknown");           // needs a version
    expect(await v("model:anthropic/claude-sonnet-4-5-20250929")).toBe("avoid");
    expect(await v("model:anthropic/claude-opus-4-5-20251101")).not.toBe("avoid");
    expect(await v("pkg:npm/typescript", "5")).not.toBe("avoid");
    expect(await v("action:actions/checkout", "v7")).not.toBe("avoid"); // platform-wide items never decide one action
    expect(await v("pkg:npm/left-pad")).toBe("unknown");
  });
  it("rejects bad input without crashing", async () => {
    expect((await tool("get_risk", { risk_id: "../../etc/passwd" })).isError).toBe(true);
    expect((await call("tools/call", { name: "write_file", arguments: {} })).error.code).toBe(-32602);
    expect((await call("resources/read", { uri: "file:///etc/passwd" })).error.code).toBe(-32601);
    expect((await call("ping")).result).toEqual({});
  });
  it("serves the plan_migration prompt", async () => {
    const r = await call("prompts/get", { name: "plan_migration", arguments: { risk_id: "rsk_0123456789" } });
    expect(r.result.messages[0].content.text).toContain("rsk_0123456789");
    expect((await call("prompts/get", { name: "plan_migration", arguments: { risk_id: "nope" } })).error).toBeTruthy();
  });
});
