// Filesystem loader for change items. Core logic lives in changes-core.ts (no fs), shared with Workers.
import { bundledDataset, type LoadedDataset } from "./dataset.js";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { ChangeItem, LifecycleFile } from "@realmonsters/core";
import { changeItemsFrom, lifecycleIndex } from "./changes-core.js";

export { toChangeItem, changeItemsFrom, lifecycleIndex, type LifecycleLine } from "./changes-core.js";

export function loadChangeItems(dir: string, today?: string): ChangeItem[] {
  const files = readdirSync(dir).filter((x) => x.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as LifecycleFile);
  return changeItemsFrom(files, today);
}

export function loadLifecycle(dir: string, today?: string) {
  const files = readdirSync(dir).filter((x) => x.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as LifecycleFile);
  return lifecycleIndex(files, today);
}

/** The dataset in a directory, with its content-derived version (the same version the Worker reports for this data). */
export async function loadDatasetDir(dir: string, today?: string): Promise<LoadedDataset> {
  const files = readdirSync(dir).filter((x) => x.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as LifecycleFile);
  return bundledDataset(files, today);
}
