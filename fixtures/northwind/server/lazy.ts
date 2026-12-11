export async function loadNotion() {
  const { Client } = await import("@notionhq/client");
  return Client;
}
export * from "@anthropic-ai/sdk/resources";
