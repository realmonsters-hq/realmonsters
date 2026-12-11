// Adversarial inputs from REVIEW-2026-11-08. Canaries are generated at runtime into a temp
// dir so no realistic-looking secret is committed to the repo.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { scan, normalizeVersion, parseImageRef } from "../src/scan.js";
import { redact, safeToken } from "../src/redact.js";
import { publicVendorHost } from "../src/hosts.js";
import type { Inventory } from "@realmonsters/core";

const r = (n: number, chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") =>
  Array.from({ length: n }, (_, i) => chars[(i * 7 + 3) % chars.length]).join("");

// Each canary is a credential shape; none may appear in the inventory.
const CANARIES: Record<string, string> = {
  awsId: "AKIA" + r(16, "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"),
  awsSecret: r(40, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/+"),
  ghClassic: "ghp_" + r(36),
  ghServer: "ghs_" + r(520),
  ghPat: "github_pat_" + r(70),
  glpat: "glpat-" + r(20),
  npm: "npm_" + r(36),
  pypi: "pypi-" + r(60),
  anthropic: "sk-ant-api03-" + r(80),
  openai: "sk-proj-" + r(48),
  stripe: ["sk", "live", r(24)].join("_"),
  stripeRk: ["rk", "live", r(24)].join("_"),
  twilio: "SK" + r(32, "0123456789abcdef"),
  sendgrid: "SG." + r(22) + "." + r(43),
  vault: "hvs." + r(90),
  slackBot: "xoxb-" + r(10, "0123456789") + "-" + r(24),
  jwt: "eyJ" + r(20) + "." + r(30) + "." + r(43),
  dbPassword: "S3cretPassw0rd",
};

let dir: string;
let inv: Inventory;
let json: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "rm-hostile-"));
  const w = async (p: string, s: string) => { await mkdir(path.dirname(path.join(dir, p)), { recursive: true }); await writeFile(path.join(dir, p), s); };
  await w("package.json", JSON.stringify({
    dependencies: {
      "private-lib": `git+https://deploy:${CANARIES.dbPassword}@npm.corp.internal/lib.git`,
      "gl-lib": `git+https://oauth2:${CANARIES.glpat}@gitlab.com/acme/lib.git`,
      "shared": "file:/Users/jdoe/dev/shared-lib",
      "aliased": "npm:react@18",
      react: "^17.0.0",
      "llama3-tokenizer": "^1.0.0",
    },
    scripts: { build: "vite build" },
    devDependencies: { vite: "^6.0.0" },
  }, null, 2));
  await w("apps/web/package.json", JSON.stringify({ dependencies: { react: "^19.0.0" } }));
  await w("requirements.txt", `ortools==9.15.6400\ngit+https://user:${CANARIES.dbPassword}@git.corp/x.git#egg=x\nhttps://files.internal/pkg.whl\n-e ./local\n`);
  await w("pyproject.toml", `[project]\nrequires-python = ">=3.10"\n\n[tool.poetry.dependencies]\npython = "^3.10"\nnumpy = "^2.0"\nprivate = { git = "https://${CANARIES.ghClassic}@github.com/acme/p.git" }\n`);
  await w("src/config.ts", [
    `const o1 = 1; const o3 = o1 + 2;`,
    `export const MODEL = "claude-sonnet-4-5@20250929";`,
    `const db = "postgres://app:${CANARIES.dbPassword}@db.internal:5432/app";`,
    `const vault = "https://vault.corp.internal/v1/secret";`,
    `const ip = "http://10.0.0.5:8080/health";`,
    `const s3 = "https://acme-prod-backups.s3.amazonaws.com/x";`,
    `const zd = "https://acme.zendesk.com/api/v2/tickets";`,
    `const notion = "https://api.notion.com/v1";`,
    `const DB_PASSWORD = "${CANARIES.dbPassword}";`,
    ...Object.entries(CANARIES).map(([k, v]) => `export const ${k} = "${v}";`),
    `const slackHook = "https://hooks.slack.com/services/T0000/B0000/${r(24)}";`,
    `const q = "https://api.example-vendor.com/v1?api_key=${r(32)}";`,
  ].join("\n"));
  await w("secrets/service-account.json", JSON.stringify({ type: "service_account", private_key_id: r(40, "0123456789abcdef"), client_email: "x@acme-prod.iam.gserviceaccount.com" }));
  await w(".env.local", `ANTHROPIC_API_KEY=${CANARIES.anthropic}\n`);
  await w(".envrc", `export TOKEN=${CANARIES.ghPat}\n`);
  await w(".npmrc", `//registry.npmjs.org/:_authToken=${CANARIES.npm}\n`);
  await w(".env.example", `ASSISTANT_MODEL=claude-haiku-4-5-20251001\nINTERNAL_URL=https://jenkins.acme.corp\n`);
  await w("Dockerfile", `FROM node:22-slim AS base\nFROM base AS deps\nFROM localhost:5000/app:1.2\nFROM 123456789012.dkr.ecr.us-east-1.amazonaws.com/acme/api:3.1\nFROM node:\${NODE_VERSION}-slim\nFROM postgres:16\n`);
  await w(".github/workflows/ci.yml", `jobs:\n  a:\n    runs-on: [self-hosted, acme-gpu-runner-07]\n  b:\n    runs-on: \${{ matrix.os }}\n  c:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@8f4b7f84864484a7bf31766abe9204da3cbe65b3\n`);
  await w("terraform/rds.tf", `resource "aws_rds_cluster" "a" {\n  engine_version = "15.4"\n  engine         = "aurora-postgresql"\n}\nresource "aws_instance" "b" {\n  ami = "x"\n}\n`);
  await w("broken/package.json", "null");
  await w("broken/package-lock.json", "null");
  await w("broken/arr.json", "[]");
  await w("broken/deep.js", "x=" + "[".repeat(100_000) + "]".repeat(100_000));
  await w("broken/long.ts", `const a = "${"a".repeat(400_000)}";`);
  await symlink("/etc", path.join(dir, "etc-link")).catch(() => {});
  await w("inventory.json", JSON.stringify({ schema: "realmonsters.inventory/0.1", upstreams: [{ note: "gpt-4.1-should-not-be-detected", m: "'gpt-4.1-mini'" }] }, null, 2));
  inv = await scan(dir);
  json = JSON.stringify(inv);
});
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

