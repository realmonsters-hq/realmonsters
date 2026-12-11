// realmonsters check [dir] (run through `realmonsters check`, see cli.ts): scan → match → report in one offline step, for terminals and CI.
// Reads only the repository and the lifecycle data; writes only the files you name. No network.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { appendFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LifecycleFile, MatchResult, Severity } from "@realmonsters/core";
import { SEVERITY_LEVEL, cleanText, isoToday, logLine } from "@realmonsters/core";
import { changeItemsFrom, lifecycleIndex } from "../../match/src/changes-core.js";
import { datasetVersion } from "../../match/src/dataset.js";
import { match } from "../../match/src/match.js";
import { daysBetween } from "../../match/src/versions.js";
import { weeklyMarkdown } from "../../report/src/report.js";
import { toSarif } from "../../report/src/sarif.js";
import { scan, SCANNER } from "./scan.js";

const STALE_DAYS = 30;
const LEVELS = ["none", "info", "low", "medium", "high", "critical"] as const;
const HELP = `realmonsters check ${SCANNER.version}
Usage: realmonsters check [dir] [options]

Finds the upstream changes that put this repository at risk: retiring AI models,
end-of-life runtimes, deprecated platforms. Runs offline on your machine or CI runner.

Options
  --fail-on <level>   exit 1 if any open risk is at or above: none (default), info, low, medium, high, critical
  --sarif <file>      write SARIF 2.1.0 (GitHub code scanning)
  --report <file>     write the Markdown report (for example $GITHUB_STEP_SUMMARY)
  --json <file>       write the matched risks as JSON
  --outputs <file>    append key=value results (for example $GITHUB_OUTPUT)
  --data <dir>        lifecycle data to use instead of the bundled copy
  --min-severity <l>  lowest severity printed to the terminal (default low)
  --today YYYY-MM-DD  evaluate deadlines as of this date
  --quiet             print only the summary line

Exit codes: 0 ok · 1 --fail-on threshold reached · 2 usage error · 3 failed
`;

interface Args { dir: string; failOn: (typeof LEVELS)[number]; sarif?: string; report?: string; json?: string; outputs?: string; data?: string; min: (typeof LEVELS)[number]; today?: string; quiet: boolean }

function parse(argv: string[]): Args | { error: string } | { help: true } {
  const a: Args = { dir: ".", failOn: "none", min: "low", quiet: false };
  let dirSet = false;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => argv[++i];
    if (k === "--help" || k === "-h") return { help: true };
    else if (k === "--fail-on") { const x = v(); if (!LEVELS.includes(x as never)) return { error: `--fail-on must be one of ${LEVELS.join(", ")}` }; a.failOn = x as Args["failOn"]; }
    else if (k === "--min-severity") { const x = v(); if (!LEVELS.includes(x as never) || x === "none") return { error: "--min-severity must be info, low, medium, high or critical" }; a.min = x as Args["min"]; }
    else if (k === "--sarif") a.sarif = v();
    else if (k === "--report") a.report = v();
    else if (k === "--json") a.json = v();
    else if (k === "--outputs") a.outputs = v();
    else if (k === "--data") a.data = v();
    else if (k === "--today") { a.today = v(); if (!/^\d{4}-\d{2}-\d{2}$/.test(a.today ?? "")) return { error: "--today must be YYYY-MM-DD" }; }
    else if (k === "--quiet" || k === "-q") a.quiet = true;
    else if (k.startsWith("-")) return { error: `unknown option ${k}` };
    else if (dirSet) return { error: `unexpected argument ${k}` };
    else { a.dir = k; dirSet = true; }
    if ((["--sarif", "--report", "--json", "--outputs", "--data"] as string[]).includes(k) && !argv[i]) return { error: `${k} needs a value` };
  }
  return a;
}

/** Bundled data sits next to the built CLI; in the source tree it is the repository's data/lifecycle. */
function dataDir(explicit?: string): string {
  if (explicit) { if (!existsSync(explicit)) throw new Error(`lifecycle data not found at ${explicit}`); return explicit; }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const found = [path.join(here, "data/lifecycle"), path.resolve(here, "../../../data/lifecycle")].find((d) => existsSync(d));
  if (!found) throw new Error("bundled lifecycle data not found; pass --data <dir>");
  return found;
}

const out = (s = "") => process.stdout.write(logLine(s) + "\n");

