// Resolved versions from lockfiles. Only direct (top-level) entries are reported.
// Every parser is single-pass over lines and tolerates malformed input by returning [].

export interface Resolved { ecosystem: "npm" | "pypi"; name: string; version: string; line: number }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** Map of `"key"` -> first line number it appears on, built in one pass. */
function keyLines(text: string): Map<string, number> {
  const m = new Map<string, number>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const k = /^\s*"([^"]+)"\s*:/.exec(lines[i]);
    if (k && !m.has(k[1])) m.set(k[1], i + 1);
  }
  return m;
}

export function npmPackageLock(text: string): Resolved[] {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return []; }
  if (!isObj(doc)) return [];
  const lines = keyLines(text);
  const out: Resolved[] = [];
  if (isObj(doc.packages)) {
    for (const [key, v] of Object.entries(doc.packages)) {
      const m = /^node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(key); // top-level only
      if (m && isObj(v) && typeof v.version === "string") out.push({ ecosystem: "npm", name: m[1], version: v.version, line: lines.get(key) ?? 1 });
    }
  } else if (isObj(doc.dependencies)) { // lockfile v1
    for (const [name, v] of Object.entries(doc.dependencies)) {
      if (isObj(v) && typeof v.version === "string") out.push({ ecosystem: "npm", name, version: v.version, line: lines.get(name) ?? 1 });
    }
  }
  return out;
}

export function pnpmLock(text: string): Resolved[] {
  // v9: importers['.'].{dependencies,...}: name: { specifier, version }
  // v6–v8 single package: top-level {dependencies,...}: name: { specifier, version } (or name: version in v5)
  const out: Resolved[] = [];
  const lines = text.split(/\r?\n/);
  const hasImporters = lines.some((l) => /^importers:/.test(l));
  const depIndent = hasImporters ? 4 : 0;
  let inRoot = !hasImporters, inDeps = false, current: string | null = null;
  const ind = (n: number) => " ".repeat(n);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (hasImporters) {
      if (/^importers:/.test(raw)) { inRoot = false; continue; }
      if (/^  \.:\s*$/.test(raw)) { inRoot = true; continue; }
      if (/^  \S/.test(raw) || /^\S/.test(raw)) { inRoot = false; inDeps = false; }
    } else if (/^\S/.test(raw)) {
      inDeps = /^(dependencies|devDependencies|optionalDependencies):/.test(raw);
      continue;
    }
    if (!inRoot) continue;
    if (hasImporters && new RegExp(`^${ind(depIndent)}(dependencies|devDependencies|optionalDependencies):`).test(raw)) { inDeps = true; continue; }
    if (hasImporters && new RegExp(`^${ind(depIndent)}\\S`).test(raw)) { inDeps = false; continue; }
    if (!inDeps) continue;
    const nameRe = new RegExp(`^${ind(depIndent + 2)}'?((?:@[^/'\\s]+/)?[^:'\\s]+)'?:\\s*(.*)$`);
    const n = nameRe.exec(raw);
    if (n) {
      const inline = /^'?([0-9][^('\s]*)/.exec(n[2]);
      if (inline) { out.push({ ecosystem: "npm", name: n[1], version: inline[1], line: i + 1 }); current = null; }
      else current = n[1];
      continue;
    }
    const v = new RegExp(`^${ind(depIndent + 4)}version:\\s*'?([0-9][^('\\s]*)`).exec(raw);
    if (v && current) { out.push({ ecosystem: "npm", name: current, version: v[1], line: i + 1 }); current = null; }
  }
  return out;
}

export function yarnLock(text: string): Resolved[] {
  // yarn v1: `"name@range", name@range:` then `  version "x"`; berry: `"name@npm:range":` then `  version: x`
  const out: Resolved[] = [];
  const lines = text.split(/\r?\n/);
  let name: string | null = null, line = 0;
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.startsWith(" ") && raw.trim() && !raw.startsWith("#") && !raw.startsWith("__metadata")) {
      const h = /^"?((?:@[^@/"]+\/)?[^@"\s]+)@/.exec(raw);
      name = h ? h[1] : null; line = i + 1; continue;
    }
    const v = /^\s+version:?\s+"?([0-9][^"\s]*)"?/.exec(raw);
    if (v && name && !seen.has(name)) { out.push({ ecosystem: "npm", name, version: v[1], line }); seen.add(name); name = null; }
  }
  return out;
}

export function tomlPackageLock(text: string): Resolved[] {
  // poetry.lock / uv.lock: [[package]] name = "x" version = "y"
  const out: Resolved[] = [];
  const lines = text.split(/\r?\n/);
  let name: string | null = null, line = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^\[\[package\]\]/.test(raw)) { name = null; continue; }
    const n = /^name\s*=\s*"([^"]+)"/.exec(raw);
    if (n) { name = n[1].toLowerCase().replace(/_/g, "-"); line = i + 1; continue; }
    const v = /^version\s*=\s*"([^"]+)"/.exec(raw);
    if (v && name) { out.push({ ecosystem: "pypi", name, version: v[1], line }); name = null; }
  }
  return out;
}
