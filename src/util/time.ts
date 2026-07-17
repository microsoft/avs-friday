/** Geneva preview uses Unix epoch milliseconds for start/end times. */

const RANGE_MS: Readonly<Record<string, number>> = {
  "1h": 3_600_000,
  "6h": 21_600_000,
  "12h": 43_200_000,
  "24h": 86_400_000,
};

export type TimeRange = keyof typeof RANGE_MS;

export function unixMsToIso(ms: number): string {
  if (!Number.isFinite(ms)) throw new RangeError(`not a finite epoch ms: ${ms}`);
  return new Date(ms).toISOString();
}

export function isoToUnixMs(iso: string): number {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new RangeError(`invalid ISO datetime: ${iso}`);
  return t;
}

/** Duration in ms for a named range, or null if the name is unknown. */
export function parseTimeRange(range: string): number | null {
  return RANGE_MS[range] ?? null;
}

export const KNOWN_RANGES: readonly string[] = Object.keys(RANGE_MS);
