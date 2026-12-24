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
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = "realmonsters-hq/realmonsters";
const OUT = path.join(ROOT, "dist", "release");
const [cmd, ...rest] = process.argv.slice(2);
const opt = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
const dryRun = rest.includes("--dry-run");
const allowBump = rest.includes("--allow-bump"); // ship: HEAD may be the one "Release 0.1.N" commit on top of origin/main
const publish = rest.includes("--publish");      // ship: publish to npm (trusted publishing) before anything is tagged

const run = (bin, args, o = {}) => (execFileSync(bin, args, { cwd: ROOT, encoding: "utf8", stdio: o.quiet ? ["ignore", "pipe", "pipe"] : ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20, ...o }) ?? "").toString().trim(); // inherited stdio returns null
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
  const dir = path.join(ROOT, "data/lifecycle");
  const names = [...new Set([...readdirSync(dir), ...git("ls-tree", "--name-only", `${prev}:data/lifecycle`).split("\n")])].filter((f) => f.endsWith(".json"));
  const load = (ref) => {
    const m = new Map();
    for (const f of names) {
      let text;
      try { text = ref ? git("show", `${ref}:data/lifecycle/${f}`) : readFileSync(path.join(dir, f), "utf8"); } catch { continue; } // file absent on that side
      for (const e of JSON.parse(text).entries) m.set(key(e), e);
    }
    return m;
  };
  const before = load(prev), after = load(null), out = [];
  // An entry whose type changed has a new key: pair it with the old one by upstream and cycle.
  const loose = (e) => `${e.upstream}|${e.cycle}`;
  const gone = new Map();
  for (const [k, o] of before) if (!after.has(k)) gone.set(loose(o), [...(gone.get(loose(o)) ?? []), k]);
  for (const [k, e] of after) {
    let o = before.get(k);
    if (!o && gone.get(loose(e))?.length) { const ok = gone.get(loose(e)).shift(); o = before.get(ok); before.delete(ok); }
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
  const current = Number(readJson("packages/scan/package.json").version.split(".")[2]);
  if (Number(version.split(".")[2]) <= current) fail(`--version must be newer than ${readJson("packages/scan/package.json").version}`);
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
  git("fetch", "--quiet", "--force", "origin", "main", "--tags");
  // Untracked files count: the builds would bundle a stray file under data/ or packages/ into the release.
  const dirty = git("status", "--porcelain");
  if (!dryRun) {
    if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main" && !allowBump) fail("cut runs on main");
    if (dirty) fail(`the working tree has changes or untracked files:\n${dirty}`);
    const head = git("rev-parse", "HEAD"), base = git("rev-parse", "origin/main");
    // ship: HEAD may be its one bump commit, touching only the version files, on top of a commit that is on main.
    const VERSION_FILES = new Set(["package-lock.json", "packages/scan/package.json", "packages/mcp/package.json", SERVER_TS]);
    let bumpOnly = false;
    if (allowBump) {
      try { git("merge-base", "--is-ancestor", "HEAD^", base); bumpOnly = git("diff", "--name-only", "HEAD^", "HEAD").split("\n").every((f) => VERSION_FILES.has(f)); } catch {}
    }
    if (head !== base && !bumpOnly) fail("main is not at origin/main; pull first");
  } else if (dirty) console.error(`note: uncommitted or untracked files would block a real cut:\n${dirty}`);
  // Resume: a tag already on GitHub means an earlier cut stopped partway. Finish that release instead of burning N.
  const onRemote = git("ls-remote", "--tags", "origin", `refs/tags/${tag}`) !== "";
  if (!onRemote && tags().includes(tag)) git("tag", "-d", tag); // a local-only tag from a failed push
  let resumeSha = "";
  if (onRemote) {
    resumeSha = git("rev-parse", `${tag}^{commit}`);
    if (git("rev-parse", `${resumeSha}^`) !== git("rev-parse", "HEAD")) fail(`${tag} is on GitHub but was not cut from this main commit; run prepare with the next version`);
    console.error(`${tag} is already on GitHub (${resumeSha}): resuming that release.`);
  }
  const prev = tags().filter((t) => t !== tag).at(-1);
  const startRef = git("rev-parse", "--abbrev-ref", "HEAD");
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
  const sinceIso = prev ? git("log", "-1", "--format=%cI", prev) : "2026-12-01T00:00:00Z", since = sinceIso.slice(0, 10);
  const prs = JSON.parse(run("gh", ["pr", "list", "-R", REPO, "--state", "merged", "--base", "main", "--search", `merged:>=${sinceIso}`, "--limit", "200", "--json", "number,title,files,author"], { quiet: true }));
  const isData = (p) => (p.files ?? []).some((f) => f.path.startsWith("data/lifecycle/"));
  const line = (p) => `- ${p.title} (#${p.number})`;
  // Maintainers are never thanked (and their handle never lands in public notes): RM_MAINTAINERS, else the repository
  // variable of that name. Without either, the Thanks section is left out rather than risk naming them.
  // The person cutting the release is always a maintainer too.
  let raw = process.env.RM_MAINTAINERS ?? "";
  if (!raw.trim()) try { raw = run("gh", ["variable", "get", "RM_MAINTAINERS", "-R", REPO], { quiet: true }); } catch {}
  try { raw += "," + run("gh", ["api", "user", "--jq", ".login"], { quiet: true }); } catch {}
  const maintainers = [...new Set(raw.split(/[\s,]+/).map((h) => h.replace(/^@/, "").trim().toLowerCase()).filter((h) => /^[a-z0-9][a-z0-9-]{0,38}$/.test(h)))];
  let thanks = "";
  if (maintainers.length) try { thanks = run("node", ["scripts/release-thanks.mjs", "--since", since, "--exclude", maintainers.join(",")], { quiet: true }); } catch {}
  else if (publish) fail("an unattended release needs RM_MAINTAINERS (the repository variable), so the notes can be checked for maintainer handles");
  else console.error("note: no maintainer handle is available, so the notes have no Thanks section");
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
  const leak = maintainers.find((h) => new RegExp(`(^|[^A-Za-z0-9-])@?${h}(?![A-Za-z0-9-])`, "i").test(notes.join("\n")));
  if (leak) fail("the release notes name a maintainer; they must not. Nothing was tagged or published.");

  if (dryRun) {
    writeFileSync(notesFile, notes.join("\n").replace("<sha>", "<release commit SHA>"));
    console.log(`Dry run passed. Would tag ${tag} and move v1. Tarballs: ${tarballs.join(", ")}. Notes: ${notesFile}`);
    process.exit(0);
  }

  // 4b. ship: npm first, so v1 never points at a release whose packages failed to publish. Re-runnable: a version npm
  // already has must be byte-identical to the tarball just built (the build is deterministic), or nothing goes further.
  if (publish) {
    for (const t of tarballs) {
      const pkg = JSON.parse(readFileSync(path.join(OUT, path.basename(t).startsWith("realmonsters-scan") ? "scan" : "mcp", "package/package.json"), "utf8"));
      let have = "";
      try { have = run("npm", ["view", `${pkg.name}@${version}`, "dist.shasum"], { quiet: true }); }
      catch (e) { if (!/E404|404 Not Found|is not in this registry/i.test(`${e.stderr ?? ""}${e.message ?? ""}`)) fail(`could not ask npm about ${pkg.name}@${version}: ${String(e.stderr ?? e.message).split("\n")[0]}`); }
      const mine = createHash("sha1").update(readFileSync(t)).digest("hex");
      if (have && have !== mine) fail(`${pkg.name}@${version} is on npm with a different tarball (${have}, built ${mine}); investigate before tagging`);
      if (have) { console.error(`${pkg.name}@${version} is already on npm (same tarball)`); continue; }
      run("npm", ["publish", t, "--access", "public", "--provenance"]);
      console.error(`published ${pkg.name}@${version}`);
    }
  }

  // 5. The release commit (main plus action-dist, never on main), its tag, the GitHub release, then v1 moves.
  // Every step can be re-run: a pushed tag is resumed above, an existing release is kept, and v1 is always re-pointed.
  let sha = resumeSha;
  try {
    if (!sha) {
      git("checkout", "--quiet", "--detach");
      git("add", "-f", "action-dist");
      git("commit", "--quiet", "-m", `Release ${tag}: Action bundle (packages ${version}, library as of ${lib.date})`);
      sha = git("rev-parse", "HEAD");
      git("tag", "-a", tag, "-m", tag);
      git("push", "--quiet", "origin", `refs/tags/${tag}`);
    } else if (run("git", ["show", `${sha}:action-dist/realmonsters.mjs`], { quiet: true, maxBuffer: 256 << 20 }) !== readFileSync(path.join(ROOT, "action-dist/realmonsters.mjs"), "utf8").trim()) {
      fail(`the rebuilt Action bundle differs from the one in ${tag}; investigate before publishing anything`);
    }
    writeFileSync(notesFile, notes.join("\n").replace("<sha>", sha));
    let released = false;
    try { run("gh", ["release", "view", tag, "-R", REPO, "--json", "tagName"], { quiet: true }); released = true; } catch {}
    if (!released) run("gh", ["release", "create", tag, "-R", REPO, "--verify-tag", "--title", tag, "--notes-file", notesFile, "--latest"]);
    git("tag", "-f", "-a", "v1", "-m", "v1 (moves to the latest v1.0.N)", sha);
    git("push", "--quiet", "--force", "origin", "refs/tags/v1");
  } catch (err) {
    console.error(`\nrelease: stopped partway: ${String(err.message ?? err).split("\n")[0]}`);
    console.error(sha ? `${tag} may already be on GitHub. Fix the cause and run "node scripts/release.mjs cut" again: it resumes that release.` : "Nothing was pushed. Fix the cause and run cut again.");
    process.exitCode = 1;
  } finally {
    try { git("reset", "--quiet"); git("checkout", "--quiet", startRef === "HEAD" ? "main" : startRef); } catch (e) { console.error(`release: could not return to ${startRef}: ${e.message}`); }
  }
  if (process.exitCode) process.exit(process.exitCode);
  console.log(`\nReleased ${tag} at ${sha}; v1 now points to it.`);
  if (!publish) {
    console.log(`\nNow publish both packages (needs your npm 2FA):\n`);
    for (const t of tarballs) console.log(`  npm publish ${t} --access public`);
  }
  console.log(`\nThen: node scripts/release.mjs pins`);
} else if (cmd === "ship") {
  // The whole weekly release, unattended (.github/workflows/release.yml): bump, publish, tag, pins, push main.
  // The bump commit is pushed to a holding branch (release-wip/0.1.N) before anything is published. A rerun after any
  // failure resumes from that exact commit, so it rebuilds the same bytes npm already has, even if main moved since.
  git("fetch", "--quiet", "--force", "origin", "main", "--tags");
  if (git("status", "--porcelain")) fail("ship needs a clean checkout");
  const BOT = ["-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com", "-c", "commit.gpgsign=false"];
  try { git("config", "user.name"); } catch { git("config", "user.name", "github-actions[bot]"); git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"); }
  git("checkout", "--quiet", "-B", "main", "origin/main");
  const n = Number(versions().version.split(".")[2]), next = `0.1.${n + 1}`, nextTag = `v1.0.${n + 1}`, wip = `release-wip/${next}`;
  let resuming = git("ls-remote", "--heads", "origin", `refs/heads/${wip}`) !== "";
  // A holding branch from a run that failed before anything was published (tests, npm down) is dropped: this run starts
  // again from main, so a fix merged since is picked up and last week's data is never shipped late.
  if (resuming && !tags().includes(nextTag)) {
    const onNpm = ["@realmonsters/scan", "@realmonsters/mcp"].some((p) => { try { run("npm", ["view", `${p}@${next}`, "version"], { quiet: true }); return true; } catch (e) { if (/E404|404 Not Found|is not in this registry/i.test(`${e.stderr ?? ""}${e.message ?? ""}`)) return false; throw e; } });
    if (!onNpm) { console.error(`${wip} never published anything: starting again from main.`); if (!dryRun) git("push", "--quiet", "origin", "--delete", wip); resuming = false; }
  }
  if (resuming) {
    git("fetch", "--quiet", "origin", `+refs/heads/${wip}:refs/remotes/origin/${wip}`);
    git("checkout", "--quiet", "-B", wip, `origin/${wip}`);
    run("npm", ["ci", "--no-audit", "--no-fund", "--ignore-scripts"], { quiet: true }); // that commit's dependencies, so the rebuild matches npm byte for byte
    console.error(`${wip} is on GitHub: finishing that release.`);
  } else {
    if (tags().includes(nextTag)) fail(`${nextTag} exists but ${wip} does not; finish that release by hand`);
    if (!rest.includes("--force")) {
      const latest = tags().at(-1);
      const diff = latest ? git("diff", `${latest}..origin/main`, "--", "data/lifecycle") : "x";
      const real = diff.split("\n").some((l) => /^[+-]\s/.test(l) && !/"(seenAt|updatedAt|at)":/.test(l));
      if (!real) { console.log(`Nothing to release: no library change since ${latest}.`); process.exit(0); }
    }
    console.error(`Shipping ${next} (${nextTag}).`);
    run("node", ["scripts/release.mjs", "prepare", "--version", next]);
    run("git", [...BOT, "commit", "--quiet", "-am", `Release ${next}: packages and Action ${nextTag}`]);
    git("checkout", "--quiet", "-B", wip);
    if (!dryRun) git("push", "--quiet", "origin", `HEAD:refs/heads/${wip}`);
  }
  run("node", ["scripts/release.mjs", "cut", "--allow-bump", ...(dryRun ? ["--dry-run"] : ["--publish"])], { stdio: ["ignore", "inherit", "inherit"] });
  if (dryRun) { git("checkout", "--quiet", "main"); git("branch", "--quiet", "-D", wip); process.exit(0); }
  // npm can take a few minutes to serve a new version ("being processed"); pins refuses until it does.
  for (let i = 0; ; i++) {
    try { run("node", ["scripts/release.mjs", "pins"]); break; }
    catch (e) { if (i >= 20) throw e; console.error("waiting for npm to serve the new version..."); execFileSync("sleep", ["30"]); }
  }
  run("git", [...BOT, "commit", "--quiet", "-am", `Docs: pin ${next} and Action ${nextTag} (release.mjs pins)`]);
  // Land the bump and the pins on main, on top of whatever merged meanwhile; retry once if main moves again.
  for (let i = 0; ; i++) {
    git("fetch", "--quiet", "origin", "main");
    run("git", [...BOT, "rebase", "--quiet", "origin/main"]);
    try { git("push", "--quiet", "origin", "HEAD:main"); break; } catch (e) { if (i >= 2) throw e; }
  }
  git("push", "--quiet", "origin", "--delete", wip);
  console.log(`Shipped ${next}: npm, ${nextTag}, v1 and the docs' pins are all live.`);
} else if (cmd === "pins") {
  const { version, tag } = versions();
  if (!tags().includes(tag)) fail(`${tag} does not exist yet: run cut first`);
  for (const p of ["@realmonsters/scan", "@realmonsters/mcp"]) {
    let v = "";
    try { v = run("npm", ["view", `${p}@${version}`, "version"], { quiet: true }); } catch {}
    if (v !== version) fail(`${p}@${version} is not on npm yet: publish it first`);
  }
  const sha = git("rev-parse", `${tag}^{commit}`);
  const files = ["README.md", "docs/tools/capture.mjs", ...readdirSync(path.join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`),
    ...["scan", "mcp"].map((p) => `packages/${p}/README.md`)].filter((f) => existsSync(path.join(ROOT, f)));
  let changed = 0;
  for (const f of files) {
    const before = readFileSync(path.join(ROOT, f), "utf8");
    const after = before
      .replace(/@realmonsters\/(scan|mcp)@0\.1\.\d+/g, `@realmonsters/$1@${version}`)
      .replace(/`@0\.1\.\d+`/g, `\`@${version}\``)                     // "Without `@0.1.1`", "pin `@0.1.0`"
      .replace(/\(version 0\.1\.\d+\)/g, `(version ${version})`)
      .replace(/realmonsters-hq\/realmonsters@[0-9a-f]{40}(\s+#\s*)v1\.0\.\d+/g, `realmonsters-hq/realmonsters@${sha}$1${tag}`);
    if (after !== before) { writeFileSync(path.join(ROOT, f), after); changed++; }
  }
  console.log(`Pinned ${changed} file(s) to ${version} and ${tag} (${sha}). Commit and open a pull request.`);
} else {
  fail("usage: node scripts/release.mjs prepare --version 0.1.N | cut [--dry-run] | pins | ship [--dry-run] [--force]");
}
