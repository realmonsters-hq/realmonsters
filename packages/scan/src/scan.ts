import { readFile, readdir, lstat, open } from "node:fs/promises";
import path from "node:path";
import type { Inventory, Upstream, UpstreamKind, Ecosystem, CallSite } from "@realmonsters/core";
import { INVENTORY_SCHEMA } from "@realmonsters/core";
import { lineLooksSecret, safeToken } from "./redact.js";
import { publicVendorHost } from "./hosts.js";
import { jsImports, pyImports, type ImportHit } from "./callsites.js";
import { npmPackageLock, pnpmLock, yarnLock, tomlPackageLock, type Resolved } from "./lockfiles.js";

// The build injects the package.json version; running from source (tests, tsx) reports "dev".
declare const __RM_VERSION__: string | undefined;
export const SCANNER = { name: "@realmonsters/scan", version: typeof __RM_VERSION__ === "string" ? __RM_VERSION__ : "dev" };

// ---------------------------------------------------------------------------
// limits and filters

const IGNORE_DIRS = new Set(["node_modules", ".git", ".yarn", ".pnpm-store", ".gradle", ".m2", "bower_components", "Pods", ".serverless", ".aws-sam", ".vercel", ".netlify", "dist", "build", "out", ".next", ".nuxt", ".turbo", ".cache", "coverage", ".venv", "venv", "__pycache__", ".terraform", ".tox", ".mypy_cache", ".pytest_cache", "vendor", "target", ".idea", ".vscode"]);
const SOURCE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".py", ".json", ".yaml", ".yml", ".toml", ".tf", ".bicep"]);
const LOCKFILES = new Set(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "poetry.lock", "uv.lock"]);
const MANIFESTS = new Set(["package.json", "pyproject.toml", "requirements.txt", "Pipfile"]);
const SECRET_FILES = new Set([".envrc", ".npmrc", ".pypirc", ".netrc", ".git-credentials", "credentials", "id_rsa", "id_ed25519"]);
const MAX_SOURCE_BYTES = 1_000_000;
const MAX_LOCK_BYTES = 50_000_000;
const MAX_FILES = 200_000;
// Extensions we never open (binary or irrelevant), so huge asset/cache folders cost a stat, not a read.
const SKIP_EXT = /\.(?:png|jpe?g|gif|webp|ico|svg|pdf|zip|tgz|gz|bz2|xz|7z|rar|jar|war|whl|so|dylib|dll|exe|bin|wasm|woff2?|ttf|otf|eot|mp[34]|mov|avi|webm|wav|csv|tsv|parquet|sqlite|db|snap|map|min\.js)$/i;

// Model IDs. Only matched right after a quote, `=` or `:` so bare identifiers (`const o1`) do not count.
const MODEL_CORE =
  "claude-(?:[a-z0-9]+-)*[a-z0-9.]+(?:@\\d{8})?" +                                  // claude-sonnet-4-5-20250929, Vertex @YYYYMMDD
  "|(?:chatgpt-)?gpt-(?:4o|4\\.1|4\\.5|4|5(?:\\.\\d+)?|6(?:\\.\\d+)?|3\\.5|realtime|audio|image)[a-z0-9.-]*" + // gpt-4o…, gpt-6.1-sol, gpt-realtime, gpt-image-1
  "|chatgpt-(?:4o|image)[a-z0-9.-]*" +
  "|o[134](?:-mini|-pro|-preview)?(?:-deep-research)?(?:-\\d{4}-\\d{2}-\\d{2})?" +
  "|tts-1(?:-hd)?(?:-\\d{4})?|whisper-1|dall-e-[23]|sora-2[a-z0-9.-]*|computer-use-preview[a-z0-9.-]*|codex-mini-latest" +
  "|text-moderation-[a-z0-9-]+|text-(?:davinci|curie|babbage|ada)-(?:edit-)?\\d{3}|(?:babbage|davinci)-002|code-(?:davinci|cushman)-(?:edit-)?\\d{3}" +
  "|(?:text|code)-(?:similarity|search)-[a-z0-9-]+" +
  "|gemini-(?:\\d+(?:\\.\\d+)?|embedding|nano|omni|robotics|live|pro|flash|exp)[a-z0-9.-]*" +    // gemini-2.5-pro, gemini-embedding-001
  "|embedding-(?:gecko-)?001|imagen-[0-9a-z.-]+|veo-\\d[a-z0-9.-]*|lyria-[a-z0-9.-]+" +
  "|(?:open-)?mistral-[a-z0-9.-]+|(?:codestral|pixtral|ministral)-[a-z0-9.-]+" +
  "|(?:meta-)?llama-?\\d(?:\\.\\d+)?-[0-9]+b[a-z0-9.-]*" +
  "|text-embedding-[a-z0-9-]+" +
  "|(?:magistral|devstral|voxtral)-[a-z0-9.-]+|labs-(?:devstral|leanstral|mistral)[a-z0-9.-]*" +              // Mistral
  "|command-(?:a|r|r7b|light|nightly)(?:-[a-z0-9.+-]+)?|command-r[a-z0-9.+-]*|(?:embed|rerank)-(?:english|multilingual|v\\d)[a-z0-9.-]*|c4ai-aya-[a-z0-9.-]+" + // Cohere
  "|grok-[0-9a-z][a-z0-9.-]*";                                                                                 // xAI
