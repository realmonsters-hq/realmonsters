# @realmonsters/mcp

A local MCP server that tells your coding agent which upstream changes put this repository at risk: deprecations, end-of-life dates, breaking changes and LLM model retirements, with the exact files and lines they land on.

It runs on your machine. It scans the repository locally, matches it against the verified lifecycle dataset bundled in this package, and answers your agent. Nothing is sent anywhere.

> Status: pre-release (0.x).

## Tools (all read-only)

| Tool | What it does |
|---|---|
| `list_risks` | Open risks in this repo, most urgent first (severity 1 Info to 5 Critical, deadline, where) |
| `get_risk` | One risk in full: why this severity, versions seen, recommended target, vendor quote with source and date |
| `get_impact` | Every file:line where it is declared or used, with imported symbol names. Never returns source |
| `check_upgrade` | Before adding or upgrading a package, runtime or model: ok / ok_with_deadline / avoid / unknown |
| prompt `plan_migration` | Asks your agent to confirm where a risk lands and write a migration plan, asking before any edit |

## Install

Quickest (Claude Code, from the repository you want watched):

```sh
claude mcp add realmonsters -- npx -y @realmonsters/mcp --repo .
```

Hardened: install once, then run under Node's permission model so the runtime itself guarantees no network, no child
processes and no writes (Node 26 or later for the network lock):

```sh
npm install -g @realmonsters/mcp
```

Run it under Node's permission model so the Node runtime itself guarantees no network, no child processes and no writes:

**Claude Code** (from the repository you want watched):

```sh
PKG="$(npm root -g)/@realmonsters/mcp"
claude mcp add realmonsters -- node --permission \
  --allow-fs-read="$PKG/*" --allow-fs-read="$PWD/*" \
  "$PKG/dist/server.js" --repo "$PWD"
```

**Cursor** (`.cursor/mcp.json` in the repository; replace the two paths):

```json
{
  "mcpServers": {
    "realmonsters": {
      "command": "node",
      "args": ["--permission", "--allow-fs-read=/ABS/PATH/TO/GLOBAL/node_modules/@realmonsters/mcp/*",
               "--allow-fs-read=/ABS/PATH/TO/REPO/*",
               "/ABS/PATH/TO/GLOBAL/node_modules/@realmonsters/mcp/dist/server.js", "--repo", "/ABS/PATH/TO/REPO"]
    }
  }
}
```

Then ask your agent: *"What upstream risks does realmonsters see in this repo?"* or *"Plan the migration for rsk_…"*.

Requires Node 22 or later.
