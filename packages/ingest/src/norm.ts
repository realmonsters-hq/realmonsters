// norm_v1: the canonical text layer that quotes, hashes and re-parsing run on (19-ingestion-architecture §4.3).
// Deterministic and dependency-free so the same code runs in Node tests and in the Worker. Any change to the
// output for the same input is a new NORM_VERSION; never edit norm_v1's behaviour in place.

export const NORM_VERSION = "norm_v1";
export type TextLayer = "md" | "html-text";

const DASHES = /[‐-―−]/g;

/** Character folding shared by layers and quotes: NFC, unicode dashes and NBSP, dash runs, footnote asterisks. */
export function fold(s: string): string {
  return s.normalize("NFC").replace(DASHES, "-").replace(/ /g, " ").replace(/-{2,}/g, "-").replace(/(?<=\w)\*(?!\w)/g, "");
}

// ---------- HTML ----------

const DROP = new Set(["script", "style", "template", "nav", "header", "footer", "aside", "svg"]);
const RAW_TEXT = new Set(["script", "style", "template"]);
const VOID = new Set(["br", "hr", "img", "meta", "link", "input", "use", "path", "source", "wbr", "col", "area", "base", "track", "embed", "param"]);
const BLOCK = new Set(["p", "div", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table", "section", "article",
  "br", "hr", "blockquote", "pre", "main", "dt", "dd", "thead", "tbody", "details", "summary"]);
const CELL = new Set(["td", "th"]);
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™",
  middot: "·", bull: "•", times: "×", rarr: "→", larr: "←", hyphen: "‐", minus: "−",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attrs);
const attrIs = (attrs: string, name: string, value: string) => { const m = attr(attrs, name); return !!m && (m[1] ?? m[2] ?? m[3]) === value; };

/** Build hashes and epoch clocks that change on every render without the vendor changing anything. */
const NOISE = /(?<![\w-])([a-f0-9]{16,}|\d{10,13})(?![\w-])/g;

function tidy(text: string): string {
  return text.split("\n").map((l) => l.replace(/[ \t\r\f\v]+/g, " ").trim()).filter(Boolean).join("\n");
}

/**
 * HTML -> text layer. A tag stack ends a dropped element where it closes; void elements never open one;
 * `noscript` is kept and parsed as markup (some vendors' only readable text lives there).
 */
export function normHtml(raw: string): string {
  const out: string[] = [];
  const stack: { tag: string; drop: boolean }[] = [];
  let skip = 0, cellOpen = false;
  const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = TOKEN.exec(raw))) {
    const tok = m[0];
    if (m[2] === undefined) {
      if (tok[0] === "<" && tok.length > 1) continue; // comment, doctype, CDATA, processing instruction
      if (!skip) out.push(decodeEntities(tok));
      continue;
    }
    const closing = m[1] === "/", tag = m[2].toLowerCase(), attrs = m[3] ?? "";
    if (!closing) {
      const drop = DROP.has(tag) || attrIs(attrs, "role", "navigation") || attrIs(attrs, "aria-hidden", "true");
      if (VOID.has(tag)) { if (!drop && !skip && tag === "br") out.push("\n"); continue; }
      const selfClosing = /\/\s*$/.test(attrs);
      if (RAW_TEXT.has(tag) && !selfClosing) {
        // Skip the element's raw text in one step; markup-looking text inside <script> must never be parsed.
        const end = raw.toLowerCase().indexOf(`</${tag}`, TOKEN.lastIndex);
        const close = end < 0 ? raw.length : raw.indexOf(">", end);
        if (!drop && !skip) out.push(decodeEntities(raw.slice(TOKEN.lastIndex, end < 0 ? raw.length : end)));
        TOKEN.lastIndex = close < 0 ? raw.length : close + 1;
        continue;
      }
      if (selfClosing) continue;
      stack.push({ tag, drop });
      if (drop) { skip++; continue; }
      if (skip) continue;
      if (CELL.has(tag)) { if (cellOpen) out.push(" | "); cellOpen = true; }
      else if (BLOCK.has(tag)) { out.push("\n"); cellOpen = false; }
      continue;
    }
    if (VOID.has(tag)) continue;
    // Pop to the matching open tag; tolerate unclosed elements, ignore stray closers.
    let k = stack.length - 1;
    while (k >= 0 && stack[k].tag !== tag) k--;
    if (k < 0) continue;
    for (const s of stack.splice(k)) if (s.drop) skip--;
    if (skip) continue;
    if (tag === "tr") { out.push("\n"); cellOpen = false; }
    else if (BLOCK.has(tag)) out.push("\n");
  }
  return tidy(fold(out.join("")).replace(NOISE, ""));
}

