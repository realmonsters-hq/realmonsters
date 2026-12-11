// Bundles the local MCP server (scanner + matcher inlined) into dist/server.js and copies the
// verified lifecycle dataset next to it. `typescript` stays external (the scanner's one runtime dep).
import { build } from "esbuild";
import { rm, mkdir, cp } from "node:fs/promises";

const here = new URL(".", import.meta.url).pathname;
await rm(new URL("./dist", import.meta.url), { recursive: true, force: true });
await build({
  entryPoints: { server: "src/server.ts" },
  absWorkingDir: here,
  outdir: "dist",
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  external: ["typescript"],
  legalComments: "none",
  logLevel: "warning",
});
await mkdir(new URL("./dist/data", import.meta.url), { recursive: true });
await cp(new URL("../../data/lifecycle", import.meta.url), new URL("./dist/data/lifecycle", import.meta.url), { recursive: true });
console.error("built packages/mcp/dist");
