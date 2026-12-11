#!/usr/bin/env node
// realmonsters-scan <dir> [--out inventory.json] [--quiet]
// Runs offline. Writes only paths, line numbers, rebuilt tokens, versions and public vendor hostnames.
import { writeFile } from "node:fs/promises";
import { scan, SCANNER } from "./scan.js";

const HELP = `realMonsters ${SCANNER.version}
Usage: realmonsters check [dir] [options]     find the upstream changes that put this repository at risk
       realmonsters check --help              all check options (--fail-on, --sarif, --report, --json, --data, ...)
       realmonsters-scan <dir> [--out <file>] [--quiet]

Builds inventory.json for a repository: packages, runtimes, container images,
GitHub Actions, LLM model IDs and public vendor API hosts, each with file:line evidence.
Runs entirely offline. Never copies source lines; withholds anything that looks like a
secret and any hostname that is not a known public vendor. Read the output before you
send it anywhere.
`;

function parse(argv: string[]): { dir?: string; out?: string; quiet: boolean; help: boolean; error?: string } {
  const r: { dir?: string; out?: string; quiet: boolean; help: boolean; error?: string } = { quiet: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") r.help = true;
    else if (a === "--quiet" || a === "-q") r.quiet = true;
    else if (a === "--out" || a === "-o") { r.out = argv[++i]; if (!r.out) r.error = "--out needs a file name"; }
    else if (a.startsWith("-")) r.error = `unknown option ${a}`;
    else if (r.dir) r.error = `unexpected argument ${a}`;
    else r.dir = a;
  }
  return r;
}

// `realmonsters check …` runs scan → match → report; anything else is the plain inventory scanner.
if (process.argv[2] === "check") {
  const { runCheck } = await import("./check.js");
  process.exit(await runCheck(process.argv.slice(3)).catch((e) => { process.stderr.write(`realmonsters check: ${e instanceof Error ? e.message : "failed"}\n`); return 3; }));
}

const args = parse(process.argv.slice(2));
if (args.help || (!args.dir && !args.error)) { process.stdout.write(HELP); process.exit(args.help ? 0 : 2); }
if (args.error) { process.stderr.write(`realmonsters-scan: ${args.error}\n`); process.exit(2); }

try {
  const inv = await scan(args.dir!);
  const json = JSON.stringify(inv, null, 2) + "\n";
  if (args.out) await writeFile(args.out, json); else process.stdout.write(json);
  if (!args.quiet) {
    const s = inv.stats;
    process.stderr.write(
      `${SCANNER.name}: ${inv.upstreams.length} watched upstreams in ${inv.root} ` +
      `(${Object.entries(s.byKind).map(([a, b]) => `${b} ${a}`).join(", ")}); ` +
      `${s.filesScanned} files scanned, ${s.filesSkipped} skipped, ${s.redactions} redacted, ${s.hostsWithheld} non-vendor hosts withheld` +
      (args.out ? ` → ${args.out}` : "") + "\n",
    );
  }
} catch (e) {
  // Message only: no stack, no absolute paths.
  process.stderr.write(`realmonsters-scan: ${e instanceof Error ? e.message : "scan failed"}\n`);
  process.exit(1);
}
