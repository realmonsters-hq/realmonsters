// Hostname policy (review H1). We only ever report hosts of known public vendors, and
// we report the vendor's registrable domain, never the customer's tenant subdomain
// (acme.zendesk.com -> zendesk.com). Everything else — IPs, private TLDs, cloud resource
// hosts, internal services — is counted in stats.hostsWithheld and never named.

const VENDOR_DOMAINS = [
  // AI
  "api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com", "aiplatform.googleapis.com", "api.mistral.ai",
  "api.cohere.com", "api.cohere.ai", "api.groq.com", "api.together.xyz", "api.fireworks.ai", "api.deepseek.com", "api.x.ai",
  "api.perplexity.ai", "api.replicate.com", "api-inference.huggingface.co", "huggingface.co", "api.elevenlabs.io", "api.deepgram.com",
  "api.assemblyai.com", "openai.azure.com", "bedrock-runtime.amazonaws.com", "api.voyageai.com", "api.pinecone.io",
  // dev platforms
  "api.github.com", "gitlab.com", "api.bitbucket.org", "api.vercel.com", "api.netlify.com", "api.cloudflare.com", "api.render.com",
  "api.fly.io", "api.heroku.com", "api.digitalocean.com", "supabase.co", "firebaseio.com", "api.linear.app", "sentry.io",
  "api.datadoghq.com", "api.datadoghq.eu", "api.pagerduty.com", "api.honeycomb.io", "api.launchdarkly.com", "api.statsig.com",
  "api.segment.io", "api.mixpanel.com", "api.amplitude.com", "app.posthog.com", "us.i.posthog.com", "eu.i.posthog.com",
  // collaboration
  "api.notion.com", "slack.com", "api.slack.com", "graph.microsoft.com", "login.microsoftonline.com", "atlassian.net",
  "api.atlassian.com", "api.asana.com", "api.monday.com", "api.clickup.com", "api.airtable.com", "api.figma.com", "api.zoom.us",
  "www.googleapis.com", "sheets.googleapis.com", "gmail.googleapis.com", "calendar.googleapis.com", "drive.googleapis.com",
  "discord.com", "api.telegram.org", "graph.facebook.com",
  // business
  "api.stripe.com", "api.paypal.com", "api-m.paypal.com", "connect.squareup.com", "api.adyen.com", "plaid.com", "api.wise.com",
  "salesforce.com", "force.com", "api.hubapi.com", "zendesk.com", "api.intercom.io", "myshopify.com", "api.shopify.com",
  "api.twilio.com", "api.sendgrid.com", "api.mailgun.net", "api.postmarkapp.com", "api.resend.com", "api.brevo.com",
  "api.docusign.net", "api.xero.com", "quickbooks.api.intuit.com", "api.chargebee.com", "api.paddle.com", "api.lemonsqueezy.com",
  // identity / security / maps
  "okta.com", "auth0.com", "api.workos.com", "api.clerk.com", "maps.googleapis.com", "api.mapbox.com",
  "acme-v02.api.letsencrypt.org",
];

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const PRIVATE_TLD = /\.(?:internal|local|localhost|lan|corp|home|intranet|private|test|invalid|example)$/i;

/** Returns the vendor domain to report, or null if the host must be withheld. */
export function publicVendorHost(host: string): string | null {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (IPV4.test(h) || h.includes(":") || PRIVATE_TLD.test(h)) return null;
  if (/^bedrock-runtime\.[a-z0-9-]+\.amazonaws\.com$/.test(h)) return "bedrock-runtime.amazonaws.com";
  for (const d of VENDOR_DOMAINS) if (h === d || h.endsWith("." + d)) return d;
  return null;
}