const find = (id: string) => inv.upstreams.find((u) => u.id === id);

describe("hostile repo: nothing leaks", () => {
  for (const [name, value] of Object.entries(CANARIES)) {
    it(`canary ${name} absent`, () => expect(json).not.toContain(value));
  }
  it("no internal hosts, IPs, cloud resources, tenants, usernames or absolute paths", () => {
    for (const s of ["corp.internal", "db.internal", "10.0.0.5", "acme-prod-backups", "acme.zendesk", "jenkins.acme", "/Users/", "jdoe", "123456789012", "acme-gpu-runner", "iam.gserviceaccount"]) expect(json, s).not.toContain(s);
  });
  it("every string field passes the allow-list", () => {
    for (const u of inv.upstreams) {
      for (const s of [u.name, u.version, ...u.versions, ...u.evidence.map((e) => e.token), ...u.evidence.map((e) => e.version), ...u.callSites.map((c) => c.symbol)]) {
        if (s !== undefined) expect(safeToken(s).ok, s).toBe(true);
      }
      for (const e of [...u.evidence, ...u.callSites]) { expect(e.file.startsWith("/")).toBe(false); expect(e.file).not.toContain(".."); }
    }
  });
  it("skips secret files and symlinks; counts withheld hosts", () => {
    expect(inv.upstreams.some((u) => u.evidence.some((e) => /\.env\.local|\.envrc|\.npmrc|etc-link/.test(e.file)))).toBe(false);
    expect(inv.stats.hostsWithheld).toBeGreaterThan(0);
    expect(inv.stats.redactions).toBeGreaterThan(0);
  });
});

