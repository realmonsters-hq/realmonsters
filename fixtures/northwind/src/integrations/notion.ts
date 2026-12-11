import { Client } from "@notionhq/client";

export const notion = new Client({ auth: process.env.NOTION_TOKEN, baseUrl: "https://api.notion.com/v1" });
export const DOCS = "https://example.com/docs";
