// The GitHub Action runs in other people's CI with their GITHUB_TOKEN. These are its safety properties.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const yml = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../action.yml"), "utf8");
const code = yml.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");

describe("action.yml", () => {
  it("is a composite action whose third-party steps are pinned to full commit SHAs", () => {
    expect(code).toMatch(/using: composite/);
    for (const u of [...code.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1])) expect(u, u).toMatch(/@[0-9a-f]{40}$/);
  });
  it("never interpolates ${{ }} expressions into shell code (inputs go through env)", () => {
    const shell = code.split(/\n\s+- /).filter((s) => /\brun:/.test(s)).map((s) => s.slice(s.indexOf("run:")));
    for (const s of shell) expect(s).not.toMatch(/\$\{\{/);
  });
  it("runs the bundle under --permission with reads, one write directory, and no network, process or worker grants", () => {
    const cmd = (/node --permission[\s\S]*?realmonsters\.mjs/.exec(code) ?? [""])[0];
    expect(cmd).toMatch(/--allow-fs-read=/);
    expect(cmd).toMatch(/--allow-fs-write="\$out\/\*"/);
    expect(cmd).not.toMatch(/--allow-net|--allow-child-process|--allow-worker|--allow-addons|--allow-wasi/);
    expect(code).toMatch(/node-version: 26/);
  });
  it("keeps the checked path inside the workspace and installs nothing from npm", () => {
    expect(code).toMatch(/case "\$target" in "\$GITHUB_WORKSPACE"\|"\$GITHUB_WORKSPACE"\/\*\)/);
    expect(code).not.toMatch(/npm (ci|install)|npx /);
  });
  it("defaults to report-only and restores the caller's Node afterwards", () => {
    expect(code).toMatch(/fail-on:[\s\S]*?default: none/);
    expect(code).toMatch(/if: always\(\)[\s\S]*GITHUB_PATH/);
  });
});