describe("hostile repo: robustness and correctness", () => {
  it("does not abort on null/array JSON, deep nesting or huge lines", () => {
    expect(inv.stats.filesScanned).toBeGreaterThan(5);
    expect(find("package:npm/vite")).toBeTruthy();
  });
  it("classifies non-semver ranges to fixed words", () => {
    expect(find("package:npm/private-lib")?.version).toBe("git");
    expect(find("package:npm/shared")?.version).toBe("local");
    expect(find("package:npm/aliased")?.version).toBe("alias");
  });
  it("keeps every version and flags conflicts", () => {
    const react = find("package:npm/react")!;
    expect(react.versions).toEqual(["^17.0.0", "^19.0.0"]);
    const node = find("runtime:other/node")!;
    expect(node.versions).toContain("22");
  });
  it("vite evidence points at devDependencies, not scripts", () => {
    const e = find("package:npm/vite")!.evidence[0];
    expect(e.line).toBeGreaterThan(10);
  });
  it("model IDs: no bare identifiers, no package names, Vertex form kept as Vertex", () => {
    expect(find("llm-model:openai/o1")).toBeUndefined();
    expect(find("llm-model:openai/o3")).toBeUndefined();
    expect(inv.upstreams.some((u) => u.id.startsWith("llm-model:meta/"))).toBe(false);
    // claude-…@date is Vertex AI's id: Vertex retires partner models on its own dates, so it is its own ecosystem.
    expect(find("llm-model:vertex-ai/claude-sonnet-4-5@20250929")).toBeTruthy();
    expect(find("llm-model:anthropic/claude-sonnet-4-5-20250929")).toBeUndefined();
    expect(find("llm-model:anthropic/claude-haiku-4-5-20251001")).toBeTruthy(); // from .env.example
  });
  it("never re-reads its own inventory output", () => {
    expect(inv.upstreams.some((u) => u.id.includes("gpt-4.1"))).toBe(false);
  });
  it("vendor hosts collapse tenants; non-vendors withheld", () => {
    expect(find("api-host:other/api.notion.com")).toBeTruthy();
    expect(find("api-host:other/zendesk.com")).toBeTruthy();
  });
  it("python: URLs and editable lines dropped; poetry deps read", () => {
    expect(find("package:pypi/ortools")?.version).toBe("9.15.6400");
    expect(find("package:pypi/numpy")).toBeTruthy();
    expect(inv.upstreams.some((u) => /pypi\/(?:git|https|x|\.)$/.test(u.id))).toBe(false);
    expect(find("runtime:other/python")?.versions).toEqual([">=3.10", "^3.10"]);
  });
  it("Dockerfile: stages skipped, private registries collapsed, variables ignored", () => {
    expect(find("container-image:docker/base")).toBeUndefined();
    expect(find("container-image:docker/private-registry/app")?.version).toBe("1.2");
    expect(find("container-image:docker/private-registry/api")?.version).toBe("3.1");
    expect(inv.upstreams.some((u) => u.id.includes("localhost"))).toBe(false);
    expect(find("runtime:other/postgres")?.versions).toContain("16");
  });
  it("workflows: custom runner labels collapsed, expressions ignored, SHA pins kept", () => {
    expect(find("github-runner:github-actions/self-hosted")).toBeTruthy();
    expect(find("github-runner:github-actions/ubuntu-24.04")).toBeTruthy();
    expect(inv.upstreams.some((u) => u.id.includes("${{"))).toBe(false);
    expect(find("github-action:github-actions/actions/checkout")?.version).toBe("8f4b7f84864484a7bf31766abe9204da3cbe65b3");
  });
  it("terraform: block-scoped engine, aurora normalised", () => {
    expect(find("runtime:other/postgres")?.versions).toContain("15.4");
    expect(find("runtime:other/db-engine")).toBeUndefined();
    expect(find("runtime:other/postgresql")).toBeUndefined();
  });
});

