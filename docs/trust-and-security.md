# Trust and security

realMonsters runs inside your repositories, your CI runners and your coding agent. This page says what it promises, what it
does not, and how to check each promise yourself without taking our word for it.

- [What we promise](#what-we-promise) · [What we do not promise](#what-we-do-not-promise) · [Data flow](#data-flow) ·
  [Verify it yourself](#verify-it-yourself) · [What CI checks today](#what-ci-checks-today) · [Supply chain](#supply-chain) ·
  [Recommended policy](#recommended-policy) · [Reporting a vulnerability](#reporting-a-vulnerability)

## What we promise

| Promise | What it means | How to check |
|---|---|---|
| **No network at run time** | `realmonsters check`, `realmonsters-scan` and the MCP server open no network connections and start no processes. Their code imports no network or process modules, and the library is bundled. | [Read the imports](#2-read-what-the-code-imports) and [run it with network refused](#3-run-it-so-node-enforces-no-network). |
| **No source lines in output** | Output holds paths, line numbers, package names, versions, model ids, imported symbol names and public vendor hostnames. Never a line of your code. | [Search the output](#4-check-the-output-for-code-and-secrets). |
| **Credential-shaped strings are withheld** | Secret files (real `.env` files, `.envrc`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `credentials`, `id_rsa`, `id_ed25519`, and `*.pem`, `*.key`, `*.p12`, `*.pfx` and `*.jks` files) are never opened. Lines and values that match credential patterns are withheld, and every output string must pass a strict allow-list. This is pattern-based: a miss is a security bug, and we want to hear about it. | The `redactions` and `tokensDropped` counts in the inventory; [search the output](#4-check-the-output-for-code-and-secrets). |
| **No internal hostnames** | Only a fixed list of public vendor hosts is named. IP addresses and private domains are counted, never named. Images from private registries show as `private-registry/<image name>` (the registry host is withheld). Custom runner labels show as `self-hosted`. | The `hostsWithheld` count; search the output for your internal domains. |
| **Writes only where you say** | `check` writes only the files you name. `realmonsters-scan` writes only `--out`. The MCP server writes nothing. The Action writes only in `$RUNNER_TEMP/realmonsters/`, then to GitHub's output and summary files. | Run under `--permission` with one allowed write folder, or none. |
| **Library text is treated as data** | Vendor quotes are at most 300 characters, come only from allow-listed vendor documentation hosts, are cleaned of hidden characters, control characters and `::` workflow commands before they reach an agent, a report, SARIF or a CI log, and are labeled as data in every MCP result. The library build lints every entry, and a person reviews every data change. | `packages/core` output helpers; `scripts/build-dataset.ts`. |
| **Honest evidence labels** | "Reviewed by a person" appears only where a person reviewed the entry. | Each entry's `verification` record in `data/lifecycle/`. |
| **No account, no telemetry** | There is nothing to sign up for and nothing reports back. | [Run it with network refused](#3-run-it-so-node-enforces-no-network); it works the same. |

## What we do not promise

- **The permission model is defense in depth, not a sandbox for malicious code.** It makes the runtime enforce our own promise
  (this code does not use the network), so that a bug or a bad dependency cannot quietly break it. Do not run code you
  distrust under it and call that isolation.
- **The network lock needs Node 26.** The hardened commands on these pages require Node 26 or later. On older Node versions you
  rely on the code itself, which you can [read](#2-read-what-the-code-imports).
- **Installing is not offline.** `npx` and `npm install` contact the npm registry. Inside the Action, `actions/setup-node` may
  download Node 26 and receives the job's token by default. The promise covers the run, not the install.
- **Cleaning cannot make every sentence harmless.** It removes hidden characters and workflow commands; it cannot neutralize
  a plain-English instruction inside a 300-character quote. Review, the host allow-list and the data labels are what stand in
  the way. If a library entry reads like an instruction, [report it](#reporting-a-vulnerability).
- **Output is not anonymous.** It lists your file paths, dependencies, models and symbol names. For a private repository that
  can be sensitive. Read it before you paste it into a public issue.
- **A finding is not a promise.** Vendors change pages and dates move. Every finding links to the vendor's page; read it before
  you act.

## Data flow

| | CLI (`check`) | GitHub Action | MCP server |
|---|---|---|---|
| Runs on | your machine | your runner (Linux) | your machine, started by your agent |
| Reads | the directory you pass; the bundled library | `path` inside the workspace; the Action's own files | `--repo`; the bundled library |
| Writes | only files you name | `$RUNNER_TEMP/realmonsters/`, then appends to `$GITHUB_OUTPUT` and `$GITHUB_STEP_SUMMARY` | nothing |
| Network at run time | none | none in the check step; `setup-node` may download Node 26 | none |
| Tokens and secrets | none | the check step reads none; `setup-node` receives the job's `GITHUB_TOKEN` by default | none |
| Output goes to | your terminal and your files | the job log, job summary and step outputs, which GitHub stores and shows to anyone who can read the repository's Actions runs (everyone, on a public repository); code scanning only if you add the upload step | your agent's context, over stdio. **Your agent sends its context to its model provider**, so paths, line numbers, symbol names, model ids and vendor quotes leave your machine that way. Never source lines. |
| Enforced by Node 26 `--permission` | if you run the hardened command | the check step, always | if you use the hardened setup |

## Verify it yourself

### 1. Read the dependency list

`@realmonsters/scan` and `@realmonsters/mcp` each have one runtime dependency, `typescript`, pinned to an exact version
(`5.9.3`), used to read your imports. Neither package has install scripts. Check it yourself:

```sh
npm view @realmonsters/scan@0.1.2 dependencies scripts
npm view @realmonsters/mcp@0.1.2 dependencies scripts
```

The Action has no dependency to install: `action-dist/realmonsters.mjs` is one bundled file with `typescript` inlined.

### 2. Read what the code imports

For an installed package:

<!-- capture: verify-imports-cmd -->
```sh
PKG="$(npm root -g)/@realmonsters/scan"
grep -ohE '(from ?|import\(|require\()"[^"./][^"]*"' "$PKG"/dist/*.js | sort | uniq -c
```

This finds static imports, dynamic `import()` calls and `require()` calls of anything that is not a relative path. On the
current build of `@realmonsters/scan`:

<!-- capture: verify-imports -->
```text
   2 from "node:crypto"
   1 from "node:fs"
   3 from "node:fs/promises"
   2 from "node:path"
   1 from "node:url"
   1 from "typescript"
```

And of `@realmonsters/mcp`, which adds `node:readline` for stdio (set `PKG="$(npm root -g)/@realmonsters/mcp"` and run the same
`grep`):

<!-- capture: verify-imports-mcp -->
```text
   2 from "node:crypto"
   2 from "node:fs"
   1 from "node:fs/promises"
   3 from "node:path"
   1 from "node:readline"
   1 from "node:url"
   1 from "typescript"
```

No `http`, `https`, `net`, `tls`, `dns`, `dgram`, `child_process` or `worker_threads`. Node also has a global `fetch` that needs
no import, so look for that too (`cd "$PKG" && grep -c 'fetch(' dist/*.js`, with `PKG` set to the scan package):

<!-- capture: verify-fetch -->
```text
dist/check-U4WYDE6H.js:0
dist/chunk-5DRRJZSM.js:0
dist/cli.js:0
dist/scan.js:0
```

 In the source tree, the same holds for
`packages/scan/src`, `packages/mcp/src`, `packages/match/src`, `packages/report/src` and `packages/core/src`.

Do not grep the Action bundle for module names. It inlines the TypeScript compiler, which carries a list of Node's built-in
module names (`"child_process"`, `"net"` and others) that it uses to classify the imports it reads. That list is not an import.
The real proof for the Action is the next step: it runs with network refused.

### 3. Run it so Node enforces no network

First, see the lock work. On Node 26, `--permission` without `--allow-net` refuses network access before any connection is
made:

```sh
node --permission -e 'fetch("https://example.com").then(() => console.log("network ok"), (e) => console.log(e.cause?.code))'
```

<!-- capture: perm-fetch -->
```text
ERR_ACCESS_DENIED
```

Then run `check` the same way. Allow reads of the package and your repository, and writes to one folder only. With a global
install:

```sh
npm install -g --ignore-scripts @realmonsters/scan@0.1.2
PKG="$(npm root -g)/@realmonsters/scan"
mkdir -p /tmp/realmonsters-out
node --permission \
  --allow-fs-read="$PKG/*" --allow-fs-read="$PWD/*" \
  --allow-fs-write="/tmp/realmonsters-out/*" \
  "$PKG/dist/cli.js" check "$PWD" --json /tmp/realmonsters-out/risks.json
```

This needs a **global install**: there, `typescript` sits inside `$PKG/node_modules`, so `$PKG/*` covers it.

From a clone, build the bundle and allow reads of the whole checkout, because `typescript` is in the checkout's
root `node_modules`:

```sh
cd /path/to/realmonsters && npm ci --ignore-scripts && node packages/scan/build.mjs
mkdir -p /tmp/realmonsters-out
node --permission \
  --allow-fs-read="$PWD/*" --allow-fs-read="/path/to/your/repo/*" \
  --allow-fs-write="/tmp/realmonsters-out/*" \
  packages/scan/dist/cli.js check /path/to/your/repo --json /tmp/realmonsters-out/risks.json
```

For the one-line demo repository from [Getting started](getting-started.md#terminal), it completes normally:

<!-- capture: perm-clone-ok -->
```text
realMonsters check · try-realmonsters · as of 2026-12-11
Data: 2026-12-11 (0 days old) · 1046 entries · 2026-12-11.3463517b
Checked 1 upstreams (1 llm-model); 1 of 1 model ids are in the library.

  HIGH     whisper-1 retires 2027-02-26 · app.ts:1 · retires in 77 days

1 upstream risk: 0 Critical, 1 High, 0 Medium, 0 Low, 0 Info
```

If `check` needed the network, this run would fail. Now leave out `--allow-fs-write` and ask for a report: Node refuses the write
and the command exits `3`:

```sh
node --permission \
  --allow-fs-read="$PWD/*" --allow-fs-read="/path/to/your/repo/*" \
  packages/scan/dist/cli.js check /path/to/your/repo --report /tmp/realmonsters-out/r.md -q
```

<!-- capture: perm-write-denied -->
```text
realmonsters check: Access to this API has been restricted. Use --allow-fs-write to manage permissions.
```

If you allow too little to read (for example only `packages/scan/*` from a clone), Node refuses to load `typescript` and prints
a stack trace that ends in this line, with exit code `1`:

<!-- capture: perm-crash -->
```text
Error: Access to this API has been restricted. Use --allow-fs-read to manage permissions.
```

That is the permission model working, not realMonsters failing; widen `--allow-fs-read` as shown above. (Mapping such crashes to
exit code `3` with a one-line message is planned before 0.1.0, because `1` also means "`--fail-on` reached".)

The Action runs the check step this way on every run; read the `check` step in [`action.yml`](../action.yml). For the MCP
server, the [hardened setup](mcp.md#hardened-setup-node---permission) grants no write permission at all.

### 4. Check the output for code and secrets

The sample repository `fixtures/northwind` plants an Anthropic key, an AWS key id and a GitHub token in `.env`, `.env.example`
and a source comment. From a clone, write every output file and search them:

```sh
npx tsx packages/scan/src/cli.ts fixtures/northwind --out inventory.json
npx tsx packages/scan/src/cli.ts check fixtures/northwind -q --json risks.json --sarif rm.sarif --report report.md
grep -cE 'sk-ant|AKIA|ghp_' inventory.json risks.json rm.sarif report.md
```

<!-- capture: secret-grep -->
```text
inventory.json:0
risks.json:0
rm.sarif:0
report.md:0
```

Do the same on your own repository: take a distinctive line of your code, and a prefix of one of your real keys, and
`grep -F` for each in the output files. The summary line of `realmonsters-scan` also says what was held back, for example
`4 redacted, 1 non-vendor hosts withheld`.

## What CI checks today

The public repository's CI (`.github/workflows/ci.yml`) runs on every pull request and every push to `main`:

- **Tests:** on Node 22, 24 and 26, `npm ci --ignore-scripts`, a strict type check, the test suite and the library lint
  (`scripts/build-dataset.ts`).
- **Action bundle:** on Node 26, it builds `action-dist/` from source and runs that fresh build on `fixtures/northwind` under
  `node --permission`, with reads limited to the bundle and the fixture and writes limited to one temporary folder.

What CI does **not** check yet, and is planned before launch:

- that the `action-dist/` a release tag carries is byte-for-byte the bundle built from that commit (a rebuild-and-diff step);
- that the npm `dist/` folders match their source;
- the composite Action itself (`uses: ./`), including its path check and output steps.

Releases are published by a workflow ([`.github/workflows/release.yml`](../.github/workflows/release.yml)) with npm trusted publishing, so each version published that way carries npm provenance linking it to the commit and workflow run that built it: check with `npm audit signatures`, or look for the provenance badge on npmjs.com. Versions 0.1.2 and earlier were published by hand and have none.

## Supply chain

| What | At launch |
|---|---|
| Runtime dependencies | `typescript` 5.9.3, exact pin. Nothing else. |
| Install scripts | None in our packages. CI installs with `--ignore-scripts`. |
| Third-party actions | Pinned to full commit SHAs, in `action.yml` and in our CI. |
| Dependency updates in our repository | Dependabot, weekly. TypeScript majors are held until the import reader is ported. |
| npm provenance and signing | Not yet. |

## Recommended policy

- **CI:** allow `realmonsters-hq/realmonsters` pinned to a full commit SHA, with `permissions: contents: read` and
  `persist-credentials: false` on checkout. Use `pull_request`, never `pull_request_target` with a checkout of the pull
  request's code. Add `security-events: write` (and `actions: read` on private repositories) only for the SARIF upload, knowing
  that permissions apply to the whole job and that the upload turns findings into code scanning alerts. Read
  [GitHub Action → SARIF](github-action.md#sarif-upload-to-code-scanning) first.
- **Developer machines:** allow the MCP server through the [hardened setup](mcp.md#hardened-setup-node---permission) with a
  pinned version. Do not allow unpinned `npx -y @realmonsters/mcp`.
- **Updates:** take new versions through reviewed pull requests (Dependabot for the Action; by hand for MCP configs). Each
  update is also a new library snapshot.

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private vulnerability reporting (the repository's **Security** tab, then
**Report a vulnerability**), or write to hello@realmonsters.dev with "security" in the subject. We aim to acknowledge reports
within 3 business days. Scope and details: [SECURITY.md](../SECURITY.md).

---
[Docs home](README.md) · [How it works](how-it-works.md) · [GitHub Action](github-action.md) · [MCP](mcp.md) · [FAQ](faq.md)
