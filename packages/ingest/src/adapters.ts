// Adapters (19 §4.3): turn one fetched body into entries. Day 5 ships the two JSON adapters, whose keys are natural
// (a release tag, a lifecycle cycle), so no key ladder is needed yet. The text layer of a JSON source is the
// canonical JSON of its entries: page_hash changes only when an entry does, never when a timestamp the API stamps
// on every response (endoflife.date's `generated_at`) does.

export interface Entry {
  key: string;                 // unique within the source
  rung: "tag" | "row";         // key-ladder rung (19 §4.6)
  title: string;
  url?: string;
  published_at?: string | null;
  body: string;                // what body_hash is computed over; for JSON adapters, canonical JSON of the fields
}

export interface AdapterResult { entries: Entry[]; layer: string }

const canon = (v: unknown): string => JSON.stringify(v, (_k, x) =>
  x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);

const finish = (entries: Entry[]): AdapterResult => {
  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { entries, layer: canon(entries) };
};

/** endoflife.date API v1 `/products/<p>`. `latest` (the newest patch) is left out: it moves with every patch
 *  release and says nothing about lifecycle, which is what this source is for (detection only, `secondary: true`). */
export function eolApi(json: string, url: string): AdapterResult {
  const d = JSON.parse(json);
  const releases = d?.result?.releases;
  if (!Array.isArray(releases)) throw new Error("eol-api: no result.releases");
  const product = d.result.name ?? new URL(url).pathname.split("/").pop();
  return finish(releases.map((r: any) => {
    if (typeof r?.name !== "string") throw new Error("eol-api: release without name");
    const fields = { cycle: r.name, label: r.label ?? null, releaseDate: r.releaseDate ?? null, isLts: r.isLts ?? null, ltsFrom: r.ltsFrom ?? null,
      eoasFrom: r.eoasFrom ?? null, eolFrom: r.eolFrom ?? null, eoesFrom: r.eoesFrom ?? null, isMaintained: r.isMaintained ?? null };
    return { key: `cycle:${r.name}`, rung: "row" as const, title: `${product} ${r.label ?? r.name}`, url: `https://endoflife.date/${product}`,
      published_at: r.releaseDate ?? null, body: canon(fields) };
  }));
}

const MAX_BODY_CHARS = 64_000;

/** GitHub REST `GET /repos/{o}/{r}/releases`. Drafts are skipped (only visible with push access anyway). */
export function githubReleases(json: string): AdapterResult {
  const list = JSON.parse(json);
  if (!Array.isArray(list)) throw new Error("github: expected an array of releases");
  return finish(list.filter((r: any) => !r.draft).map((r: any) => {
    if (typeof r?.tag_name !== "string") throw new Error("github: release without tag_name");
    return { key: `tag:${r.tag_name}`, rung: "tag" as const, title: r.name || r.tag_name, url: r.html_url,
      published_at: r.published_at ?? null,
      body: canon({ tag: r.tag_name, name: r.name ?? null, prerelease: !!r.prerelease, body: String(r.body ?? "").replace(/\r\n/g, "\n").slice(0, MAX_BODY_CHARS) }) };
  }));
}

export const ADAPTER_IMPLS: Record<string, (body: string, url: string) => AdapterResult> = {
  "eol-api": eolApi,
  github: (b) => githubReleases(b),
};
