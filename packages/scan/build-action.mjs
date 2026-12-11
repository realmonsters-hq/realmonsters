// Builds the GitHub Action bundle: ONE file with everything inlined (typescript included), plus the lifecycle data.
// The Action runs it with `node --permission` and no `npm install`, so nothing is fetched at run time (D10, D11).
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, stat } from "node:fs/promises";

const pkg = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
const out = new URL("../../action-dist/", import.meta.url);
await rm(out, { recursive: true, force: true });
await build({
  entryPoints: { realmonsters: "src/cli.ts" },
  absWorkingDir: new URL(".", import.meta.url).pathname,
  outdir: out.pathname,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  minify: true,
  define: { __RM_VERSION__: JSON.stringify(pkg.version) },
  // typescript is CommonJS and calls require() for Node built-ins; give the ESM bundle a require.
  banner: { js: "import { createRequire as __rmCreateRequire } from 'node:module'; import { fileURLToPath as __rmF } from 'node:url'; import { dirname as __rmD } from 'node:path'; const require = __rmCreateRequire(import.meta.url); const __filename = __rmF(import.meta.url); const __dirname = __rmD(__filename);" },
  legalComments: "external",
  logLevel: "warning",
});
await mkdir(new URL("data/", out), { recursive: true });
await cp(new URL("../../data/lifecycle", import.meta.url), new URL("data/lifecycle", out), { recursive: true });
const size = (await stat(new URL("realmonsters.mjs", out))).size;
console.error(`built action-dist/realmonsters.mjs (${pkg.version}, ${(size / 1024 / 1024).toFixed(1)} MB)`);
