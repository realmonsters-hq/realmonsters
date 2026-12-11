// Upstream-risk report (`realmonsters check --report`). Plain vocabulary, one voice: what changed, where it lands, by when, what to do,
// with the vendor quoted verbatim. At most three action items; everything else is listed, not pushed.
import type { MatchResult, Risk } from "@realmonsters/core";
import { cleanText, displayQuote, mdText, safeId, safeLabel, safeUrl, slackText } from "@realmonsters/core";

const MAX_ACTIONS = 3;
const LABEL: Record<string, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low", info: "Info" };

export interface ReportOptions { previous?: MatchResult }

function where(r: Risk, max = 3): string {
  const installs = r.locations.filter((l) => l.install).map((l) => l.install!);
  const files = [...new Set(r.locations.filter((l) => !l.install).map((l) => (l.line ? `${l.file}:${l.line}` : l.file)))];
  const parts: string[] = [];
  if (installs.length) parts.push(`${installs.length} install${installs.length > 1 ? "s" : ""} (${installs.slice(0, max).map((x) => mdText(x, 80)).join(", ")}${installs.length > max ? ", …" : ""})`);
  if (files.length) parts.push(files.slice(0, max).map((f) => `\`${cleanText(f, 200).replace(/`/g, "")}\``).join(", ") + (files.length > max ? ` and ${files.length - max} more` : ""));
  return parts.join("; ") || "your stack";
}

function when(r: Risk): string {
  if (r.deadline === undefined || r.daysToDeadline === undefined) return "no fixed date";
  if (r.daysToDeadline < 0) return `${r.deadline} (${-r.daysToDeadline} days ago)`;
  if (r.daysToDeadline === 0) return `${r.deadline} (today)`;
  return `${r.deadline} (in ${r.daysToDeadline} days)`;
}

/** How the evidence was checked (N7). Never claims a person reviewed what only a script checked. */
export function checkedText(r: Risk): string {
  const seen = safeId(r.evidence.seenAt) ?? "recently";
  const who = (r.confirmedBy ?? []).map((h) => safeId(h)).filter(Boolean).map((h) => `@${h}`).join(", ");
  const dispute = r.disputed && safeUrl(r.disputed.ref) ? ` A contributor disputes this entry ([comment](${safeUrl(r.disputed.ref)})); the maintainer is reviewing it.` : r.disputed ? " A contributor disputes this entry; the maintainer is reviewing it." : "";
  return base() + dispute;
  function base(): string {
  switch (r.verification) {
    case "verified": return "Reviewed by a person.";
    case "community": return `Quote checked ${seen}, then confirmed against the vendor page by contributors${who ? ` (${who})` : ""}. Not yet reviewed by the maintainer.`;
    case "quote-checked": return `Quote checked ${seen}. Not yet reviewed by a person.`;
    case "stale": return "The vendor page changed since this was checked; re-check before acting.";
    default: return "Machine-extracted; not all checks passed. Not yet reviewed by a person.";
  }
  }
}

function todo(r: Risk): string {
  const id = safeId(r.recommendedTarget), label = id ? undefined : safeLabel(r.recommendedTarget);
  if (label) return `Move to ${mdText(label, 160)}${r.type === "behavioral" || r.subject.startsWith("model:") ? " and run your evals before merging" : ""}.`;
  const target = id;
  if (target) return `Move to \`${target}\`${r.type === "behavioral" || r.subject.startsWith("model:") ? " and run your evals before merging" : ""}.`;
  switch (r.type) {
    case "eol": return "Plan the upgrade to a supported release line.";
    case "deprecation": return "Plan the migration before the deadline.";
    case "breaking": return "Read the change and check the listed call sites before upgrading.";
    case "security": return "Check whether this applies and patch.";
    default: return "Review.";
  }
}

/** A replacement the vendor quote does not name: offered, never instructed (N12). */
const possible = (r: Risk) => {
  const p = safeId(r.possibleReplacement) ?? safeLabel(r.possibleReplacement);
  return p && !r.recommendedTarget ? ` Possible replacement (not named in the vendor quote): \`${p.replace(/`/g, "")}\`.` : "";
};

/** The vendor's words, escaped so they render as text; the source link only if it is a plain https URL. */
const quote = (r: Risk) => {
  const url = safeUrl(r.evidence.url);
  return `> "${mdText(displayQuote(r.evidence.quote, 500), 500)}" — ${url ? `<${url}>` : "source withheld"}, seen ${safeId(r.evidence.seenAt) ?? "unknown"}`;
};
const title = (r: Risk) => mdText(r.title, 160);

