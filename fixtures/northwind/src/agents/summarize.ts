import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic({ baseURL: "https://api.anthropic.com" });
const MODEL = "claude-sonnet-4-5-20250929";
// never commit keys: ANTHROPIC_API_KEY=sk-ant-api03-ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ

export async function summarize(text: string) {
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 4096,
    messages: [{ role: "user", content: `Summarize the production plan:\n${text}` }],
  });
  return res.content[0];
}
