# @realmonsters/scan

Builds an inventory of what a repository depends on: packages, runtimes, container images, GitHub Actions, LLM model IDs and public vendor API hosts, each with file:line evidence and the places in code that use them.

```sh
npx -p @realmonsters/scan realmonsters check .                 # find upstream risks (scan + match + report, offline)
npx -p @realmonsters/scan realmonsters-scan . --out inventory.json   # just the inventory
```

`realmonsters check` options: `--fail-on <none|info|low|medium|high|critical>` (default none), `--sarif <file>`,
`--report <file>`, `--json <file>`, `--outputs <file>`, `--data <dir>`, `--min-severity <level>`, `--today YYYY-MM-DD`.
Exit codes: 0 ok, 1 the `--fail-on` threshold was reached, 2 usage error, 3 failed. The lifecycle data is bundled in the
package, so `check` never goes online; every run prints the data's date and warns when it is older than 30 days.

## What it does not do

- **No network.** The scanner imports no network or process modules. You can prove it by running it under Node's permission model, which denies network and child processes unless explicitly allowed:

  ```sh
  node --permission --allow-fs-read="$(pwd)/*" --allow-fs-read="$(npm root -g)/*" \
       --allow-fs-write="$(pwd)/inventory.json" \
       "$(npm root -g)/@realmonsters/scan/dist/cli.js" . --out inventory.json
  ```

- **No source code.** The output contains file paths, line numbers, package names, versions, model IDs, imported symbol names and public vendor hostnames. It never contains a line of your code.
- **No secrets.** Real `.env*` files, `.envrc`, `.npmrc`, `.netrc` and key files are never opened. Anything credential-shaped is withheld, and every output string must pass a strict allow-list.
- **No internal hostnames.** Only known public vendors are named (e.g. `api.anthropic.com`, `zendesk.com`). Internal hosts, IP addresses, private registries and custom CI runner names are counted, never named.

Read `inventory.json` before you send it anywhere.
