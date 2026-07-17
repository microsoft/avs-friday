import type {
  SimulationEnvelopeV1,
  ResourceResult,
  ResourceStatus,
} from "./envelope.js";

/**
 * Pure diff of two simulation envelopes (base ref vs change ref).
 *
 * Change-centric and fail-closed: a firing on the change side is always
 * surfaced, but a previously-firing resource is only called "resolved" when the
 * change side is known-healthy. An errored / no-data change side becomes
 * "indeterminate", never "resolved".
 */

export type SideStatus = ResourceStatus | "absent";

export type DiffType =
  | "new_resource"
  | "missing"
  | "new_firing"
  | "resolved"
  | "severity_up"
  | "severity_down"
  | "indeterminate"
  | "unchanged";

export interface ResourceDiff {
  key: string;
  dimensions: Record<string, string>;
  baseStatus: SideStatus;
  changeStatus: SideStatus;
  baseSeverity: number | null;
  changeSeverity: number | null;
  diffType: DiffType;
}

export interface ComparisonSummary {
  newFirings: number;
  resolvedFirings: number;
  severityUp: number;
  severityDown: number;
  newResource: number;
  missing: number;
  indeterminate: number;
  unchanged: number;
  baseFiring: number;
  changeFiring: number;
  firingsDelta: number;
}

export interface ComparisonV1 {
  schemaVersion: "1";
  base: { ref: string; envelope: SimulationEnvelopeV1 };
  change: { ref: string; envelope: SimulationEnvelopeV1 };
  diff: { resourceDiffs: ResourceDiff[]; summary: ComparisonSummary };
}

const SORT_ORDER: Record<DiffType, number> = {
  new_firing: 0,
  severity_up: 1,
  indeterminate: 2,
  missing: 3,
  new_resource: 4,
  severity_down: 5,
  resolved: 6,
  unchanged: 7,
};

function byKey(resources: ResourceResult[]): Map<string, ResourceResult> {
  return new Map(resources.map((r) => [r.key, r]));
}

function classify(
  base: ResourceResult | undefined,
  change: ResourceResult | undefined,
): DiffType {
  if (base && !change) return "missing";
  if (change && !base) return "new_resource";
  if (!base || !change) return "unchanged";

  const baseFiring = base.status === "firing";
  const changeFiring = change.status === "firing";

  if (changeFiring) {
    if (!baseFiring) return "new_firing";
    return compareSeverity(base.severity, change.severity);
  }
  if (change.status === "healthy") {
    return baseFiring ? "resolved" : "unchanged";
  }
  if (change.status === "error") return "indeterminate";
  // change.status === "no_data"
  return baseFiring ? "indeterminate" : "unchanged";
}

/** Lower severity number = more severe (sev1 worse than sev3). */
function compareSeverity(base: number | null, change: number | null): DiffType {
  if (base === null || change === null || base === change) return "unchanged";
  return change < base ? "severity_up" : "severity_down";
}

function toDiff(
  key: string,
  base: ResourceResult | undefined,
  change: ResourceResult | undefined,
): ResourceDiff {
  const source = change ?? base!;
  return {
    key,
    dimensions: source.dimensions,
    baseStatus: base ? base.status : "absent",
    changeStatus: change ? change.status : "absent",
    baseSeverity: base ? base.severity : null,
    changeSeverity: change ? change.severity : null,
    diffType: classify(base, change),
  };
}

function summarize(diffs: ResourceDiff[]): ComparisonSummary {
  const count = (t: DiffType) => diffs.filter((d) => d.diffType === t).length;
  const baseFiring = diffs.filter((d) => d.baseStatus === "firing").length;
  const changeFiring = diffs.filter((d) => d.changeStatus === "firing").length;
  const newResourceFiring = diffs.filter(
    (d) => d.diffType === "new_resource" && d.changeStatus === "firing",
  ).length;

  return {
    newFirings: count("new_firing") + newResourceFiring,
    resolvedFirings: count("resolved"),
    severityUp: count("severity_up"),
    severityDown: count("severity_down"),
    newResource: count("new_resource"),
    missing: count("missing"),
    indeterminate: count("indeterminate"),
    unchanged: count("unchanged"),
    baseFiring,
    changeFiring,
    firingsDelta: changeFiring - baseFiring,
  };
}

export function compareEnvelopes(
  base: { ref: string; envelope: SimulationEnvelopeV1 },
  change: { ref: string; envelope: SimulationEnvelopeV1 },
): ComparisonV1 {
  const baseMap = byKey(base.envelope.resources);
  const changeMap = byKey(change.envelope.resources);
  const keys = new Set([...baseMap.keys(), ...changeMap.keys()]);

  const resourceDiffs = [...keys]
    .map((k) => toDiff(k, baseMap.get(k), changeMap.get(k)))
    .sort((a, b) =>
      SORT_ORDER[a.diffType] === SORT_ORDER[b.diffType]
        ? a.key.localeCompare(b.key)
        : SORT_ORDER[a.diffType] - SORT_ORDER[b.diffType],
    );

  return {
    schemaVersion: "1",
    base,
    change,
    diff: { resourceDiffs, summary: summarize(resourceDiffs) },
  };
}
