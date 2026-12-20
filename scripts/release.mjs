// The weekly release (docs/library.md#releases), in three steps so no step depends on memory:
//
//   node scripts/release.mjs prepare --version 0.1.N   on a branch: bumps both packages and the MCP server's version; open a PR
//   node scripts/release.mjs cut [--dry-run]           on main after that PR merges: tests, builds and checks the Action bundle
//                                                      and both npm tarballs, then tags v1.0.N, creates its GitHub release,
//                                                      moves v1, and prints the two `npm publish` commands (2FA, by hand)
//   node scripts/release.mjs pins                      after npm publish: confirms npm has 0.1.N, then points the docs' pins
//                                                      at 0.1.N and the v1.0.N commit SHA; open a PR
//
// The docs' pins move only after npm has the version, so a copied install command never names a version npm lacks.
// Package 0.1.N always ships with Action v1.0.N (same N). Needs git, npm and the gh CLI, signed in.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const REPO = "realmonsters-hq/realmonsters";
const OUT = path.join(ROOT, "dist", "release");
const [cmd, ...rest] = process.argv.slice(2);
const opt = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
const dryRun = rest.includes("--dry-run");

const run = (bin, args, o = {}) => execFileSync(bin, args, { cwd: ROOT, encoding: "utf8", stdio: o.quiet ? ["ignore", "pipe", "pipe"] : ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20, ...o }).trim();
const git = (...a) => run("git", a, { quiet: true });
const fail = (m) => { console.error(`release: ${m}`); process.exit(1); };
const readJson = (p) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));
const writeJson = (p, v) => writeFileSync(path.join(ROOT, p), JSON.stringify(v, null, 2) + "\n");
const SERVER_TS = "packages/mcp/src/tools.ts";
const serverVersion = () => /SERVER_INFO = \{[^}]*version: "([^"]+)"/.exec(readFileSync(path.join(ROOT, SERVER_TS), "utf8"))?.[1];

/** The versions this checkout would release, and they must agree. */
function versions() {
  const scan = readJson("packages/scan/package.json").version, mcp = readJson("packages/mcp/package.json").version;
  if (scan !== mcp || serverVersion() !== mcp) fail(`versions disagree: scan ${scan}, mcp ${mcp}, ${SERVER_TS} ${serverVersion()}. Run prepare.`);
  const m = /^0\.1\.(\d+)$/.exec(scan);
  if (!m) fail(`expected 0.1.N, got ${scan}`);
  return { version: scan, tag: `v1.0.${m[1]}` };
}
const tags = () => git("tag", "--list", "v1.0.*").split("\n").filter(Boolean).sort((a, b) => Number(a.split(".")[2]) - Number(b.split(".")[2]));
/** The library's date: the newest updatedAt across the files, and its entry count. */
function library() {
  const dir = path.join(ROOT, "data/lifecycle");
  let date = "", entries = 0;
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const d = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
    if (d.updatedAt > date) date = d.updatedAt;
    entries += d.entries.length;
  }
  return { date, entries };
}
const hashDir = (dir) => readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => `${f}:${createHash("sha256").update(readFileSync(path.join(dir, f))).digest("hex")}`).join("\n");

/** Entry-level changes since a tag: added, removed, and changed dates, status, replacement or outcome. */
function entryChanges(prev) {
  if (!prev) return ["- First release"];
  const FIELDS = ["status", "retirementDate", "deprecationDate", "replacement", "onRetirement", "dateBasis"];
  const key = (e) => `${e.upstream}|${e.cycle}|${e.type ?? ""}`;
  const name = (e) => {
    const base = e.upstream.replace(/^[a-z-]+:/, ""), last = base.slice(base.lastIndexOf("/") + 1);
    const extra = e.cycle === last ? "" : e.cycle.startsWith(last + " ") ? e.cycle.slice(last.length) : ` ${e.cycle}`;
    return `\`${base}${extra}\``;
  };
  const load = (ref) => {
    const m = new Map();
    const dir = path.join(ROOT, "data/lifecycle");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
      let text;
      try { text = ref ? git("show", `${ref}:data/lifecycle/${f}`) : readFileSync(path.join(dir, f), "utf8"); } catch { continue; }
      for (const e of JSON.parse(text).entries) m.set(key(e), e);
    }
    return m;
  };
  const before = load(prev), after = load(null), out = [];
  // An entry whose type changed has a new key: pair it with the old one by upstream and cycle.
  const loose = (e) => `${e.upstream}|${e.cycle}`;
  const gone = new Map([...before].filter(([k]) => !after.has(k)).map(([k, o]) => [loose(o), k]));
  for (const [k, e] of after) {
    let o = before.get(k);
    if (!o && gone.has(loose(e))) { o = before.get(gone.get(loose(e))); before.delete(gone.get(loose(e))); gone.delete(loose(e)); }
    if (!o) { out.push(`- Added ${name(e)}: ${e.status}${e.retirementDate ? `, retires ${e.retirementDate}` : ""}`); continue; }
    const diffs = ["type", ...FIELDS].filter((f) => (o[f] ?? "") !== (e[f] ?? "")).map((f) => `${f} ${o[f] ?? "none"} → ${e[f] ?? "none"}`);
    if ((o.verification?.state === "stale") !== (e.verification?.state === "stale")) diffs.push(e.verification?.state === "stale" ? "marked stale (the vendor removed the quote)" : "no longer stale");
    if (diffs.length) out.push(`- ${name(e)}: ${diffs.join("; ")}`);
  }
  for (const [k, o] of before) if (!after.has(k)) out.push(`- Removed ${name(o)}`);
  return out.length ? out.sort() : ["- None"];
}