// Bedrock-format ids (provider.model…) are matched by BEDROCK_RE instead, so they get Bedrock's own schedule.
const MODEL_RE = new RegExp(`(?<=["'\`=:]\\s?)(?:models/)?(${MODEL_CORE})(?=["'\`\\s,;)]|$)`, "g");
/**
 * Amazon Bedrock ids: optional cross-Region prefix (stripped), provider, model. Also inside ARNs (…/foundation-model/<id>).
 * The model part must contain a digit, so hostnames such as google.com or openai.azure.com never match.
 */
const BEDROCK_PROVIDERS = "anthropic|amazon|meta|mistral|cohere|ai21|deepseek|google|minimax|moonshot|moonshotai|qwen|openai|twelvelabs|writer|stability|luma|nvidia|zai|xai";
const BEDROCK_RE = new RegExp(`(?<=["'\`=:/\\s]|^)(?:(?:us|eu|apac|au|jp|ca|in|us-gov|global)\\.)?((?:${BEDROCK_PROVIDERS})\\.(?=[a-z0-9.:-]*\\d)[a-z0-9][a-z0-9.:-]*[a-z0-9])(?=["'\`\\s,;)]|$)`, "g");
const HOST_RE = /https?:\/\/([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)/gi;
const PUBLIC_REGISTRIES = new Set(["docker.io", "index.docker.io", "ghcr.io", "public.ecr.aws", "gcr.io", "mcr.microsoft.com", "quay.io", "registry.k8s.io"]);
const GH_HOSTED_RUNNER = /^(?:ubuntu|windows|macos)-(?:latest|\d[\w.-]*)$/;
const BASE_RUNTIME: Record<string, string> = { node: "node", nodejs: "node", python: "python", postgres: "postgres", postgresql: "postgres", "aurora-postgresql": "postgres", mysql: "mysql", "aurora-mysql": "mysql", mariadb: "mariadb", redis: "redis", nginx: "nginx", ubuntu: "ubuntu", debian: "debian", alpine: "alpine" };

function modelEcosystem(id: string): Ecosystem {
  if (id.startsWith("claude")) return "anthropic";
  if (/^(?:gemini|embedding-|imagen-|veo-|lyria-)|^text-embedding-00\d/.test(id)) return "google"; // text-embedding-004/005 are Google
  if (/^(?:chatgpt-|gpt-|o[134]|tts-|whisper-|dall-e|sora-|computer-use|codex-|text-moderation|text-(?:davinci|curie|babbage|ada|similarity|search)|babbage-|davinci-|code-(?:davinci|cushman|search)|text-embedding)/.test(id)) return "openai";
  if (/mistral|codestral|pixtral|ministral|magistral|devstral|voxtral|leanstral/.test(id)) return "mistral";
  if (id.includes("llama")) return "meta";
  if (/^(?:command-|embed-|rerank-|c4ai-)/.test(id)) return "cohere";
  if (id.startsWith("grok-")) return "xai";
  return "other";
}

/** Package ranges -> safe version string. Anything that is not a plain range becomes a fixed word. */
export function normalizeVersion(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim();
  if (!v) return undefined;
  if (/^(?:git\+|git:|github:|gitlab:|bitbucket:)|\.git(?:#|$)/i.test(v) || /^[\w.-]+\/[\w.-]+(?:#.*)?$/.test(v)) return "git";
  if (/^https?:/i.test(v)) return "url";
  if (/^(?:file|link|portal):/i.test(v) || v.startsWith(".") || v.startsWith("/") || v.startsWith("~/")) return "local";
  if (/^workspace:/i.test(v)) return "workspace";
  if (/^npm:/i.test(v)) return "alias";
  if (/^catalog:/i.test(v)) return "catalog";
  if (/^[a-z][a-z0-9-]{0,20}$/i.test(v)) return v.toLowerCase(); // dist-tags: latest, next
  if (/^[\d^~<>=!*xX.|, +a-z-]{1,40}$/i.test(v)) return v.replace(/\s+/g, " ");
  return "other";
}

// ---------------------------------------------------------------------------
// collector: every stored string passes safeToken; versions kept per evidence

interface Stats { filesScanned: number; filesSkipped: number; redactions: number; tokensDropped: number; hostsWithheld: number }

class Collector {
  private map = new Map<string, Upstream>();
  constructor(private stats: Stats) {}

  add(kind: UpstreamKind, ecosystem: Ecosystem, name: string, file: string, line: number, token: string, version?: string, versionSource?: Upstream["versionSource"]) {
    const n = safeToken(name), t = safeToken(token);
    if (!n.ok || !t.ok) {
      if ((!n.ok && n.reason === "secret") || (!t.ok && t.reason === "secret")) this.stats.redactions++;
      else this.stats.tokensDropped++;
      return;
    }
    let ver: string | undefined;
    if (version !== undefined) {
      const sv = safeToken(version);
      if (sv.ok) ver = sv.value; else this.stats.tokensDropped++;
    }
    const id = `${kind}:${ecosystem}/${n.value}`;
    let u = this.map.get(id);
    if (!u) { u = { id, kind, ecosystem, name: n.value, evidence: [], callSites: [], versions: [], versionConflict: false }; this.map.set(id, u); }
    if (ver) {
      if (!u.versions.includes(ver)) u.versions.push(ver);
      if (!u.version) { u.version = ver; u.versionSource = versionSource; }
    }
    if (!u.evidence.some((e) => e.file === file && e.line === line)) u.evidence.push({ file, line, token: t.value, ...(ver ? { version: ver } : {}) });
  }

  setLockVersion(id: string, version: string, file: string, line: number, token: string) {
    const u = this.map.get(id);
    const sv = safeToken(version), t = safeToken(token);
    if (!u || !sv.ok || !t.ok) return;
    u.version = sv.value; u.versionSource = "lockfile";
    if (!u.versions.includes(sv.value)) u.versions.push(sv.value);
    if (!u.evidence.some((e) => e.file === file && e.line === line)) u.evidence.push({ file, line, token: t.value, version: sv.value });
  }

  addCallSite(id: string, site: CallSite) {
    const u = this.map.get(id);
    if (!u) return;
    if (site.symbol !== undefined) {
      const s = safeToken(site.symbol);
      site = s.ok ? { ...site, symbol: s.value } : { file: site.file, line: site.line };
    }
    if (!u.callSites.some((c) => c.file === site.file && c.line === site.line)) u.callSites.push(site);
  }

  all(): Upstream[] {
    const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return [...this.map.values()].map((u) => {
      u.versions.sort(cmp);
      u.versionConflict = conflicting(u);
      u.evidence.sort((a, b) => cmp(a.file, b.file) || a.line - b.line);
      u.callSites.sort((a, b) => cmp(a.file, b.file) || a.line - b.line);
      return u;
    }).sort((a, b) => cmp(a.id, b.id));
  }
}

/** Declared versions conflict when their leading majors differ (".nvmrc 22" vs "node:20-slim"). Lockfile + range is not a conflict. */
function conflicting(u: Upstream): boolean {
  const declared = u.evidence.filter((e) => e.version && !/^[\^~<>=]/.test(e.version)).map((e) => /(\d+)/.exec(e.version!)?.[1]);
  return new Set(declared.filter(Boolean)).size > 1;
}

// ---------------------------------------------------------------------------
// walker: no symlinks, ignored dirs pruned, errors counted not thrown

async function walk(root: string, stats: Stats): Promise<string[]> {
  const out: string[] = [];
  const stack = [""];
  while (stack.length && out.length < MAX_FILES) {
    const rel = stack.pop()!;
    let entries;
    try { entries = await readdir(path.join(root, rel), { withFileTypes: true }); } catch { stats.filesSkipped++; continue; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { stats.filesSkipped++; continue; }
      if (e.isDirectory()) { if (!IGNORE_DIRS.has(e.name)) stack.push(r); continue; }
      if (e.isFile()) out.push(r);
    }
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

async function readText(abs: string, max: number): Promise<string | null> {
  const s = await lstat(abs);
  if (!s.isFile() || s.size > max) return null;
  // Sniff the first 8 KB for NUL before reading the whole file.
  const fh = await open(abs, "r");
  try {
    const head = Buffer.alloc(Math.min(8192, s.size));
    await fh.read(head, 0, head.length, 0);
    if (head.includes(0)) return null; // binary
  } finally { await fh.close(); }
  return (await readFile(abs)).toString("utf8");
}

// ---------------------------------------------------------------------------
// scan

export async function scan(rootDir: string): Promise<Inventory> {
  const root = path.resolve(rootDir);
  const rs = await lstat(root).catch(() => null);
  if (!rs || !rs.isDirectory()) throw new Error(`not a directory: ${path.basename(rootDir) || rootDir}`);

  const stats: Stats = { filesScanned: 0, filesSkipped: 0, redactions: 0, tokensDropped: 0, hostsWithheld: 0 };
  const col = new Collector(stats);
  const imports: ImportHit[] = [];
  const resolved: (Resolved & { file: string })[] = [];

  for (const rel of await walk(root, stats)) {
    const base = path.posix.basename(rel);
    const isEnvExample = /^\.env\.(?:example|sample|template)$/.test(base);
    if ((base.startsWith(".env") && !isEnvExample) || SECRET_FILES.has(base) || /\.(?:pem|key|p12|pfx|jks)$/i.test(base)) { stats.filesSkipped++; continue; }
    if (SKIP_EXT.test(base)) { stats.filesSkipped++; continue; }
    const ext = path.posix.extname(base);
    const isLock = LOCKFILES.has(base);
    let text: string | null;
    try { text = await readText(path.join(root, rel), isLock ? MAX_LOCK_BYTES : MAX_SOURCE_BYTES); } catch { text = null; }
    if (text === null) { stats.filesSkipped++; continue; }

    // Our own output files (inventory.json, matched.json) must never feed the next scan.
    if (ext === ".json" && /"schema"\s*:\s*"realmonsters\./.test(text.slice(0, 400))) { stats.filesSkipped++; continue; }
    try {
      const lines = text.split(/\r?\n/);
      if (isLock) {
        const list = base === "pnpm-lock.yaml" ? pnpmLock(text) : base === "yarn.lock" ? yarnLock(text) : base.endsWith(".lock") ? tomlPackageLock(text) : npmPackageLock(text);
        resolved.push(...list.map((r) => ({ ...r, file: rel })));
        stats.filesScanned++;
        continue; // lockfiles are never literal-scanned
      }

      const fileImports = [...jsImports(rel, text), ...pyImports(rel, text)];

      if (base === "package.json") detectPackageJson(rel, text, col);
      else if (base === "requirements.txt" || /^requirements[-._].*\.txt$/.test(base) || /(?:^|\/)requirements\/[^/]+\.txt$/.test(rel)) detectRequirements(rel, lines, col);
      else if (base === "pyproject.toml") detectPyproject(rel, lines, col);
      else if (base === ".nvmrc" || base === ".node-version") addRuntimeFile(rel, lines[0], "node", col);
      else if (base === ".python-version") addRuntimeFile(rel, lines[0], "python", col);
      else if (base === ".tool-versions") detectToolVersions(rel, lines, col);
      else if (/^dockerfile(?:\.|$)|\.dockerfile$/i.test(base)) detectDockerfile(rel, lines, col);
      else if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(rel)) detectWorkflow(rel, lines, col);
      else if (ext === ".tf") detectTerraform(rel, lines, col);

      // Azure OpenAI deployments pin model + version in infrastructure code; those lines are Azure's, not OpenAI's.
      const azureLines = [".tf", ".bicep", ".json"].includes(ext) || /\.(?:sh|ps1)$/.test(base) ? detectAzureModels(rel, lines, col) : new Set<number>();

      // Literal scan: model IDs in source and env examples; vendor hosts in source only.
      if ((SOURCE_EXT.has(ext) || isEnvExample) && !MANIFESTS.has(base)) {
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (line.length > 4000) continue; // minified or generated
          if (lineLooksSecret(line)) { stats.redactions++; continue; }
          for (const m of azureLines.has(i + 1) ? [] : line.matchAll(MODEL_RE)) {
            // o-series names are common identifiers; only count them inside quotes.
            if (/^o[134]/.test(m[1]) && !/["'`]/.test(line[(m.index ?? 0) - 1] ?? "")) continue;
            const id = m[1];
            // A fragment such as "gpt-4o-" + size is the start of an id built at run time, not an id (P4).
            if (/[-.]$/.test(id)) continue;
            // claude-…@YYYYMMDD is Vertex AI's form: Vertex retires partner models on its own dates.
            col.add("llm-model", /@\d{8}$/.test(id) ? "vertex-ai" : modelEcosystem(id), id, rel, i + 1, id);
          }
          for (const m of line.matchAll(BEDROCK_RE)) if (!/[-.]$/.test(m[1])) col.add("llm-model", "aws-bedrock", m[1], rel, i + 1, m[1]);
          if (isEnvExample) continue;
          for (const m of line.matchAll(HOST_RE)) {
            const vendor = publicVendorHost(m[1]);
            if (vendor) col.add("api-host", "other", vendor, rel, i + 1, vendor);
            else stats.hostsWithheld++;
          }
        }
      }
      imports.push(...fileImports);
      stats.filesScanned++;
    } catch {
      stats.filesSkipped++; // e.g. parser stack overflow on hostile input
    }
  }

  for (const r of resolved) col.setLockVersion(`package:${r.ecosystem}/${r.name}`, r.version, r.file, r.line, `${r.name}@${r.version}`);
  for (const h of imports) for (const eco of ["npm", "pypi"] as const) col.addCallSite(`package:${eco}/${h.pkg}`, h.site);
  for (const u of col.all()) if (u.kind === "llm-model" || u.kind === "api-host") for (const e of u.evidence) col.addCallSite(u.id, { file: e.file, line: e.line, symbol: e.token });

  const upstreams = col.all();
  const byKind: Record<string, number> = {};
  for (const u of upstreams) byKind[u.kind] = (byKind[u.kind] ?? 0) + 1;
  return { schema: INVENTORY_SCHEMA, generatedAt: new Date().toISOString(), root: path.basename(root), scanner: SCANNER, upstreams, stats: { ...stats, byKind } };
}

// ---------------------------------------------------------------------------
// detectors. Tokens are always rebuilt from parsed parts, never copied from a line.

function lineIndex(text: string): (needle: string) => number {
  const lines = text.split(/\r?\n/);
  return (needle) => { const i = lines.findIndex((l) => l.includes(needle)); return i < 0 ? 1 : i + 1; };
}

function detectPackageJson(rel: string, text: string, col: Collector) {
  let pkg: unknown;
  try { pkg = JSON.parse(text); } catch { return; }
  if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) return;
  const p = pkg as Record<string, any>;
  const at = lineIndex(text);
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const deps = p[field];
    if (!deps || typeof deps !== "object" || Array.isArray(deps)) continue;
    // Find the dependency inside its own block, not in "scripts".
    const blockStart = at(`"${field}"`);
    const lines = text.split(/\r?\n/);
    for (const [name, range] of Object.entries(deps)) {
      const v = normalizeVersion(range);
      let line = blockStart;
      for (let i = blockStart; i < lines.length; i++) if (lines[i].includes(`"${name}"`)) { line = i + 1; break; }
      col.add("package", "npm", name, rel, line, v ? `${name}@${v}` : name, v, "manifest");
    }
  }
  const node = p.engines && typeof p.engines === "object" ? normalizeVersion(p.engines.node) : undefined;
  if (node) col.add("runtime", "other", "node", rel, at('"node"'), `node ${node}`, node, "manifest");
  if (typeof p.packageManager === "string") {
    const m = /^([a-z]+)@([\d.]+)/.exec(p.packageManager);
    if (m) col.add("package", "npm", m[1], rel, at('"packageManager"'), `${m[1]}@${m[2]}`, m[2], "manifest");
  }
}

const PY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PY_SPEC = /^(?:===|==|>=|<=|~=|!=|>|<)\s*[A-Za-z0-9.*+!-]+(?:\s*,\s*(?:===|==|>=|<=|~=|!=|>|<)\s*[A-Za-z0-9.*+!-]+)*$/;

function pyDep(raw: string): { name: string; spec?: string } | null {
  const s = raw.split(";")[0].split("#")[0].trim(); // drop environment markers and comments
  if (!s || s.startsWith("-") || s.includes("://") || s.includes(" @ ") || s.startsWith(".") || s.startsWith("/")) return null;
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(.*)$/.exec(s);
  if (!m || !PY_NAME.test(m[1])) return null;
  const spec = m[2].trim().replace(/^\(|\)$/g, "");
  return { name: m[1].toLowerCase().replace(/_/g, "-"), spec: spec && PY_SPEC.test(spec) ? spec.replace(/\s+/g, "") : undefined };
}

function pyVersion(spec?: string): string | undefined {
  if (!spec) return undefined;
  return spec.startsWith("==") && !spec.includes(",") ? spec.slice(2) : spec;
}

function detectRequirements(rel: string, lines: string[], col: Collector) {
  lines.forEach((raw, i) => {
    const d = pyDep(raw);
    if (d) col.add("package", "pypi", d.name, rel, i + 1, d.spec ? `${d.name}${d.spec}` : d.name, pyVersion(d.spec), "manifest");
  });
}

function detectPyproject(rel: string, lines: string[], col: Collector) {
  let section = "", inArray = false;
  lines.forEach((raw, i) => {
    const line = raw.trim();
    const sec = /^\[([^\]]+)\]$/.exec(line);
    if (sec) { section = sec[1]; inArray = false; return; }
    if (section === "project" && /^requires-python\s*=/.test(line)) {
      const v = normalizeVersion(line.split("=").slice(1).join("=").trim().replace(/^["']|["']$/g, ""));
      if (v) col.add("runtime", "other", "python", rel, i + 1, `python ${v}`, v, "manifest");
    }
    // PEP 621 / 735 arrays
    const arrayStart = (section === "project" && /^dependencies\s*=\s*\[/.test(line)) ||
      ((section === "project.optional-dependencies" || section === "dependency-groups") && /^[\w.-]+\s*=\s*\[/.test(line));
    if (arrayStart || inArray) {
      for (const m of line.matchAll(/["']([^"']+)["']/g)) {
        const d = pyDep(m[1]);
        if (d) col.add("package", "pypi", d.name, rel, i + 1, d.spec ? `${d.name}${d.spec}` : d.name, pyVersion(d.spec), "manifest");
      }
      inArray = !line.includes("]");
      return;
    }
    // Poetry: name = "^1.2" or name = { version = "^1.2", ... }
    if (/^tool\.poetry(?:\.group\.[\w-]+)?\.(?:dev-)?dependencies$/.test(section)) {
      const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*=\s*(?:"([^"]*)"|\{.*?\bversion\s*=\s*"([^"]*)".*\}|\{.*\})/.exec(line);
      if (!m) return;
      const name = m[1].toLowerCase().replace(/_/g, "-");
      const v = normalizeVersion(m[2] ?? m[3]);
      if (name === "python") { if (v) col.add("runtime", "other", "python", rel, i + 1, `python ${v}`, v, "manifest"); return; }
      col.add("package", "pypi", name, rel, i + 1, v ? `${name} ${v}` : name, v, "manifest");
    }
  });
}

function addRuntimeFile(rel: string, first: string | undefined, name: string, col: Collector) {
  const v = /^v?(\d[\w.]*)/.exec((first ?? "").trim())?.[1];
  if (v) col.add("runtime", "other", name, rel, 1, `${name} ${v}`, v, "runtime-file");
}

function detectToolVersions(rel: string, lines: string[], col: Collector) {
  lines.forEach((l, i) => {
    const m = /^(nodejs|node|python|postgres|terraform|golang|ruby)\s+v?(\d[\w.]*)/.exec(l.trim());
    if (!m) return;
    const name = m[1] === "nodejs" ? "node" : m[1];
    col.add("runtime", "other", name, rel, i + 1, `${name} ${m[2]}`, m[2], "runtime-file");
  });
}

/** "registry:5000/ns/img:tag@sha" -> { image, tag }; private registries collapsed so hosts/account IDs never leave. */
export function parseImageRef(ref: string): { image: string; tag?: string } | null {
  if (ref.includes("$")) return null;
  const noDigest = ref.split("@")[0];
  const slash = noDigest.lastIndexOf("/");
  const colon = noDigest.lastIndexOf(":");
  const name = colon > slash ? noDigest.slice(0, colon) : noDigest;
  const tag = colon > slash ? noDigest.slice(colon + 1) : undefined;
  const parts = name.split("/");
  const first = parts[0];
  const hasRegistry = parts.length > 1 && (first.includes(".") || first.includes(":") || first === "localhost");
  if (hasRegistry && !PUBLIC_REGISTRIES.has(first.toLowerCase())) return { image: `private-registry/${parts[parts.length - 1]}`, tag };
  const image = hasRegistry ? parts.slice(1).join("/") : name;
  return { image: image.replace(/^library\//, ""), tag };
}

function detectDockerfile(rel: string, lines: string[], col: Collector) {
  const stages = new Set<string>();
  lines.forEach((raw, i) => {
    const m = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(raw);
    if (!m) return;
    const ref = m[1];
    const isStageRef = stages.has(ref.toLowerCase());
    if (m[2]) stages.add(m[2].toLowerCase());
    if (ref === "scratch" || isStageRef) return;
    const p = parseImageRef(ref);
    if (!p) return;
    col.add("container-image", "docker", p.image, rel, i + 1, p.tag ? `${p.image}:${p.tag}` : p.image, p.tag, "dockerfile");
    const rt = BASE_RUNTIME[p.image.split("/").pop() ?? p.image];
    const v = p.tag?.split("-")[0];
    if (rt && v && /^\d/.test(v)) col.add("runtime", "other", rt, rel, i + 1, `${p.image}:${p.tag}`, v, "inferred");
  });
}

function detectWorkflow(rel: string, lines: string[], col: Collector) {
  lines.forEach((raw, i) => {
    const u = /^\s*-?\s*uses:\s*["']?([^\s"'#]+)/.exec(raw);
    if (u && !u[1].startsWith("./") && !u[1].startsWith("docker://") && !u[1].includes("${{")) {
      const [action, ref] = u[1].split("@");
      col.add("github-action", "github-actions", action, rel, i + 1, ref ? `${action}@${ref}` : action, ref, "manifest");
    }
    const r = /^\s*runs-on:\s*(.+)$/.exec(raw);
    if (r) {
      const val = r[1].split("#")[0].trim().replace(/^["']|["']$/g, "");
      if (!val.includes("${{")) {
        const labels = val.replace(/^\[|\]$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
        const name = labels.find((l) => GH_HOSTED_RUNNER.test(l)) ?? "self-hosted"; // never report custom runner labels
        col.add("github-runner", "github-actions", name, rel, i + 1, name);
      }
    }
    const n = /^\s*node-version:\s*["']?(\d[\w.]*)/.exec(raw);
    if (n) col.add("runtime", "other", "node", rel, i + 1, `node ${n[1]}`, n[1], "manifest");
    const p = /^\s*python-version:\s*["']?(\d[\w.]*)/.exec(raw);
    if (p) col.add("runtime", "other", "python", rel, i + 1, `python ${p[1]}`, p[1], "manifest");
  });
}

/**
 * Azure OpenAI model deployments, from infrastructure code. One shape in every IaC dialect: a `model` block with
 * format "OpenAI", a model name and a version, as literals.
 *   Terraform (azurerm_cognitive_deployment):  model { format = "OpenAI"  name = "gpt-4o"  version = "2024-08-06" }
 *   Bicep:                                     model: { format: 'OpenAI', name: 'gpt-4o', version: '2024-08-06' }
 *   ARM JSON (…/accounts/deployments):         "model": { "format": "OpenAI", "name": "gpt-4o", "version": "2024-08-06" }
 *   Azure CLI:                                 --model-format OpenAI --model-name gpt-4o --model-version 2024-08-06
 * Variables and parameters are never resolved: no literal version means the matcher warns "check the deployment".
 * Returns the line numbers it claimed, so the literal scan does not also report them as OpenAI's own API.
 */
function detectAzureModels(rel: string, lines: string[], col: Collector): Set<number> {
  const claimed = new Set<number>();
  const KV = /["']?(format|name|version)["']?\s*[:=]\s*["']([^"'\s]{1,80})["']/g;
  for (let i = 0; i < lines.length; i++) {
    if (!/["']?\bmodel["']?\s*[:=]?\s*\{/.test(lines[i])) continue;
    // Collect the block (up to 12 lines) until its braces balance.
    let depth = 0, text = "", end = i;
    for (let j = i; j < Math.min(lines.length, i + 12); j++) {
      const l = lines[j].split(/\s(?:#|\/\/)/)[0];
      text += l + "\n"; end = j;
      for (const ch of l) { if (ch === "{") depth++; else if (ch === "}") depth--; }
      if (depth <= 0 && j >= i && text.includes("}")) break;
    }
    const kv: Record<string, { v: string; line: number }> = {};
    text.split("\n").forEach((l, k) => { for (const m of l.matchAll(KV)) kv[m[1]] ??= { v: m[2], line: i + k + 1 }; });
    if (kv.format?.v !== "OpenAI" || !kv.name) continue;
    const version = kv.version && /^[\w.-]{1,40}$/.test(kv.version.v) ? kv.version.v : undefined;
    col.add("llm-model", "azure-openai", kv.name.v, rel, kv.name.line, version ? `${kv.name.v} ${version}` : kv.name.v, version, "iac");
    for (let k = i + 1; k <= end + 1; k++) claimed.add(k);
  }
  // Azure CLI on one line.
  lines.forEach((l, i) => {
    const name = /--model-name[= ]["']?([\w.-]+)/.exec(l), fmt = /--model-format[= ]["']?OpenAI\b/.test(l), ver = /--model-version[= ]["']?([\w.-]+)/.exec(l);
    if (name && fmt) { col.add("llm-model", "azure-openai", name[1], rel, i + 1, name[1], ver?.[1], "iac"); claimed.add(i + 1); }
  });
  return claimed;
}

function detectTerraform(rel: string, lines: string[], col: Collector) {
  // Block-scoped: engine/engine_version collected per top-level block, emitted at block end.
  let depth = 0;
  let block: { engine?: string; engineLine?: number; version?: string; versionLine?: number } = {};
  const flush = () => {
    if (block.engine) {
      const name = BASE_RUNTIME[block.engine] ?? block.engine;
      col.add("runtime", "other", name, rel, block.versionLine ?? block.engineLine ?? 1, block.version ? `${name} ${block.version}` : name, block.version, "terraform");
    }
    block = {};
  };
  lines.forEach((raw, i) => {
    const line = raw.split("#")[0];
    const rt = /^\s*runtime\s*=\s*"([a-z]+?)(\d+(?:\.\d+)*)(?:\.x)?"/.exec(line); // aws_lambda_function runtime = "nodejs20.x"
    if (rt) {
      const name = BASE_RUNTIME[rt[1]] ?? rt[1];
      col.add("runtime", "other", name, rel, i + 1, `${rt[1]}${rt[2]}`, rt[2], "terraform");
    }
    const en = /^\s*engine\s*=\s*"([a-z0-9-]+)"/.exec(line);
    if (en) { block.engine = en[1]; block.engineLine = i + 1; }
    const ev = /^\s*engine_version\s*=\s*"([\d.]+)"/.exec(line);
    if (ev) { block.version = ev[1]; block.versionLine = i + 1; }
    const im = /^\s*image\s*=\s*"([^"]+)"/.exec(line);
    if (im) {
      const p = parseImageRef(im[1]);
      if (p) col.add("container-image", "docker", p.image, rel, i + 1, p.tag ? `${p.image}:${p.tag}` : p.image, p.tag, "terraform");
    }
    for (const ch of line) { if (ch === "{") depth++; else if (ch === "}") { depth--; if (depth === 0) flush(); } }
  });
  flush();
}
