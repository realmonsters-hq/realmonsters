// Versioned lifecycle dataset (19-ingestion-architecture §4.8). One build = every lifecycle file plus a manifest.
// The version is derived from content, so every tool that loads the same data reports the same version.
// No filesystem access here: callers pass the files in.
import type { ChangeItem, LifecycleEntry, LifecycleFile, VerificationState } from "@realmonsters/core";
import { SAFE_ID, SAFE_LABEL, verificationOf } from "@realmonsters/core";
import { changeItemsFrom, lifecycleIndex, legacyChangeId, toChangeItem, type LifecycleLine } from "./changes-core.js";
import { FAIL_WORDS, REDIRECT_WORDS, RELATIVE_TIME, evidenceGates, hostAllowed, looseText, passesGates } from "./gates.js";

export const DATASET_SCHEMA = "realmonsters.dataset/0.1";

export interface DatasetBuild {
  schema: typeof DATASET_SCHEMA;
  version: string;            // <newest updatedAt>.<sha256(files)[:8]>
  builtAt: string;
  commit?: string;
  files: LifecycleFile[];
}

export interface DatasetManifest {
  schema: typeof DATASET_SCHEMA;
  version: string;
  sha256: string;             // of the serialised build, so a consumer can refuse a corrupt or swapped object
  key: string;                // where the build is stored
  builtAt: string;
  commit?: string;
  counts: { entries: number; changeItems: number } & Record<VerificationState | "legacy", number>;
  /** Old rsk_ -> new rsk_, shipped once after an id migration so issue sync re-points instead of closing (19 §4.6). */
  rskAliases?: Record<string, string>;
}

export interface LoadedDataset { version: string; changes: ChangeItem[]; lifecycle: LifecycleLine[]; builtAt?: string }

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Stable serialisation: files sorted by their first entry, keys in insertion order (files are hand- or CI-written). */
function canonical(files: LifecycleFile[]): string {
  return JSON.stringify([...files].sort((a, b) => (a.entries[0]?.upstream ?? "").localeCompare(b.entries[0]?.upstream ?? "")));
}

export async function datasetVersion(files: LifecycleFile[]): Promise<string> {
  const newest = files.map((f) => f.updatedAt).sort().pop() ?? "0000-00-00";
  return `${newest}.${(await sha256Hex(canonical(files))).slice(0, 8)}`;
}

