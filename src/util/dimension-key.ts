/**
 * Canonical key for a resource's dimension combination. Both the requested
 * combinations (a plain record) and Geneva's evaluated results (k/v pairs)
 * must map to the same string so they can be reconciled.
 */

export function keyFromRecord(record: Record<string, string>): string {
  return Object.entries(record)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(";");
}

export function keyFromPairs(pairs: ReadonlyArray<{ k: string; v: string }>): string {
  return [...pairs]
    .sort((a, b) => a.k.localeCompare(b.k))
    .map((d) => `${d.k}=${d.v}`)
    .join(";");
}