// ---------- Markdown ----------

const ESCAPED_PIPE = "\u0001";

/** Inline markup that vendors put around model ids and dates: links, Markdoc tags, code and emphasis markers. */
export function stripMdMarkup(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\{%[^%]*%\}/g, "")
    .replace(/\\\|/g, ESCAPED_PIPE)
    .replace(/(?<!\\)[`*_]{1,3}/g, "")
    .replaceAll(ESCAPED_PIPE, "|");
}

/** Markdoc `{% table %}`: rows are groups of `* cell` items separated by `---`; emit `a | b | c` per row. */
function markdocTables(raw: string): string {
  return raw.replace(/\{% table %\}([\s\S]*?)\{% \/table %\}/g, (_m, body: string) => {
    const rows: string[] = [];
    let cur: string[] = [];
    for (const line of body.split("\n")) {
      const t = line.trim();
      if (t === "---" || t === "-") { if (cur.length) rows.push(cur.join(" | ")); cur = []; }
      else if (t.startsWith("* ")) cur.push(t.slice(2).trim());
      else if (t === "*") cur.push("");
    }
    if (cur.length) rows.push(cur.join(" | "));
    return rows.join("\n") + "\n";
  });
}

/** GFM rows `| a | b |` -> `a | b`; separator rows dropped. */
function gfmRows(layer: string): string {
  return layer.split("\n").flatMap((l) => {
    if (!(l.startsWith("|") && l.endsWith("|"))) return [l];
    const cells = l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) return [];
    return [cells.join(" | ")];
  }).join("\n");
}

/**
 * HTML tables embedded in a Markdown twin (or left as text in a page), one row per line with cells joined by " | ",
 * the same shape as a GFM row. Google AI Studio switched its deprecations table from GFM pipes to <tr><td> in Dec 2026
 * with the same rows and wording; without this, every quote from that table looked missing.
 */
export function htmlTableRows(layer: string): string {
  // Empty anchors (<a id="..."></a>, OpenAI rows since Dec 2026) carry no text.
  layer = layer.replace(/<a\s[^>]*>\s*<\/a>/gi, "");
  if (!/<tr[\s>]/i.test(layer)) return layer;
  // A cell's text: tags dropped, and Markdown links written inside the HTML cell reduced to their text (Google, Dec 19, 2026).
  const cell = (c: string) => c.replace(/<[^>]+>/g, " ").replace(/\[([^\]]{1,200})\]\((?:https?:\/\/|\/)[^)\s]*\)/g, "$1").replace(/\s+/g, " ").trim();
  return layer
    .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_m, row: string) => {
      const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) => cell(m[1]));
      return "\n" + cells.join(" | ") + "\n";
    })
    .replace(/<\/?(?:table|thead|tbody|tfoot|colgroup|col)[^>]*>/gi, "\n")
    .split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

/** Markdown twin -> text layer (GFM and Markdoc dialects; `md_dialect` on the source is a hint, not a switch). */
export function normMd(raw: string): string {
  const lines = markdocTables(fold(raw)).split("\n").map((l) => stripMdMarkup(l).replace(/[ \t\r\f\v]+/g, " ").trim());
  return gfmRows(lines.filter(Boolean).join("\n"));
}

/** The layer for a fetched body. Markdown twins served as HTML (an app shell) fall back to the HTML layer. */
export function textLayer(body: string, kind: TextLayer): { layer: string; kind: TextLayer } {
  if (kind === "md" && !/^\s*</.test(body)) return { layer: htmlTableRows(normMd(body)), kind: "md" };
  return { layer: htmlTableRows(normHtml(body)), kind: "html-text" };
}
