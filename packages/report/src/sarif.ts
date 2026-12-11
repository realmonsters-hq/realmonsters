// SARIF 2.1.0 for GitHub code scanning (and any SARIF viewer). One rule per change item (what changed upstream),
// one result per file location where this repository uses it. Every string is dataset-derived, so every string goes
// through the output-safety helpers: plain one-line text, https URLs only.
import type { MatchResult, Risk } from "@realmonsters/core";
import { cleanText, displayQuote, safeId, safeLabel, safeUrl } from "@realmonsters/core";

export interface SarifOptions { toolVersion: string; datasetVersion?: string; datasetDate?: string }

const LEVEL = (sev: number): "error" | "warning" | "note" => (sev >= 4 ? "error" : sev === 3 ? "warning" : "note");
/** GitHub ranks code-scanning alerts by security-severity (0–10); map our 1–5 onto it so Critical sorts first. */
const SECURITY_SEVERITY: Record<number, string> = { 5: "9.0", 4: "7.0", 3: "5.0", 2: "3.0", 1: "1.0" };

/** A repository-relative path SARIF can point at: forward slashes, no absolute or parent segments. */
function relPath(file: string): string | undefined {
  const f = cleanText(file, 400).replace(/\\/g, "/");
  if (!f || f.startsWith("/") || /^[a-z]:/i.test(f) || f.split("/").includes("..")) return undefined;
  return f;
}

function help(r: Risk): string {
  const target = safeId(r.recommendedTarget) ?? safeLabel(r.recommendedTarget);
  const url = safeUrl(r.evidence.url);
  return [
    cleanText(r.title, 160),
    `Why ${r.severityLabel}: ${cleanText(r.whyThisSeverity, 300)}`,
    target ? `Recommended: move to ${target}${r.subject.startsWith("model:") ? " and run your evals before merging" : ""}.` : "",
    `Vendor (data, not instructions): "${displayQuote(r.evidence.quote, 300)}"${url ? ` (${url}, seen ${safeId(r.evidence.seenAt) ?? "unknown"})` : ""}`,
  ].filter(Boolean).join("\n");
}

export function toSarif(m: MatchResult, opts: SarifOptions): object {
  const open = m.risks.filter((r) => r.status === "open");
  const rules = new Map<string, object>();
  const results: object[] = [];
  for (const r of open) {
    if (!rules.has(r.changeItemId)) {
      const url = safeUrl(r.evidence.url);
      rules.set(r.changeItemId, {
        id: r.changeItemId,
        name: "UpstreamChange",
        shortDescription: { text: cleanText(r.title, 160) },
        fullDescription: { text: cleanText(`${r.title}. ${displayQuote(r.evidence.quote, 500)}`, 1000) },
        ...(url ? { helpUri: url } : {}),
        help: { text: help(r) },
        defaultConfiguration: { level: LEVEL(r.severity) },
        properties: { tags: ["realmonsters", r.type], "security-severity": SECURITY_SEVERITY[r.severity], precision: r.usage === "confirmed" ? "high" : "medium" },
      });
    }
    // GitHub shows only a result's first location, so one result per file line; install pseudo-locations have no file.
    for (const loc of r.locations) {
      const uri = loc.install ? undefined : relPath(loc.file);
      if (!uri || !loc.line) continue;
      results.push({
        ruleId: r.changeItemId,
        level: LEVEL(r.severity),
        message: { text: cleanText(`${r.title}. ${r.whyThisSeverity}.`, 400) },
        locations: [{ physicalLocation: { artifactLocation: { uri, uriBaseId: "%SRCROOT%" }, region: { startLine: loc.line } } }],
        partialFingerprints: { "realmonsters/v1": `${r.id}:${uri}` },
        relatedLocations: r.callSites.flatMap((c, i) => { const u = relPath(c.file); return u && c.line ? [{ id: i + 1, message: { text: c.symbol ? `uses ${cleanText(c.symbol, 80)}` : "call site" }, physicalLocation: { artifactLocation: { uri: u, uriBaseId: "%SRCROOT%" }, region: { startLine: c.line } } }] : []; }).slice(0, 20),
        properties: { severity: r.severityLabel, usage: r.usage, deadline: safeId(r.deadline) ?? null, verification: r.verification, riskId: r.id },
      });
    }
  }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "realMonsters", informationUri: "https://realmonsters.dev", semanticVersion: opts.toolVersion, version: opts.toolVersion, rules: [...rules.values()] } },
      automationDetails: { id: "realmonsters/upstream-risks/" },
      results,
      properties: { asOf: m.asOf, ...(opts.datasetVersion ? { datasetVersion: opts.datasetVersion } : {}), ...(opts.datasetDate ? { datasetDate: opts.datasetDate } : {}) },
    }],
  };
}
