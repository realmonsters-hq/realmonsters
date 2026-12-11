// robots.txt per RFC 9309 (POLICY-fetching §2), the same evaluator as lifecycle-data/tools/seed_sources.py:
// rules for our user agent if a group names us, else the `*` group; `*` and `$` wildcards; the longest matching
// rule wins and allow wins a tie. No robots.txt (4xx) means allowed; 5xx or unreachable means wait.

export const USER_AGENT = "realmonsters-refresh/0.1 (+https://realmonsters.dev)";
/** Public APIs published for programmatic use: `method: robots-check` was recorded against their docs root. */
export const API_HOSTS = new Set(["api.github.com", "endoflife.date"]);

export interface RobotsRules { status: number; rules: [kind: "allow" | "disallow", pattern: string][] }

export function parseRobots(status: number, body: string): RobotsRules {
  if (status !== 200) return { status, rules: [] };
  const groups: { agents: string[]; rules: RobotsRules["rules"] }[] = [];
  let agents: string[] = [], rules: RobotsRules["rules"] = [], lastWasRule = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.split("#", 1)[0].trim();
    const c = line.indexOf(":");
    if (c < 0) continue;
    const k = line.slice(0, c).trim().toLowerCase(), v = line.slice(c + 1).trim();
    if (k === "user-agent") {
      if (lastWasRule) { groups.push({ agents, rules }); agents = []; rules = []; }
      agents.push(v.toLowerCase()); lastWasRule = false;
    } else if (k === "allow" || k === "disallow") { rules.push([k, v]); lastWasRule = true; }
  }
  if (agents.length) groups.push({ agents, rules });
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && a.includes("realmonsters")));
  const star = groups.filter((g) => g.agents.includes("*"));
  return { status, rules: (mine.length ? mine : star).flatMap((g) => g.rules) };
}

function ruleMatches(pattern: string, path: string): boolean {
  if (!pattern) return false;
  const anchored = pattern.endsWith("$");
  const body = (anchored ? pattern.slice(0, -1) : pattern).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp("^" + body + (anchored ? "$" : "")).test(path);
}

export type RobotsVerdict = "allow" | "disallow" | "wait";

export function robotsVerdict(r: RobotsRules, url: string): RobotsVerdict {
  if (r.status >= 500 || r.status === 0) return "wait";
  const u = new URL(url);
  const path = (u.pathname || "/") + u.search;
  const hits = r.rules.filter(([, p]) => ruleMatches(p, path)).map(([k, p]) => ({ len: p.length, allow: k === "allow" }))
    .sort((a, b) => b.len - a.len || Number(b.allow) - Number(a.allow));
  return !hits.length || hits[0].allow ? "allow" : "disallow";
}
