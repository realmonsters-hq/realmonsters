// Version helpers. Inventory versions are normalised strings ("20-slim", ">=22", "^19.2.0", "14.12", "3.10");
// lifecycle cycles are release lines ("20", "3.10", "14"). We compare the leading numeric components.

/** "20-slim" -> [20]; ">=3.10" -> [3,10]; "^19.2.0" -> [19,2,0]; "latest"/"git" -> null. */
export function numbers(v: string): number[] | null {
  const m = /(\d+(?:\.\d+)*)/.exec(v);
  return m ? m[1].split(".").map(Number) : null;
}

/** Numeric release line, or null when the cycle is descriptive ("node20 action runtime"). */
export function cycleNumbers(cycle: string): number[] | null {
  return /^\d+(?:\.\d+)*$/.test(cycle.trim()) ? cycle.trim().split(".").map(Number) : null;
}

/** True when the version's leading components equal the cycle's (python "3.10.4" is on cycle "3.10"). */
export function onCycle(version: string, cycle: string): boolean {
  if (version === cycle) return true; // exact model versions such as Azure "2024-08-06"
  const v = numbers(version), c = cycleNumbers(cycle);
  if (!v || !c || v.length < c.length) return v !== null && c !== null && v.length === 1 && c.length === 1 && v[0] === c[0];
  return c.every((n, i) => v[i] === n);
}

/** True when the version is on an older line than the cycle (used for "next major is breaking"). */
export function olderThanCycle(version: string, cycle: string): boolean {
  const v = numbers(version), c = cycleNumbers(cycle);
  if (!v || !c) return false;
  for (let i = 0; i < c.length; i++) {
    const a = v[i] ?? 0;
    if (a < c[i]) return true;
    if (a > c[i]) return false;
  }
  return false;
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}
