// Prints the "Thanks" section for a release's notes: everyone whose data pull request was merged, whose report was accepted,
// or whose /confirm or /dispute was recorded since the last release. Paste the output into the GitHub release.
//
//   node scripts/release-thanks.mjs --since YYYY-MM-DD [--repo realmonsters-hq/realmonsters] [--exclude handle,...]
//
// Public GitHub handles only. Maintainers (--exclude or RM_MAINTAINERS) are left out. Needs the gh CLI, signed in.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { HANDLE } from "./community-tiers.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const since = opt("--since");
if (!/^\d{4}-\d{2}-\d{2}$/.test(since ?? "")) throw new Error("--since YYYY-MM-DD (the previous release date) is required");
const repo = opt("--repo", "realmonsters-hq/realmonsters");
const exclude = new Set((opt("--exclude", process.env.RM_MAINTAINERS ?? "")).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));

const gh = (a) => JSON.parse(execFileSync("gh", a, { encoding: "utf8", maxBuffer: 64 << 20 }));
const people = new Map();
const add = (login, what) => {
  if (!login || !HANDLE.test(login) || /\[bot\]$/.test(login) || exclude.has(login.toLowerCase())) return;
  const p = people.get(login.toLowerCase()) ?? { login, fixes: 0, reports: 0, checks: 0 };
  p[what]++;
  people.set(login.toLowerCase(), p);
};
for (const pr of gh(["pr", "list", "-R", repo, "--state", "merged", "--search", `merged:>=${since}`, "--limit", "500", "--json", "author,files"]))
  if (!pr.author?.is_bot && (pr.files ?? []).some((f) => f.path.startsWith("data/lifecycle/"))) add(pr.author?.login, "fixes");
for (const is of gh(["issue", "list", "-R", repo, "--state", "closed", "--label", "accepted", "--search", `closed:>=${since}`, "--limit", "500", "--json", "author"]))
  if (!is.author?.is_bot) add(is.author?.login, "reports");
const log = "data/community/checks.json";
if (existsSync(log)) for (const c of JSON.parse(readFileSync(log, "utf8")).checks) if (c.at >= since) add(c.by, "checks");

const list = [...people.values()].sort((a, b) => a.login.localeCompare(b.login));
if (!exclude.size) console.error("note: no maintainers given (--exclude or RM_MAINTAINERS); nobody was left out");
if (!list.length) { console.log("No outside contributions since " + since + "."); process.exit(0); }
const what = (p) => [p.fixes && `${p.fixes} data fix${p.fixes > 1 ? "es" : ""}`, p.reports && `${p.reports} report${p.reports > 1 ? "s" : ""}`, p.checks && `${p.checks} check${p.checks > 1 ? "s" : ""}`].filter(Boolean).join(", ");
console.log("### Thanks\n");
for (const p of list) console.log(`- @${p.login}: ${what(p)}`);
