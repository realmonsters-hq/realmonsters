import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Inventory } from "@realmonsters/core";
import { scan } from "../src/scan.js";

let dir: string, inv: Inventory;
const find = (id: string) => inv.upstreams.find((u) => u.id === id);
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "rm-azure-"));
  await mkdir(path.join(dir, "infra"));
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "infra/main.tf"), `resource "azurerm_cognitive_deployment" "chat" {
  name                 = "chat"
  cognitive_account_id = azurerm_cognitive_account.ai.id
  model {
    format  = "OpenAI"
    name    = "gpt-4o"
    version = "2024-08-06"
  }
  sku { name = "Standard" }
}
resource "azurerm_cognitive_deployment" "embed" {
  model {
    format  = "OpenAI"
    name    = "text-embedding-3-small"
    version = var.embedding_version
  }
}
`);
  await writeFile(path.join(dir, "infra/main.bicep"), `resource dep 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = {
  name: 'mini'
  properties: {
    model: { format: 'OpenAI', name: 'gpt-4o-mini', version: '2024-07-18' }
    versionUpgradeOption: 'NoAutoUpgrade'
  }
}
`);
  await writeFile(path.join(dir, "infra/arm.json"), JSON.stringify({ resources: [{ type: "Microsoft.CognitiveServices/accounts/deployments", properties: { model: { format: "OpenAI", name: "o3-mini", version: "2025-01-31" } } }] }, null, 2));
  await writeFile(path.join(dir, "infra/deploy.sh"), `az cognitiveservices account deployment create --model-format OpenAI --model-name gpt-4.1 --model-version 2025-04-14 --deployment-name prod`);
  await writeFile(path.join(dir, "src/openai.ts"), `export const M = "gpt-4o";`);
  inv = await scan(dir);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("Azure OpenAI deployments from infrastructure code", () => {
  it("Terraform model block: name and pinned version", () => {
    const u = find("llm-model:azure-openai/gpt-4o")!;
    expect(u).toBeTruthy();
    expect(u.evidence.find((e) => e.file === "infra/main.tf")?.version).toBe("2024-08-06");
  });
  it("Bicep, ARM JSON and Azure CLI", () => {
    expect(find("llm-model:azure-openai/gpt-4o-mini")?.evidence[0].version).toBe("2024-07-18");
    expect(find("llm-model:azure-openai/o3-mini")?.evidence[0].version).toBe("2025-01-31");
    expect(find("llm-model:azure-openai/gpt-4.1")?.evidence[0].version).toBe("2025-04-14");
  });
  it("a version from a variable is not guessed", () => {
    const u = find("llm-model:azure-openai/text-embedding-3-small")!;
    expect(u).toBeTruthy();
    expect(u.evidence[0].version).toBeUndefined();
  });
  it("IaC lines are not also reported as OpenAI's own API; application code still is", () => {
    const openai = find("llm-model:openai/gpt-4o")!;
    expect(openai.evidence.map((e) => e.file)).toEqual(["src/openai.ts"]);
    expect(find("llm-model:openai/gpt-4o-mini")).toBeUndefined();
    expect(find("llm-model:openai/o3-mini")).toBeUndefined();
  });
});

describe("P4: id fragments built at run time are not model ids", () => {
  it("skips \"gpt-4o-\" + size and keeps full ids on the same line", async () => {
    const d = await mkdtemp(path.join(os.tmpdir(), "rm-frag-"));
    await writeFile(path.join(d, "a.ts"), `const m = "gpt-4o-" + size; const n = "gpt-4o-mini";`);
    const inv2 = await scan(d);
    expect(inv2.upstreams.map((u) => u.id)).toEqual(["llm-model:openai/gpt-4o-mini"]);
    await rm(d, { recursive: true, force: true });
  });
});
