import type {
  SimulationEnvelopeV1,
  DecisionTrace,
  ResourceResult,
  Verdict,
  ExecutionStatus,
  SimulationSummary,
} from "./envelope.js";

/**
 * A flat, presentation-ready view of an envelope. Both the HTML and Markdown
 * renderers consume this so they can never drift.
 */
export interface ReportModel {
  title: string;
  verdict: Verdict;
  verdictLabel: string;
  executionStatus: ExecutionStatus;
  trustBanner: string | null;
  monitor: { name: string; id: string; version: string; tenant: string };
  window: { startUtc: string; endUtc: string };
  generatedAtUtc: string;
  contentHash: string;
  homeStamp: string;
  source: string;
  counts: SimulationSummary;
  firings: DecisionTrace[];
  resources: ResourceResult[];
  groupDimension: string | null;
  groups: ResourceGroup[];
  diagnostics: string[];
}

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
  label: string;
  status: GroupStatus;
  counts: GroupCounts;
  resources: ResourceResult[];
}

const VERDICT_LABEL: Record<Verdict, string> = {
  would_fire: "WOULD FIRE",
  would_not_fire: "would not fire",
  indeterminate: "INDETERMINATE",
};

const STATUS_RANK: Record<ResourceResult["status"], number> = {
  firing: 0,
  error: 1,
  no_data: 2,
  healthy: 3,
};

const GROUP_RANK: Record<GroupStatus, number> = { fire: 0, unknown: 1, ok: 2 };

function trustBannerFor(env: SimulationEnvelopeV1): string | null {
  if (env.executionStatus === "failed") {
    return "Execution failed — no trustworthy verdict. The data below is incomplete.";
  }
  if (env.executionStatus === "partial") {
    return "Partial data — some resources could not be evaluated. Treat the verdict with caution.";
  }
  return null;
}

function sortResources(resources: ResourceResult[]): ResourceResult[] {
  return [...resources].sort((a, b) =>
    STATUS_RANK[a.status] === STATUS_RANK[b.status]
      ? a.key.localeCompare(b.key)
      : STATUS_RANK[a.status] - STATUS_RANK[b.status],
  );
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

// Parent follows the resources that actually evaluated; unknown/no-data never
// override a firing or healthy signal. Unknown only when nothing evaluated.
function groupStatus(counts: GroupCounts): GroupStatus {
  if (counts.firing > 0) return "fire";
  if (counts.healthy > 0) return "ok";
  return "unknown";
}

/** Pick the grouping dimension: explicit flag, else location, else first key. */
export function resolveGroupBy(
  resources: ResourceResult[],
  requested: string | null,
): string | null {
  if (requested === "none") return null;
  if (requested) return requested;
  const dims = resources[0] ? Object.keys(resources[0].dimensions) : [];
  if (dims.includes("location")) return "location";
  return dims[0] ?? null;
}

export function buildGroups(
  resources: ResourceResult[],
  groupBy: string | null,
): ResourceGroup[] {
  if (!groupBy) return [];
  const buckets = new Map<string, ResourceResult[]>();
  for (const r of resources) {
    const value = r.dimensions[groupBy] ?? "(none)";
    const bucket = buckets.get(value);
    if (bucket) bucket.push(r);
    else buckets.set(value, [r]);
  }

  const groups: ResourceGroup[] = [];
  for (const [value, bucket] of buckets) {
    const counts = countGroup(bucket);
    groups.push({
      dimension: groupBy,
      value,
      label: `${groupBy} = ${value}`,
      status: groupStatus(counts),
      counts,
      resources: sortResources(bucket),
    });
  }

  return groups.sort((a, b) =>
    GROUP_RANK[a.status] === GROUP_RANK[b.status]
      ? a.value.localeCompare(b.value)
      : GROUP_RANK[a.status] - GROUP_RANK[b.status],
  );
}

export function toReportModel(
  env: SimulationEnvelopeV1,
  groupBy: string | null = null,
): ReportModel {
  const version =
    env.provenance.monitorVersion === null ? "" : String(env.provenance.monitorVersion);

  const firings = [...env.decisionTraces].sort((a, b) =>
    a.firedAtUtc === b.firedAtUtc
      ? a.resourceKey.localeCompare(b.resourceKey)
      : a.firedAtUtc.localeCompare(b.firedAtUtc),
  );

  const resources = sortResources(env.resources);
  const groupDimension = resolveGroupBy(env.resources, groupBy);
  const groups = buildGroups(resources, groupDimension);

  return {
    title: `Monitor test — ${env.provenance.monitorName || env.provenance.monitorId}`,
    verdict: env.verdict,
    verdictLabel: VERDICT_LABEL[env.verdict],
    executionStatus: env.executionStatus,
    trustBanner: trustBannerFor(env),
    monitor: {
      name: env.provenance.monitorName,
      id: env.provenance.monitorId,
      version,
      tenant: env.provenance.tenant,
    },
    window: {
      startUtc: env.provenance.windowStartUtc,
      endUtc: env.provenance.windowEndUtc,
    },
    generatedAtUtc: env.provenance.generatedAtUtc,
    contentHash: env.provenance.contentHash,
    homeStamp: env.provenance.homeStamp,
    source: env.provenance.source,
    counts: env.summary,
    firings,
    resources,
    groupDimension,
    groups,
    diagnostics: env.diagnostics,
  };
}
