// Hashes for change detection (19-ingestion-architecture §4.3): always over a norm_v1 text layer, never raw bytes,
// because vendor pages change their bytes on every request while their text stays the same.
import { NORM_VERSION } from "./norm.js";

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** page_hash / body_hash: the layer's hash, tagged with the normaliser that produced it. */
export async function layerHash(layer: string): Promise<{ hash: string; norm_version: string }> {
  return { hash: await sha256Hex(layer), norm_version: NORM_VERSION };
}