export function weeklyMarkdown(m: MatchResult, opts: ReportOptions = {}): string {
  const open = m.risks.filter((r) => r.status === "open");
  const prevIds = new Set(opts.previous?.risks.map((r) => r.id) ?? []);
  const actions = open.filter((r) => r.severity >= 4).slice(0, MAX_ACTIONS);
  const rest = open.filter((r) => !actions.includes(r) && r.severity >= 2);
  const s = m.stats.bySeverity;
  const lines: string[] = [];
  lines.push(`# Upstream risks · ${mdText(m.tenant, 80)} · as of ${m.asOf}`, "");
  lines.push(`${open.length} open risks across ${m.stats.upstreams} watched upstreams: **${s.critical} Critical, ${s.high} High**, ${s.medium} Medium, ${s.low} Low, ${s.info} Info.` +
    (opts.previous ? ` ${open.filter((r) => !prevIds.has(r.id)).length} new since ${opts.previous.asOf}.` : ""), "");

  lines.push(actions.length ? `## Act this week (${actions.length})` : "## Act this week", "");
  if (!actions.length) lines.push("Nothing needs action this week.", "");
  actions.forEach((r, i) => {
    lines.push(`### ${i + 1}. ${LABEL[r.severityLabel]} · ${title(r)}`, "");
    lines.push(`- **Where:** ${where(r)}`);
    lines.push(`- **By when:** ${when(r)}`);
    lines.push(`- **Why ${LABEL[r.severityLabel]}:** ${mdText(r.whyThisSeverity)}`);
    lines.push(`- **What to do:** ${todo(r)}${possible(r)}`);
    lines.push(`- **Checked:** ${checkedText(r)}`);
    if (r.matchedVersions.length) lines.push(`- **Versions seen:** ${r.matchedVersions.map((v) => mdText(v, 60)).join(", ")}`);
    lines.push(`- **Plan it in your IDE:** ask your agent to "plan the migration for ${r.id}"`, "", quote(r), "");
  });

  if (rest.length) {
    lines.push("## Also open", "", "| Severity | Risk | By when | Where | Usage |", "|---|---|---|---|---|");
    for (const r of rest) lines.push(`| ${LABEL[r.severityLabel]} | ${title(r)} | ${when(r)} | ${where(r, 2).replace(/(?<!\\)\|/g, "/")} | ${r.usage} |`);
    lines.push("");
  }

  const upcoming = open.filter((r) => r.deadline && (r.daysToDeadline ?? -1) >= 0).sort((a, b) => a.deadline!.localeCompare(b.deadline!)).slice(0, 6);
  if (upcoming.length) {
    lines.push("## Next deadlines", "");
    for (const r of upcoming) lines.push(`- **${safeId(r.deadline) ?? ""}** · ${title(r)} · ${LABEL[r.severityLabel]}`);
    lines.push("");
  }
  if (s.info) lines.push(`${s.info} informational item${s.info > 1 ? "s" : ""} (previews, upgrade notes) are in the \`--json\` output and not listed here.`, "");
  lines.push(`Each item under "Act this week" quotes the vendor and the date we saw it; every item links its source in the \`--json\` output and SARIF. "Unknown usage" means we could not confirm it from your code, not that it does not apply. ${m.stats.unverifiedSkipped} unverified change items were withheld${m.stats.staleWithheld ? `, and ${m.stats.staleWithheld} whose source changed are waiting for a person to re-check` : ""}. Every entry carries the vendor's own words and a link, and a script re-checks each quote against the live page daily; "reviewed by a person" appears only where one did.`);
  return lines.join("\n") + "\n";
}

/** where() without Markdown, for Slack (which has its own escaping). */
const whereText = (r: Risk) => where(r).replace(/\\(.)/g, "$1").replace(/`/g, "");

/** Slack Block Kit payload for an incoming webhook. Only High and Critical items get their own section. */
export function weeklySlack(m: MatchResult): { text: string; blocks: unknown[] } {
  const open = m.risks.filter((r) => r.status === "open");
  const actions = open.filter((r) => r.severity >= 4).slice(0, MAX_ACTIONS);
  const s = m.stats.bySeverity;
  const blocks: unknown[] = [
    { type: "header", text: { type: "plain_text", text: `Upstream risks · ${cleanText(m.tenant, 80)}` } },
    { type: "section", text: { type: "mrkdwn", text: `*${s.critical} Critical, ${s.high} High*, ${s.medium} Medium, ${s.low} Low open across ${m.stats.upstreams} watched upstreams.` } },
  ];
  for (const r of actions) {
    blocks.push({ type: "divider" });
    blocks.push({ type: "section", text: { type: "mrkdwn", text: `*${LABEL[r.severityLabel]} · ${slackText(r.title, 160)}*\n${slackText(whereText(r))}\nBy ${when(r)}. ${slackText(todo(r))}` } });
    const url = safeUrl(r.evidence.url);
    blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: `"${slackText(displayQuote(r.evidence.quote, 240), 240)}" — ${url && !/[|<>]/.test(url) ? `<${url}|source>` : "source withheld"}, seen ${safeId(r.evidence.seenAt) ?? "unknown"} · \`${r.id}\`` }] });
  }
  if (!actions.length) blocks.push({ type: "section", text: { type: "mrkdwn", text: "Nothing needs action this week." } });
  return { text: `Upstream risks · ${cleanText(m.tenant, 80)}: ${s.critical} Critical, ${s.high} High`, blocks };
}
