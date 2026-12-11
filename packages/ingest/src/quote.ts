// Quote check against a text layer (19-ingestion-architecture §4.4). Exact containment after the same folding
// the layer received; no fuzzy matching. A quote that fails is not evidence.
import { decodeEntities, fold, stripMdMarkup, type TextLayer } from "./norm.js";

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** Fold a quote the way its layer was folded: markdown markup is stripped only for markdown layers. */
export function normQuote(quote: string, kind: TextLayer): string {
  const q = fold(decodeEntities(quote));
  return flat(kind === "md" ? stripMdMarkup(q) : q);
}

export interface QuoteCheck { ok: boolean; span?: { start: number; end: number } }

/** Span offsets are over the whitespace-collapsed layer, which is what the check and the review page render. */
export function checkQuote(layer: string, quote: string, kind: TextLayer): QuoteCheck {
  const q = normQuote(quote, kind);
  if (!q) return { ok: false };
  const i = flat(layer).indexOf(q);
  return i < 0 ? { ok: false } : { ok: true, span: { start: i, end: i + q.length } };
}
