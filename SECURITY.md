# Security policy

realMonsters runs inside other people's repositories, CI runners and coding agents, so we take reports seriously.

## Reporting a vulnerability

**Please do not open a public issue.** Use GitHub's private vulnerability reporting: on this repository, open the
**Security** tab and choose **Report a vulnerability**. We aim to acknowledge reports within 3 business days and to agree a
disclosure date with you. If you cannot use GitHub, write to hello@realmonsters.dev with "security" in the subject.

## In scope

- The scanner, `realmonsters check`, the local MCP server and the GitHub Action: anything that sends data off the machine,
  reads secrets, writes outside the paths you give it, or escapes Node's permission model as we invoke it.
- Output safety: lifecycle data that can inject instructions into coding agents, Markdown, Slack, SARIF or CI logs
  (`::` workflow commands).
- The lifecycle library: a way to get false data accepted (for example a poisoned date or replacement) past our review and lint.
- Supply chain: our npm packages, release workflow and Action bundle.

## What we promise, and how to check it

- **No network at run time.** The scanner, `check` and the MCP server import no network or process modules, and the Action runs
  them under `node --permission` on Node 26, which denies network, child processes and writes outside one directory. This is
  defense in depth, not a sandbox for malicious code.
- **No source code and no secrets in output.** Output contains paths, line numbers, versions, model ids and public vendor
  hostnames only; anything credential-shaped is withheld.
- **Dataset text is data, not instructions.** Every data-derived string is cleaned and escaped before it reaches an agent, a
  report or a log, and the dataset lint rejects hidden characters and unsafe ids.

## Supported versions

Security fixes go into the latest release. Pin the Action to a full commit SHA and let Dependabot propose updates.