describe("units", () => {
  it("normalizeVersion", () => {
    expect(normalizeVersion("^1.2.3")).toBe("^1.2.3");
    expect(normalizeVersion(">=1 <2")).toBe(">=1 <2");
    expect(normalizeVersion("latest")).toBe("latest");
    expect(normalizeVersion("github:acme/x#main")).toBe("git");
    expect(normalizeVersion("acme/x")).toBe("git");
    expect(normalizeVersion("https://x/y.tgz")).toBe("url");
    expect(normalizeVersion("link:../x")).toBe("local");
    expect(normalizeVersion("workspace:*")).toBe("workspace");
    expect(normalizeVersion(42)).toBeUndefined();
  });
  it("parseImageRef", () => {
    expect(parseImageRef("node:20-slim")).toEqual({ image: "node", tag: "20-slim" });
    expect(parseImageRef("ghcr.io/acme/app:1")).toEqual({ image: "acme/app", tag: "1" });
    expect(parseImageRef("docker.io/library/postgres:16")).toEqual({ image: "postgres", tag: "16" });
    expect(parseImageRef("localhost:5000/app:1.2")).toEqual({ image: "private-registry/app", tag: "1.2" });
    expect(parseImageRef("node@sha256:abc")).toEqual({ image: "node", tag: undefined });
    expect(parseImageRef("node:${V}")).toBeNull();
  });
  it("publicVendorHost", () => {
    expect(publicVendorHost("api.anthropic.com")).toBe("api.anthropic.com");
    expect(publicVendorHost("acme.atlassian.net")).toBe("atlassian.net");
    expect(publicVendorHost("bedrock-runtime.us-east-1.amazonaws.com")).toBe("bedrock-runtime.amazonaws.com");
    for (const h of ["db.internal", "10.0.0.5", "acme.s3.amazonaws.com", "jenkins.acme.corp", "acme.example.com"]) expect(publicVendorHost(h), h).toBeNull();
  });
  it("redact covers the realistic corpus", () => {
    const corpus = [...Object.values(CANARIES).filter((v) => v !== CANARIES.dbPassword && v !== CANARIES.awsSecret),
      `AWS_SECRET_ACCESS_KEY=${CANARIES.awsSecret}`, `DB_PASSWORD=${CANARIES.dbPassword}`, `client_secret = "${r(24)}"`, `MY_SECRET=${r(16)}`,
      `ACCESS_TOKEN=${r(30)}`, `DefaultEndpointsProtocol=https;AccountName=x;AccountKey=${r(40)}==`, `redis://:${r(12)}@cache:6379`,
      `amqp://u:${r(12)}@mq:5672`, `"private_key_id": "${r(40, "0123456789abcdef")}"`, `//registry.npmjs.org/:_authToken=${r(36)}`];
    const missed = corpus.filter((s) => !redact(s).redacted);
    expect(missed).toEqual([]);
  });
  it("safeToken drops blobs but allows hex SHAs and normal tokens", () => {
    expect(safeToken(CANARIES.awsSecret).ok).toBe(false);
    expect(safeToken("actions/checkout@8f4b7f84864484a7bf31766abe9204da3cbe65b3").ok).toBe(true);
    for (const s of ["react@^19.2.0", "claude-sonnet-4-5-20250929", "api.notion.com", "node 22", "ReactFlow, Background, Node"]) expect(safeToken(s).ok, s).toBe(true);
    expect(safeToken("a".repeat(121)).ok).toBe(false);
    expect(safeToken("const x = require('y')").ok).toBe(false);
  });
});

describe("windows and binary files", () => {
  it("CRLF lockfiles and manifests parse", async () => {
    const { npmPackageLock, yarnLock, tomlPackageLock } = await import("../src/lockfiles.js");
    expect(yarnLock('"react@^19":\r\n  version "19.2.1"\r\n')[0].version).toBe("19.2.1");
    expect(tomlPackageLock('[[package]]\r\nname = "ortools"\r\nversion = "9.15"\r\n')[0].version).toBe("9.15");
    expect(npmPackageLock('{\r\n  "packages": {\r\n    "node_modules/a": { "version": "1.0.0" }\r\n  }\r\n}')[0].line).toBe(3);
  });
});

