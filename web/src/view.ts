import type { ResourceResult, ResourceStatus, SimulationEnvelope, Verdict } from "./types.js";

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
  error: "muted",
};

export const STATUS_LABEL: Record<ResourceStatus, string> = {
  firing: "firing",
  healthy: "healthy",
  no_data: "no data",
  error: "unknown",
};

const STATUS_RANK: Record<ResourceStatus, number> = { firing: 0, error: 1, no_data: 2, healthy: 3 };

export type GroupStatus = "fire" | "unknown" | "ok";

export interface GroupCounts {
  total: number;
  firing: number;
  healthy: number;
  noData: number;
  errored: number;
}

export interface ResourceGroup {
  dimension: string;
  value: string;
  status: GroupStatus;
  counts: GroupCounts;
  children: ResourceGroup[];
  resources: ResourceResult[];
}

export function dimensionKeys(resources: ResourceResult[]): string[] {
  return resources[0] ? Object.keys(resources[0].dimensions) : [];
}

/**
 * Resolve the nesting hierarchy: `none` → flat; a comma-list overrides; else the
 * monitor's topology hierarchy (envelope.groupHierarchy), falling back to
 * single-level location (then first dim) for resource types we don't know.
 */
export function resolveHierarchy(env: SimulationEnvelope, requested: string | null): string[] {
  const dims = dimensionKeys(env.resources);
  const avail = new Set(dims);
  if (requested === "none") return [];
  if (requested && requested.trim().length > 0) {
    return requested
      .split(",")
      .map((s) => s.trim())
      .filter((d) => avail.has(d));
  }
  const fromTopology = (env.groupHierarchy ?? []).filter((d) => avail.has(d));
  if (fromTopology.length > 0) return fromTopology;
  if (avail.has("location")) return ["location"];
  return dims[0] ? [dims[0]] : [];
}

function countGroup(resources: ResourceResult[]): GroupCounts {
  return {
    total: resources.length,
    firing: resources.filter((r) => r.status === "firing").length,
    healthy: resources.filter((r) => r.status === "healthy").length,
    noData: resources.filter((r) => r.status === "no_data").length,
    errored: resources.filter((r) => r.status === "error").length,
  };
}

// Follows evaluated resources; unknown/no-data never override firing/healthy.
function groupStatus(counts: GroupCounts): GroupStatus {
  if (counts.firing > 0) return "fire";
  if (counts.healthy > 0) return "ok";
  return "unknown";
}

const GROUP_RANK: Record<GroupStatus, number> = { fire: 0, unknown: 1, ok: 2 };

function sortResources(resources: ResourceResult[]): ResourceResult[] {
  return [...resources].sort((a, b) =>
    STATUS_RANK[a.status] === STATUS_RANK[b.status]
      ? a.key.localeCompare(b.key)
      : STATUS_RANK[a.status] - STATUS_RANK[b.status],
  );
}

export function buildGroups(resources: ResourceResult[], hierarchy: string[]): ResourceGroup[] {
  return buildLevel(resources, hierarchy, 0);
}

/** Group one hierarchy level, recursing into the next; leaves live on the deepest level. */
function buildLevel(resources: ResourceResult[], hierarchy: string[], depth: number): ResourceGroup[] {
  const dim = hierarchy[depth];
  if (dim === undefined) return [];
  const buckets = new Map<string, ResourceResult[]>();
  for (const r of resources) {
    const value = r.dimensions[dim] ?? "(none)";
    const b = buckets.get(value);
    if (b) b.push(r);
    else buckets.set(value, [r]);
  }
  const groups: ResourceGroup[] = [];
  for (const [value, bucket] of buckets) {
    const counts = countGroup(bucket);
    const children = buildLevel(bucket, hierarchy, depth + 1);
    groups.push({
      dimension: dim,
      value,
      status: groupStatus(counts),
      counts,
      children,
      resources: children.length > 0 ? [] : sortResources(bucket),
    });
  }
  return groups.sort((a, b) =>
    GROUP_RANK[a.status] === GROUP_RANK[b.status]
      ? a.value.localeCompare(b.value)
      : GROUP_RANK[a.status] - GROUP_RANK[b.status],
  );
}

export function dimsLabel(key: string): string {
  return key.replace(/;/g, ", ");
}
