import { describe, expect, it } from "vitest";
import { htmlTableRows, textLayer } from "../src/index.js";

describe("embedded HTML tables", () => {
  it("become one GFM-style row per line, so quotes stored as \"a | b | c\" still match", () => {
    const md = "## Gemini 3 models\n\n<table>\n<tbody>\n<tr>\n<td>\n`gemini-3.5-flash`\n</td>\n<td>\nMay 19, 2026\n</td>\n<td>\nN/A\n</td>\n<td>\n`gemini-3.6-flash` (routes to `gemini-3.6-flash`)\n</td>\n</tr>\n</tbody>\n</table>\n";
    expect(textLayer(md, "md").layer).toContain("gemini-3.5-flash | May 19, 2026 | N/A | gemini-3.6-flash (routes to gemini-3.6-flash)");
  });
  it("drop empty anchors and leave text without tables alone", () => {
    expect(htmlTableRows('| **Jan 6, 2027** | <a id="x"></a>`tts-1` | Deprecated |')).toBe("| **Jan 6, 2027** | `tts-1` | Deprecated |");
    expect(htmlTableRows("plain\ntext")).toBe("plain\ntext");
  });
  it("is exported from the package", async () => {
    expect(typeof (await import("../src/index.js")).htmlTableRows).toBe("function");
  });
});