if (cmd === "prepare") {
  const version = opt("--version");
  if (!/^0\.1\.\d+$/.test(version ?? "")) fail("prepare needs --version 0.1.N");
  for (const p of ["packages/scan/package.json", "packages/mcp/package.json"]) { const j = readJson(p); j.version = version; writeJson(p, j); }
  const mcp = readJson("packages/mcp/package.json");
  if (mcp.devDependencies?.["@realmonsters/scan"]) { mcp.devDependencies["@realmonsters/scan"] = version; writeJson("packages/mcp/package.json", mcp); }
  const ts = readFileSync(path.join(ROOT, SERVER_TS), "utf8");
  writeFileSync(path.join(ROOT, SERVER_TS), ts.replace(/(SERVER_INFO = \{[^}]*version: ")[^"]+(")/, `$1${version}$2`));
  run("npm", ["install", "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { quiet: true });
  versions();
  console.log(`Bumped @realmonsters/scan and @realmonsters/mcp to ${version}. Commit, open a pull request, and run "cut" on main once it merges.`);
} else if (cmd === "cut") {
  const { version, tag } = versions();
  // A dry run checks a branch as it stands; a real cut only releases a clean main that matches GitHub.
  git("fetch", "--quiet", "origin", "main", "--tags");
  if (!dryRun) {
    if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") fail("cut runs on main");
    if (git("status", "--porcelain", "--untracked-files=no")) fail("the working tree has changes");
    if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) fail("main is not at origin/main; pull first");
  }
  if (tags().includes(tag)) fail(`${tag} already exists: run prepare with the next version`);
  const prev = tags().at(-1);
  const lib = library();
  console.error(`Releasing ${tag} with packages ${version}; library as of ${lib.date}, ${lib.entries} entries${prev ? `; previous release ${prev}` : ""}.`);

  // 1. Gates: the same checks CI runs.
  run("npx", ["tsc", "--noEmit", "-p", "."]);
  run("npx", ["vitest", "run", "--reporter=dot"]);

  // 2. The Action bundle, and a real run of it on the public fixture.
  run("node", ["packages/scan/build-action.mjs"]);
  if (hashDir(path.join(ROOT, "action-dist/data/lifecycle")) !== hashDir(path.join(ROOT, "data/lifecycle"))) fail("action-dist data differs from data/lifecycle");
  const out = run("node", ["action-dist/realmonsters.mjs", "check", "fixtures/northwind", "--today", lib.date], { quiet: true, stdio: ["ignore", "pipe", "pipe"] });
  if (!out.includes(`Data: ${lib.date}`) || !out.includes(`· ${lib.entries} entries`)) fail(`the Action bundle's header does not show the library date and count:\n${out.split("\n").slice(0, 3).join("\n")}`);

  // 3. Both npm tarballs: version, bundled data identical to data/lifecycle, and the scanner runs from the tarball.
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const tarballs = [];
  for (const ws of ["packages/scan", "packages/mcp"]) {
    const name = JSON.parse(run("npm", ["pack", "-w", ws, "--pack-destination", OUT, "--json"], { quiet: true }))[0].filename;
    const file = path.join(OUT, name), dir = path.join(OUT, path.basename(ws));
    mkdirSync(dir, { recursive: true });
    run("tar", ["-xzf", file, "-C", dir]);
    const pkg = JSON.parse(readFileSync(path.join(dir, "package/package.json"), "utf8"));
    if (pkg.version !== version) fail(`${name}: version ${pkg.version}, expected ${version}`);
    if (hashDir(path.join(dir, "package/dist/data/lifecycle")) !== hashDir(path.join(ROOT, "data/lifecycle"))) fail(`${name}: bundled data differs from data/lifecycle`);
    tarballs.push(file);
  }
  // dist/release sits inside the repository, so the extracted scanner resolves typescript from the root node_modules.
  const cli = path.join(OUT, "scan/package/dist/cli.js");
  const help = run("node", [cli, "--help"], { quiet: true, stdio: ["ignore", "pipe", "pipe"] });
  const head = run("node", [cli, "check", "fixtures/northwind", "--today", lib.date], { quiet: true, stdio: ["ignore", "pipe", "pipe"] });
  if (!help.startsWith(`realMonsters ${version}`) || !head.includes(`Data: ${lib.date}`)) fail(`the packed scanner is wrong:\n${help.split("\n")[0]}\n${head.split("\n").slice(0, 2).join("\n")}`);

  // 4. Release notes: what changed since the previous release.
  const since = prev ? git("log", "-1", "--format=%cs", prev) : "2026-12-01";
  const prs = JSON.parse(run("gh", ["pr", "list", "-R", REPO, "--state", "merged", "--search", `merged:>=${since}`, "--limit", "200", "--json", "number,title,files,author"], { quiet: true }));
  const isData = (p) => (p.files ?? []).some((f) => f.path.startsWith("data/lifecycle/"));
  const line = (p) => `- ${p.title} (#${p.number})`;
  // Maintainers are never thanked (and their handle never lands in public notes): RM_MAINTAINERS, else the repository
  // variable of that name. Without either, the Thanks section is left out rather than risk naming them.
  let maintainers = process.env.RM_MAINTAINERS ?? "";
  if (!maintainers) try { maintainers = run("gh", ["variable", "get", "RM_MAINTAINERS", "-R", REPO], { quiet: true }); } catch {}
  let thanks = "";
  if (maintainers) try { thanks = run("node", ["scripts/release-thanks.mjs", "--since", since, "--exclude", maintainers], { quiet: true }); } catch {}
  else console.error("note: RM_MAINTAINERS is not available, so the notes have no Thanks section");
  const notes = [
    `Packages: \`@realmonsters/scan\` ${version} and \`@realmonsters/mcp\` ${version}. Library as of ${lib.date}: ${lib.entries} entries.`,
    "",
    `Pin it by commit: \`${REPO}@<sha>  # ${tag}\``,
    "",
    "### Library changes", "", ...entryChanges(prev), "", "Pull requests:", "", ...(prs.filter(isData).map(line).join("\n") || "- None").split("\n"), "",
    "### Other changes", "", ...(prs.filter((p) => !isData(p)).map(line).join("\n") || "- None").split("\n"), "",
    ...(thanks && !thanks.startsWith("No outside") ? [thanks, ""] : []),
  ];
  const notesFile = path.join(OUT, "notes.md");

  if (dryRun) {
    writeFileSync(notesFile, notes.join("\n").replace("<sha>", "<release commit SHA>"));
    console.log(`Dry run passed. Would tag ${tag} and move v1. Tarballs: ${tarballs.join(", ")}. Notes: ${notesFile}`);
    process.exit(0);
  }

  // 5. The release commit (main plus action-dist, never on main), its tag, the GitHub release, then v1 moves.
  git("checkout", "--quiet", "--detach");
  try {
    git("add", "-f", "action-dist");
    git("commit", "--quiet", "-m", `Release ${tag}: Action bundle (packages ${version}, library as of ${lib.date})`);
    const sha = git("rev-parse", "HEAD");
    writeFileSync(notesFile, notes.join("\n").replace("<sha>", sha));
    git("tag", "-a", tag, "-m", tag);
    git("push", "--quiet", "origin", `refs/tags/${tag}`);
    run("gh", ["release", "create", tag, "-R", REPO, "--verify-tag", "--title", tag, "--notes-file", notesFile, "--latest"]);
    git("tag", "-f", "-a", "v1", "-m", `v1 → ${tag}`, sha);
    git("push", "--quiet", "--force", "origin", "refs/tags/v1");
    console.log(`\nReleased ${tag} at ${sha}; v1 now points to it.\n\nNow publish both packages (needs your npm 2FA):\n`);
    for (const t of tarballs) console.log(`  npm publish ${t} --access public`);
    console.log(`\nThen: node scripts/release.mjs pins`);
  } finally {
    git("checkout", "--quiet", "main");
  }
} else if (cmd === "pins") {
  const { version, tag } = versions();
  if (!tags().includes(tag)) fail(`${tag} does not exist yet: run cut first`);
  for (const p of ["@realmonsters/scan", "@realmonsters/mcp"]) {
    let v = "";
    try { v = run("npm", ["view", `${p}@${version}`, "version"], { quiet: true }); } catch {}
    if (v !== version) fail(`${p}@${version} is not on npm yet: publish it first`);
  }
  const sha = git("rev-parse", `${tag}^{commit}`);
  const files = ["README.md", ...readdirSync(path.join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`),
    ...["scan", "mcp"].map((p) => `packages/${p}/README.md`)].filter((f) => existsSync(path.join(ROOT, f)));
  let changed = 0;
  for (const f of files) {
    const before = readFileSync(path.join(ROOT, f), "utf8");
    const after = before
      .replace(/@realmonsters\/(scan|mcp)@0\.1\.\d+/g, `@realmonsters/$1@${version}`)
      .replace(/realmonsters-hq\/realmonsters@[0-9a-f]{40}(\s+#\s*)v1\.0\.\d+/g, `realmonsters-hq/realmonsters@${sha}$1${tag}`);
    if (after !== before) { writeFileSync(path.join(ROOT, f), after); changed++; }
  }
  console.log(`Pinned ${changed} file(s) to ${version} and ${tag} (${sha}). Commit and open a pull request.`);
} else {
  fail("usage: node scripts/release.mjs prepare --version 0.1.N | cut [--dry-run] | pins");
}