export async function runCheck(argv: string[]): Promise<number> {
  const parsed = parse(argv);
  if ("help" in parsed) { process.stdout.write(HELP); return 0; }
  if ("error" in parsed) { process.stderr.write(logLine(`realmonsters check: ${parsed.error}`) + "\n"); return 2; }
  const a = parsed;
  const today = a.today ?? isoToday();

  const dir = dataDir(a.data);
  const files: LifecycleFile[] = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")));
  const dataDate = files.map((f) => f.updatedAt).sort().pop() ?? "unknown";
  const age = dataDate === "unknown" ? undefined : daysBetween(dataDate, today);
  const version = await datasetVersion(files);
  const changes = changeItemsFrom(files, today);
  const lines = lifecycleIndex(files, today);

  const inv = await scan(a.dir);
  const m: MatchResult = match(inv, changes, { tenant: path.basename(path.resolve(a.dir)) || "repository", today });
  const open = m.risks.filter((r) => r.status === "open");

  // What we looked at, so "no findings" can be told apart from "nothing checked".
  const models = inv.upstreams.filter((u) => u.kind === "llm-model");
  const known = (id: string) => {
    const subj = id.replace(/^llm-model:/, "model:");
    const hit = (p: string) => (p.endsWith("*") ? subj.startsWith(p.slice(0, -1)) : subj === p);
    return changes.some((c) => hit(c.subject)) || lines.some((l) => hit(l.subject));
  };
  const unknownModels = models.filter((u) => !known(u.id)).map((u) => u.name);

  if (a.sarif) await writeFile(a.sarif, JSON.stringify(toSarif(m, { toolVersion: SCANNER.version, datasetVersion: version, datasetDate: dataDate }), null, 2) + "\n");
  if (a.report) await writeFile(a.report, weeklyMarkdown(m));
  if (a.json) await writeFile(a.json, JSON.stringify(m, null, 2) + "\n");

  const s = m.stats.bySeverity;
  const threshold = a.failOn === "none" ? Infinity : SEVERITY_LEVEL[a.failOn as Severity];
  const failing = open.filter((r) => r.severity >= threshold);
  const summary = `${open.length} upstream risk${open.length === 1 ? "" : "s"}: ${s.critical} Critical, ${s.high} High, ${s.medium} Medium, ${s.low} Low, ${s.info} Info`;

  if (!a.quiet) {
    out(`realMonsters check · ${cleanText(path.basename(path.resolve(a.dir)), 80)} · as of ${today}`);
    out(`Data: ${dataDate}${age !== undefined ? ` (${age} day${age === 1 ? "" : "s"} old)` : ""} · ${files.reduce((n, f) => n + f.entries.length, 0)} entries · ${version}`);
    if (age !== undefined && age > STALE_DAYS) out(`Warning: the lifecycle data is ${age} days old. Update realMonsters (or pass --data) for current dates.`);
    const kinds = Object.entries(inv.stats.byKind).map(([k, n]) => `${n} ${k}`).join(", ");
    out(`Checked ${inv.upstreams.length} upstreams (${kinds || "none found"}); ${models.length - unknownModels.length} of ${models.length} model ids are in the library.`);
    if (unknownModels.length) out(`Not in the library yet: ${unknownModels.slice(0, 15).map((n) => cleanText(n, 80)).join(", ")}${unknownModels.length > 15 ? `, and ${unknownModels.length - 15} more` : ""}.`);
    out();
    const min = SEVERITY_LEVEL[a.min as Severity];
    const shown = open.filter((x) => x.severity >= min);
    if (!shown.length) {
      // An empty result says what it means and what comes next, so "nothing found" is not mistaken for "nothing checked" (P5).
      const next = changes.filter((c) => c.deadline && c.deadline > today && c.deadlineKind === "retirement").sort((x, y) => x.deadline!.localeCompare(y.deadline!))[0];
      out(`No upstream risks at ${a.min} or above in what this repository uses.${open.length ? ` ${open.length} Info note${open.length === 1 ? "" : "s"} (use --min-severity info to list ${open.length === 1 ? "it" : "them"}).` : ""}`);
      if (next) out(`Next retirement in the library: ${cleanText(next.title, 120)}. Add realMonsters to CI (report-only) to hear first.`);
    }
    for (const r of shown) {
      const loc = r.locations.find((l) => !l.install);
      out(`  ${r.severityLabel.toUpperCase().padEnd(8)} ${cleanText(r.title, 120)}${loc ? ` · ${cleanText(loc.file, 160)}:${loc.line}` : ""} · ${cleanText(r.whyThisSeverity, 160)}`);
    }
    if (open.length) out();
  }
  out(summary + (a.failOn !== "none" ? ` · fail-on ${a.failOn}: ${failing.length ? `${failing.length} at or above` : "passed"}` : ""));
  if (a.outputs) {
    const max = open.reduce((n, r) => Math.max(n, r.severity), 0);
    const kv = { "risk-count": open.length, critical: s.critical, high: s.high, medium: s.medium, low: s.low,
      "max-severity": max ? (LEVELS[max] as string) : "none", "dataset-version": version, "dataset-date": dataDate, "failed": failing.length > 0 };
    // Values are numbers, fixed words and dataset ids only: nothing data-derived can inject extra output lines.
    await appendFile(a.outputs, Object.entries(kv).map(([k, v]) => `${k}=${String(v).replace(/[\r\n]/g, "")}`).join("\n") + "\n");
  }
  return failing.length ? 1 : 0;
}
