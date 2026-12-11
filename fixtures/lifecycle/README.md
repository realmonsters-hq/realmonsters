# Frozen lifecycle data for tests

A snapshot of `data/lifecycle/` as of 2026-11-08. Behavior tests (match, report, server, ingest) read this copy, so the daily
library refresh can change `data/lifecycle/` without breaking code tests. Never refresh these files; if a test needs new
data, add an entry here on purpose. `packages/core/test/lifecycle.test.ts` validates the live `data/lifecycle/`.
