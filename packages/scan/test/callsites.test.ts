import { describe, it, expect, beforeAll } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "../src/scan.js";
import { packageOf, jsImports, pyImports } from "../src/callsites.js";
import { npmPackageLock, pnpmLock, yarnLock, tomlPackageLock } from "../src/lockfiles.js";
import type { Inventory } from "@realmonsters/core";

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../fixtures/northwind");
let inv: Inventory;
const find = (id: string) => inv.upstreams.find((u) => u.id === id)!;
beforeAll(async () => { inv = await scan(FIXTURE); });

describe("packageOf", () => {
  it("maps specifiers to package names", () => {
    expect(packageOf("react")).toBe("react");
    expect(packageOf("react-dom/client")).toBe("react-dom");
    expect(packageOf("@xyflow/react")).toBe("@xyflow/react");
    expect(packageOf("@anthropic-ai/sdk/resources")).toBe("@anthropic-ai/sdk");
    expect(packageOf("./local")).toBeNull();
    expect(packageOf("node:http")).toBeNull();
    expect(packageOf("#internal")).toBeNull();
  });
});

describe("jsImports", () => {
  it("finds static, type, require, dynamic and re-export forms with symbols", () => {
    const src = `import Anthropic from "@anthropic-ai/sdk";
import { ReactFlow, type Node } from "@xyflow/react";
import * as R from "react";
const { Pool } = require("pg");
const m = await import("@notionhq/client");
export * from "vitest";
import x = require("vite");`;
    const hits = jsImports("a.ts", src);
    const by = (p: string) => hits.find((h) => h.pkg === p)!;
    expect(by("@anthropic-ai/sdk").site).toEqual({ file: "a.ts", line: 1, symbol: "Anthropic" });
    expect(by("@xyflow/react").site.symbol).toBe("ReactFlow, Node");
    expect(by("react").site.symbol).toBe("* as R");
    expect(by("pg").site.symbol).toBe("require");
    expect(by("@notionhq/client").site.symbol).toBe("dynamic import");
    expect(by("vitest").site.symbol).toBe("re-export");
    expect(by("vite").site.line).toBe(7);
  });
  it("ignores non-JS files and survives syntax errors", () => {
    expect(jsImports("a.py", "import x")).toEqual([]);
    expect(() => jsImports("b.ts", "import { from 'x'")).not.toThrow();
  });
});

describe("pyImports", () => {
  it("finds import and from-import, maps dist names", () => {
    const hits = pyImports("s.py", "from ortools.sat.python import cp_model\nimport numpy as np, yaml\nfrom __future__ import annotations");
    expect(hits.map((h) => h.pkg)).toEqual(["ortools", "numpy", "pyyaml"]);
    expect(hits[0].site).toEqual({ file: "s.py", line: 1, symbol: "cp_model" });
  });
});

describe("lockfiles", () => {
  it("npm v3 top-level only", () => {
    const r = npmPackageLock(JSON.stringify({ packages: { "": {}, "node_modules/a": { version: "1.0.0" }, "node_modules/@s/b": { version: "2.0.0" }, "node_modules/a/node_modules/c": { version: "3.0.0" } } }));
    expect(r.map((x) => `${x.name}@${x.version}`)).toEqual(["a@1.0.0", "@s/b@2.0.0"]);
  });
  it("pnpm v9 importers", () => {
    const y = `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      react:\n        specifier: ^19.2.0\n        version: 19.2.1\n      '@xyflow/react':\n        specifier: ^12\n        version: 12.3.6(react@19.2.1)\npackages:\n  react@19.2.1:\n    resolution: {}\n`;
    expect(pnpmLock(y).map((x) => `${x.name}@${x.version}`)).toEqual(["react@19.2.1", "@xyflow/react@12.3.6"]);
  });
  it("yarn v1", () => {
    const y = `"react@^19.2.0":\n  version "19.2.1"\n\n"@xyflow/react@^12":\n  version "12.3.6"\n`;
    expect(yarnLock(y).map((x) => `${x.name}@${x.version}`)).toEqual(["react@19.2.1", "@xyflow/react@12.3.6"]);
  });
  it("poetry/uv", () => {
    expect(tomlPackageLock(`[[package]]\nname = "OR_Tools"\nversion = "9.15.6400"\n`)).toEqual([{ ecosystem: "pypi", name: "or-tools", version: "9.15.6400", line: 2 }]);
  });
});

describe("scan: call sites on the fixture", () => {
  it("resolves lockfile versions over manifest ranges", () => {
    expect(find("package:npm/react").version).toBe("19.2.1");
    expect(find("package:npm/react").versionSource).toBe("lockfile");
    expect(find("package:npm/@xyflow/react").version).toBe("12.3.6");
    expect(inv.upstreams.some((u) => u.name === "scheduler")).toBe(false);
  });
  it("attaches import call sites to declared packages", () => {
    const sdk = find("package:npm/@anthropic-ai/sdk").callSites;
    expect(sdk).toContainEqual({ file: "src/agents/summarize.ts", line: 1, symbol: "Anthropic" });
    expect(sdk.some((c) => c.file === "server/lazy.ts" && c.symbol === "re-export")).toBe(true);
    expect(find("package:npm/@xyflow/react").callSites[0]).toEqual({ file: "src/ui/FlowEditor.tsx", line: 1, symbol: "ReactFlow, Background, Node" });
    expect(find("package:npm/pg").callSites[0].symbol).toBe("require");
    expect(find("package:npm/@notionhq/client").callSites.some((c) => c.symbol === "dynamic import")).toBe(true);
    expect(find("package:pypi/ortools").callSites[0]).toEqual({ file: "optimizer/solve.py", line: 1, symbol: "cp_model" });
  });
  it("model IDs have call sites equal to their literals", () => {
    const m = find("llm-model:anthropic/claude-sonnet-4-5-20250929");
    expect(m.callSites.length).toBeGreaterThanOrEqual(2);
    expect(m.callSites.every((c) => c.symbol === "claude-sonnet-4-5-20250929")).toBe(true);
  });
});
