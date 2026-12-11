// Secret redaction. Defense in depth: tokens are already rebuilt from parsed parts and
// must pass `safeToken`'s allow-list, but anything credential-shaped is still withheld.
// Conservative on purpose: a false positive costs one token of evidence; a false negative
// leaks a credential.

// Keyword before an assignment. Uses a non-alphanumeric lookbehind instead of \b so that
// DB_PASSWORD=, MY_SECRET=, client_secret = and ACCESS_TOKEN= all match.
const KW = "(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|secret[_-]?key|client[_-]?secret|private[_-]?key|auth[_-]?token|credentials?|dsn|sas)";

const PATTERNS: RegExp[] = [
  // cloud
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[0-9A-Z]{16}\b/,                 // AWS key ids
  /aws.{0,24}secret.{0,24}[:=]\s*['"]?[A-Za-z0-9/+=]{40}/i,             // AWS secret access key in context
  /AccountKey=[^;\s'"]+/i, /SharedAccessKey=[^;\s'"]+/i, /[?&]sig=[A-Za-z0-9%+/=]{16,}/i, // Azure
  /"private_key(?:_id)?"\s*:/, /"type"\s*:\s*"service_account"/,       // GCP service-account JSON
  /\bAIza[0-9A-Za-z_-]{30,}/,                                           // Google API key
  // source control and registries
  /\bgh[pousr]_[A-Za-z0-9_]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bglpat-[A-Za-z0-9_-]{20,}/, /\bgldt-[A-Za-z0-9_-]{20,}/,
  /\bnpm_[A-Za-z0-9]{36}\b/, /\bpypi-[A-Za-z0-9_-]{16,}/,
  /\/\/[^\s/]*:_authToken=/,                                            // .npmrc
  // AI providers
  /\bsk-ant-[A-Za-z0-9_-]{20,}/, /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/,
  // payments, messaging, SaaS
  /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{16,}/, /\bwhsec_[A-Za-z0-9]{16,}/,  // Stripe
  /\bSK[0-9a-fA-F]{32}\b/, /\bAC[0-9a-fA-F]{32}\b/,                     // Twilio
  /\bSG\.[\w-]{16,}\.[\w-]{16,}/,                                       // SendGrid
  /\bxox[abprse]-[A-Za-z0-9-]{10,}/, /hooks\.slack\.com\/services\/[A-Z0-9/]+/i,
  /discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+/i,
  /\bntn_[A-Za-z0-9]{30,}/, /\bsecret_[A-Za-z0-9]{30,}/,               // Notion
  /\bhv[sbr]\.[A-Za-z0-9_-]{20,}/,                                      // HashiCorp Vault
  /\blin_api_[A-Za-z0-9]{30,}/,                                         // Linear
  /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}/,                               // Shopify
  /\bdapi[a-f0-9]{32}/,                                                 // Databricks
  /\b(?:dd|datadog)[_-]?(?:api|app)[_-]?key\s*[:=]/i,                   // Datadog in context
  // structure
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,    // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /-----BEGIN OPENSSH PRIVATE KEY-----/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"]*:[^\s/@'"]+@/i,                   // basic-auth in any scheme
  /[?&](?:token|key|api[_-]?key|apikey|access_token|auth|signature|secret|password|pwd)=[^&\s'"]{6,}/i,
  new RegExp(`(?<![A-Za-z0-9])[A-Za-z0-9_]*${KW}[A-Za-z0-9_]*\\s*[:=]\\s*['"]?[^\\s'",;]{8,}`, "i"),
];

export interface RedactResult { token: string; redacted: boolean }

export function looksSecret(s: string): boolean {
  return PATTERNS.some((re) => re.test(s));
}

export function redact(token: string): RedactResult {
  return looksSecret(token) ? { token: "[REDACTED]", redacted: true } : { token, redacted: false };
}

/** True if the whole line looks like it carries a secret; callers skip such lines entirely. */
export function lineLooksSecret(line: string): boolean {
  return looksSecret(line);
}

// Output allow-list: every string we write must look like a package name, version, model ID,
// hostname, action ref or short symbol list. Anything else is dropped and counted.
const SAFE = /^[A-Za-z0-9@._/:^~<>=!*+,| -]{1,120}$/;
// High-entropy blobs (bare 40-char AWS secrets, random keys) are dropped even if charset-safe.
// Lowercase hex (git SHAs pinned in `uses: owner/action@<sha>`, digests) is allowed.
const BLOB = /[A-Za-z0-9+/]{32,}={0,2}/g;
function hasBlob(s: string): boolean {
  for (const m of s.matchAll(BLOB)) if (!/^[0-9a-f]+$/.test(m[0])) return true;
  return false;
}

export type Safe = { ok: true; value: string } | { ok: false; reason: "secret" | "unsafe" };

export function safeToken(raw: string | undefined): Safe {
  if (raw === undefined) return { ok: false, reason: "unsafe" };
  const s = raw.trim();
  if (looksSecret(s)) return { ok: false, reason: "secret" };
  if (!SAFE.test(s)) return { ok: false, reason: "unsafe" };
  if (hasBlob(s)) return { ok: false, reason: "secret" };
  return { ok: true, value: s };
}