describe("model ID coverage", () => {
  it("detects current and legacy model ID shapes inside quotes, with the right vendor", async () => {
    const d = await mkdtemp(path.join(os.tmpdir(), "rm-models-"));
    const ids: [string, string][] = [
      ["gpt-6.1-sol", "openai"], ["gpt-realtime-2025-08-28", "openai"], ["gpt-image-1", "openai"], ["chatgpt-4o-latest", "openai"],
      ["o3-deep-research", "openai"], ["o1-preview", "openai"], ["tts-1-hd", "openai"], ["whisper-1", "openai"], ["dall-e-3", "openai"],
      ["text-davinci-003", "openai"], ["text-embedding-3-small", "openai"], ["text-embedding-004", "google"],
      ["gemini-2.5-flash", "google"], ["gemini-embedding-001", "google"], ["imagen-4.0-generate-001", "google"], ["veo-3.0-generate-001", "google"],
      ["claude-opus-4-5-20251101", "anthropic"],
    ];
    await writeFile(path.join(d, "models.ts"), ids.map(([id], i) => `export const m${i} = "${id}";`).join("\n") + "\nconst davinci = 1; const ada = 'ada';\n");
    const r = await scan(d);
    for (const [id, eco] of ids) expect(r.upstreams.some((u) => u.id === `llm-model:${eco}/${id}`), id).toBe(true);
    expect(r.upstreams.some((u) => /\/(?:ada|davinci)$/.test(u.id))).toBe(false); // bare legacy words are not models
    await rm(d, { recursive: true, force: true });
  });
});

describe("model ids from cloud platforms and newer vendors", () => {
  let dir: string, inv2: Inventory;
  const has = (id: string) => inv2.upstreams.some((u) => u.id === id);
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "rm-models-"));
    await writeFile(path.join(dir, "models.ts"), [
      `const a = "us.anthropic.claude-sonnet-4-5-20250929-v1:0";`,         // Bedrock cross-Region profile: prefix stripped
      `const b = "anthropic.claude-3-haiku-20240307-v1:0";`,
      `const c = "arn:aws:bedrock:us-east-1::foundation-model/meta.llama3-1-70b-instruct-v1:0";`,
      `const d = "global.anthropic.claude-fable-5-2";`,
      `const e = "deepseek.v3.1";`,
      `const f = "grok-4.20-0309";`,
      `const g = "command-a-03-2025";`,
      `const h = "embed-v4.0";`,
      `const i = "magistral-medium-2509";`,
      `const host = "https://google.com/x"; const az = "https://acme.openai.azure.com/"; const sdk = anthropic.Anthropic();`,
    ].join("\n"));
    inv2 = await scan(dir);
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));
  it("Bedrock ids keep the provider and drop the Region prefix", () => {
    expect(has("llm-model:aws-bedrock/anthropic.claude-sonnet-4-5-20250929-v1:0")).toBe(true);
    expect(has("llm-model:aws-bedrock/anthropic.claude-3-haiku-20240307-v1:0")).toBe(true);
    expect(has("llm-model:aws-bedrock/meta.llama3-1-70b-instruct-v1:0")).toBe(true);
    expect(has("llm-model:aws-bedrock/anthropic.claude-fable-5-2")).toBe(true);
    expect(has("llm-model:aws-bedrock/deepseek.v3.1")).toBe(true);
    // …and are not also read as Anthropic's own API ids, which retire on different dates.
    expect(inv2.upstreams.some((u) => u.id.startsWith("llm-model:anthropic/"))).toBe(false);
  });
  it("xAI, Cohere and newer Mistral ids", () => {
    expect(has("llm-model:xai/grok-4.20-0309")).toBe(true);
    expect(has("llm-model:cohere/command-a-03-2025")).toBe(true);
    expect(has("llm-model:cohere/embed-v4.0")).toBe(true);
    expect(has("llm-model:mistral/magistral-medium-2509")).toBe(true);
  });
  it("hostnames and SDK identifiers are not model ids", () => {
    expect(inv2.upstreams.filter((u) => u.kind === "llm-model" && /google\.com|azure|Anthropic\(/.test(u.id))).toEqual([]);
  });
});
