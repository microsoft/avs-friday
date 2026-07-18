import type { ResourceResult, ResourceStatus, Verdict } from "./types.js";

export const VERDICT_LABEL: Record<Verdict, string> = {
  would_fire: "WOULD FIRE",
  would_not_fire: "would not fire",
  indeterminate: "INDETERMINATE",
};

export const VERDICT_CLASS: Record<Verdict, string> = {
  would_fire: "fire",
  would_not_fire: "ok",
  indeterminate: "warn",
};

export const STATUS_CLASS: Record<ResourceStatus, string> = {
  firing: "fire",
  healthy: "ok",
  no_data: "muted",
  error: "warn",
};

const STATUS_RANK: Record<ResourceStatus, number> = { firing: 0, error: 1, no_data: 2, healthy: 3 };

export interface ResourceGroup {
  dimension: string;
  value: string;
  status: "fire" | "warn" | "ok";
  counts: { total: number; firing: number; healthy: number; noData: number; errored: number };
  resources: ResourceResult[];
}

export function groupDimensionFor(resources: ResourceResult[], requested: string | null): string | null {
  if (requested === "none") return null;
  if (requested) return requested;
  const dims = resources[0] ? Object.keys(resources[0].dimensions) : [];
  return dims.includes("location") ? "location" : (dims[0] ?? null);
}

export function dimensionKeys(resources: ResourceResult[]): string[] {
  return resources[0] ? Object.keys(resources[0].dimensions) : [];
}

export function buildGroups(resources: ResourceResult[], groupBy: string | null): ResourceGroup[] {
  if (!groupBy) return [];
  const buckets = new Map<string, ResourceResult[]>();
  for (const r of resources) {
    const value = r.dimensions[groupBy] ?? "(none)";
    const b = buckets.get(value);
    if (b) b.push(r);
    else buckets.set(value, [r]);
  }
  const groups: ResourceGroup[] = [];
  for (const [value, bucket] of buckets) {
    const counts = {
      total: bucket.length,
      firing: bucket.filter((r) => r.status === "firing").length,
      healthy: bucket.filter((r) => r.status === "healthy").length,
      noData: bucket.filter((r) => r.status === "no_data").length,
      errored: bucket.filter((r) => r.status === "error").length,
    };
    const status = counts.firing > 0 ? "fire" : counts.errored > 0 || counts.noData > 0 ? "warn" : "ok";
    const sorted = [...bucket].sort((a, b) =>
      STATUS_RANK[a.status] === STATUS_RANK[b.status] ? a.key.localeCompare(b.key) : STATUS_RANK[a.status] - STATUS_RANK[b.status],
    );
    groups.push({ dimension: groupBy, value, status, counts, resources: sorted });
  }
  const rank = { fire: 0, warn: 1, ok: 2 } as const;
  return groups.sort((a, b) => (rank[a.status] === rank[b.status] ? a.value.localeCompare(b.value) : rank[a.status] - rank[b.status]));
}

export function dimsLabel(key: string): string {
  return key.replace(/;/g, ", ");
}
