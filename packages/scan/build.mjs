// Bundles the scanner into dist/ for publishing. `typescript` stays external (a real dependency);
// @realmonsters/core is inlined (types + one constant), so the published package has one runtime dep.
import { build } from "esbuild";
import { cp, mkdir, readFile, rm } from "node:fs/promises";

const pkg = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));

await rm(new URL("./dist", import.meta.url), { recursive: true, force: true });
await build({
  entryPoints: { cli: "src/cli.ts", scan: "src/scan.ts" },
  define: { __RM_VERSION__: JSON.stringify(pkg.version) },
  absWorkingDir: new URL(".", import.meta.url).pathname,
  outdir: "dist",
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "node",
  target: "node22",
  external: ["typescript"],
  legalComments: "none",
  logLevel: "warning",
});
// `realmonsters check` reads the lifecycle data bundled next to it: no network at run time (D10).
await mkdir(new URL("./dist/data", import.meta.url), { recursive: true });
await cp(new URL("../../data/lifecycle", import.meta.url), new URL("./dist/data/lifecycle", import.meta.url), { recursive: true });
console.error(`built packages/scan/dist (${pkg.version})`);