export async function buildDataset(files: LifecycleFile[], opts: { builtAt: string; commit?: string; keyPrefix?: string }): Promise<{ build: DatasetBuild; manifest: DatasetManifest; body: string }> {
  const version = await datasetVersion(files);
  const build: DatasetBuild = { schema: DATASET_SCHEMA, version, builtAt: opts.builtAt, ...(opts.commit ? { commit: opts.commit } : {}), files };
  const body = JSON.stringify(build);
  const counts: DatasetManifest["counts"] = { entries: 0, changeItems: 0, candidate: 0, machine: 0, "quote-checked": 0, community: 0, verified: 0, stale: 0, retracted: 0, legacy: 0 };
  for (const f of files) for (const e of f.entries) {
    counts.entries++;
    const v = verificationOf(e);
    counts[v.state]++;
    if (v.method === "legacy") counts.legacy++;
    if (toChangeItem(e)) counts.changeItems++;
  }
  const manifest: DatasetManifest = {
    schema: DATASET_SCHEMA, version, sha256: await sha256Hex(body), key: `${opts.keyPrefix ?? "dataset:"}${version}`,
    builtAt: opts.builtAt, ...(opts.commit ? { commit: opts.commit } : {}), counts,
  };
  return { build, manifest, body };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = new Set(["supported", "maintenance", "deprecated", "eol", "retired", "preview"]);
const TYPES = new Set(["eol", "deprecation", "breaking", "behavioral", "security", "preview", "info"]);
const STATES = new Set(["candidate", "machine", "quote-checked", "community", "verified", "stale", "retracted"]);
const GH_HANDLE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const GH_COMMENT = /^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/(?:issues|pull)\/\d+#(?:issuecomment|discussion_r)-?\d+$/;
const ID = /^chg_[0-9a-z]{10,12}(-\d+)?$/;
const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;

/**
 * Lints that fail the build (19 §4.8): entry shape, duplicate ids, and ids from the previous build that vanished
 * without a tombstone. Quote checks against snapshots run where a snapshot exists (ingestion day 6 onwards).
 */
export function lintDataset(files: LifecycleFile[], previous?: DatasetBuild): string[] {
  const errors: string[] = [];
  const ids = new Map<string, string>();
  const tombstoned = new Set<string>();
  for (const f of files) {
    if (f.schema !== "realmonsters.lifecycle/0.1" && f.schema !== "realmonsters.lifecycle/0.2") errors.push(`unknown file schema ${f.schema}`);
    f.entries.forEach((e: LifecycleEntry, i) => {
      const at = `${e.upstream ?? "?"} ${e.cycle ?? "?"} (#${i})`;
      if (!e.upstream || !/^[a-z-]+:[a-z-]+\/.+/.test(e.upstream)) errors.push(`${at}: upstream must look like kind:ecosystem/name`);
      if (!e.cycle) errors.push(`${at}: cycle is required`);
      if (!STATUSES.has(e.status)) errors.push(`${at}: unknown status ${e.status}`);
      if (e.type && !TYPES.has(e.type)) errors.push(`${at}: unknown type ${e.type}`);
      for (const k of ["releaseDate", "deprecationDate", "eolDate", "retirementDate"] as const) if (e[k] !== undefined && !DATE.test(e[k]!)) errors.push(`${at}: ${k} must be YYYY-MM-DD`);
      if (!e.source?.url?.startsWith("https://") || !e.source.quote?.trim() || !DATE.test(e.source.seenAt ?? "")) errors.push(`${at}: source needs an https url, a quote and seenAt`);
      if (e.source?.quote && e.source.quote.length > 300) errors.push(`${at}: quote longer than 300 characters (POLICY-fetching §8)`);
      // Output safety (D21): ids and replacements reach agents, reports and CI logs, so they must be plain tokens,
      // and no text field may carry invisible or direction-changing characters.
      // Model ids are identifiers agents act on: strict allow-list. Other lines may be descriptive labels.
      const strict = e.upstream?.startsWith("llm-model:");
      const ok = (v: string) => (strict ? SAFE_ID.test(v) : SAFE_LABEL.test(v) && !HIDDEN.test(v));
      if (e.cycle && !ok(e.cycle)) errors.push(`${at}: cycle has characters outside the ${strict ? "id" : "label"} allow-list`);
      if (e.replacement !== undefined && !ok(e.replacement)) errors.push(`${at}: replacement has characters outside the ${strict ? "id" : "label"} allow-list`);
      if (e.upstream && !SAFE_ID.test(e.upstream)) errors.push(`${at}: upstream has characters outside the id allow-list`);
      for (const [k, v] of [["quote", e.source?.quote], ["notes", e.notes]] as const) if (v && HIDDEN.test(v)) errors.push(`${at}: ${k} contains control, zero-width or bidirectional-override characters`);
      if (e.notes && e.notes.length > 1000) errors.push(`${at}: notes longer than 1000 characters`);
      // Round-2 rules (N2, N3, N7, N11). 0.2 files must say who checked what; the bare 0.1 flag claims too much.
      if (f.schema === "realmonsters.lifecycle/0.2" && (e as { verified?: unknown }).verified !== undefined) errors.push(`${at}: the legacy "verified" flag is not allowed in 0.2 files; use a verification record`);
      if (e.source?.url && !hostAllowed(e)) errors.push(`${at}: source host ${(() => { try { return new URL(e.source.url).host; } catch { return "?"; } })()} is not on the allow-list for this ecosystem (gates.ts SOURCE_HOSTS)`);
      if (e.verification?.state === "community") {
        const by = e.verification.confirmedBy ?? [];
        if (new Set(by.map((h) => h.toLowerCase())).size < 2 || !by.every((h) => GH_HANDLE.test(h))) errors.push(`${at}: community needs confirmedBy with two or more distinct GitHub handles`);
      }
      if (e.verification?.disputed && (!DATE.test(e.verification.disputed.at ?? "") || !GH_COMMENT.test(e.verification.disputed.ref ?? ""))) errors.push(`${at}: disputed needs a date and a link to the GitHub comment`);
      if (e.verification?.state === "quote-checked" || e.verification?.state === "community") {
        const g = evidenceGates(e);
        if (!passesGates(g)) errors.push(`${at}: quote-checked but the quote does not prove it (${[!g.date && "date not in quote", !g.id && "id not in quote", !g.host && "host"].filter(Boolean).join(", ")}); use machine`);
      }
      if (e.aliasOf !== undefined) {
        if (e.retirementDate) errors.push(`${at}: an alias carries no retirementDate; its deadline comes from aliasOf`);
        const eco = e.upstream.slice(0, e.upstream.indexOf("/"));
        if (!files.some((g) => g.entries.some((x) => x.cycle === e.aliasOf && x.upstream.startsWith(eco + "/")))) errors.push(`${at}: aliasOf ${e.aliasOf} is not an entry in the same ecosystem`);
      }
      // An outcome ("fails" or "redirects") must be stated by the vendor, in the dated quote or in outcomeSource (launch fix P1).
      const outcomeQuotes = [e.source?.quote ?? "", e.outcomeSource?.quote ?? ""];
      if (e.onRetirement === "redirects" && !(e.replacement && outcomeQuotes.some((q) => REDIRECT_WORDS.test(q) && looseText(q).includes(looseText(e.replacement!))))) errors.push(`${at}: onRetirement "redirects" needs a vendor quote that states the rerouting and names the replacement`);
      if (e.onRetirement === "fails" && !outcomeQuotes.some((q) => FAIL_WORDS.test(q))) errors.push(`${at}: onRetirement "fails" needs a vendor quote that says requests fail`);
      if (e.outcomeSource) {
        const o = e.outcomeSource;
        if (!o.url?.startsWith("https://") || !o.quote?.trim() || !DATE.test(o.seenAt ?? "")) errors.push(`${at}: outcomeSource needs an https url, a quote and seenAt`);
        if (o.quote && o.quote.length > 300) errors.push(`${at}: outcomeSource quote longer than 300 characters`);
        if (o.quote && HIDDEN.test(o.quote)) errors.push(`${at}: outcomeSource quote contains hidden characters`);
        if (o.url && !hostAllowed({ upstream: e.upstream, source: { ...e.source, url: o.url } })) errors.push(`${at}: outcomeSource host is not on the allow-list for this ecosystem`);
      }
      if (e.notes && RELATIVE_TIME.test(e.notes)) errors.push(`${at}: notes use relative time ("${e.notes.match(RELATIVE_TIME)![0]}"); write the date`);
      if (e.notes) for (const m of e.notes.matchAll(/https?:\/\/([^\s/)'"]+)/g)) if (!hostAllowed({ upstream: e.upstream, source: { ...e.source, url: `https://${m[1]}/` } })) errors.push(`${at}: notes link to ${m[1]}, which is not a vendor documentation host`);
      if (e.id !== undefined && !ID.test(e.id)) errors.push(`${at}: bad id ${e.id}`);
      if (e.verification && !STATES.has(e.verification.state)) errors.push(`${at}: unknown verification state ${e.verification.state}`);
      if (e.verification?.state === "verified" && e.verification.method !== "legacy" && !e.verification.by) errors.push(`${at}: verified without a verifier`);
      for (const t of e.supersedes ?? []) tombstoned.add(t);
      if (!e.type || e.type === "info") return;
      const id = e.id ?? legacyChangeId(e);
      if (ids.has(id)) errors.push(`${at}: duplicate change id ${id} (also ${ids.get(id)})`);
      ids.set(id, at);
    });
  }
  if (previous) {
    for (const c of changeItemsFrom(previous.files)) {
      if (!ids.has(c.id) && !tombstoned.has(c.id)) errors.push(`change ${c.id} (${c.title}) was in ${previous.version} and is gone without a tombstone (add it to a successor's supersedes)`);
    }
  }
  return errors;
}

/** Parse and verify a build fetched from storage; throws if the hash does not match the manifest. */
export async function loadDataset(body: string, manifest?: Pick<DatasetManifest, "sha256" | "version">): Promise<LoadedDataset> {
  if (manifest && (await sha256Hex(body)) !== manifest.sha256) throw new Error(`dataset ${manifest.version}: sha256 mismatch`);
  const build = JSON.parse(body) as DatasetBuild;
  if (build.schema !== DATASET_SCHEMA) throw new Error(`unknown dataset schema ${build.schema}`);
  if (manifest && build.version !== manifest.version) throw new Error(`dataset version ${build.version} does not match manifest ${manifest.version}`);
  return { version: build.version, builtAt: build.builtAt, changes: changeItemsFrom(build.files), lifecycle: lifecycleIndex(build.files) };
}

/** The dataset bundled into a tool build (the CLI, the MCP server and the Action read it from disk). */
export async function bundledDataset(files: LifecycleFile[], today?: string): Promise<LoadedDataset> {
  return { version: await datasetVersion(files), changes: changeItemsFrom(files, today), lifecycle: lifecycleIndex(files, today) };
}
