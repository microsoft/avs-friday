import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { monitorGitPath } from "../config.js";

/**
 * Resource-type topology. Geneva's tenant TopologyConfig declares, per resource
 * type, the ordered `identifierProperties` that form its natural hierarchy
 * (e.g. ScriptingAgentHealthV4 = location > SddcID). FRIDAY reads that instead
 * of guessing, so grouping matches how the resource type is actually modeled.
 */

export type TopologyMap = Record<string, string[]>;

const cache = new Map<string, TopologyMap>();

/** Build { resourceType: identifierProperties[] } from a parsed topology config. */
export function parseTopology(json: unknown): TopologyMap {
  const map: TopologyMap = {};
  if (typeof json !== "object" || json === null) return map;
  const rtc = (json as { resourceTypeConfigurations?: unknown }).resourceTypeConfigurations;
  if (!Array.isArray(rtc)) return map;
  for (const entry of rtc) {
    const e = entry as { name?: unknown; identifierProperties?: unknown };
    if (typeof e.name !== "string") continue;
    if (!Array.isArray(e.identifierProperties)) continue;
    const props = e.identifierProperties.filter((p): p is string => typeof p === "string");
    if (props.length > 0) map[e.name] = props;
  }
  return map;
}

/**
 * Load the tenant topology from the monitor repo (`TopologyConfig/<tenant>.json`).
 * Returns an empty map when the repo or file is unavailable — grouping then
 * falls back to a flat/location default rather than failing.
 */
export async function loadTopologyMap(
  repoPath: string | undefined,
  tenant: string,
): Promise<TopologyMap> {
  if (!repoPath) return {};
  const file = join(repoPath, "TopologyConfig", `${tenant}.json`);
  const cached = cache.get(file);
  if (cached) return cached;
  let map: TopologyMap = {};
  try {
    map = parseTopology(JSON.parse(await readFile(file, "utf8")));
  } catch {
    map = {};
  }
  cache.set(file, map);
  return map;
}

/** Default loader used by the simulation path: reads from the configured repo. */
export function loadTopologyForTenant(tenant: string): Promise<TopologyMap> {
  return loadTopologyMap(monitorGitPath(), tenant);
}

/** The declared hierarchy for a resource type, or [] when unknown. */
export function hierarchyForResourceType(
  map: TopologyMap,
  resourceType: string | undefined,
): string[] {
  if (!resourceType) return [];
  return map[resourceType] ?? [];
}

/** Keep only hierarchy levels whose dimension is actually present, in order. */
export function intersectHierarchy(hierarchy: string[], availableDims: string[]): string[] {
  const avail = new Set(availableDims);
  return hierarchy.filter((d) => avail.has(d));
}
