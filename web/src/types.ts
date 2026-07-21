export type ExecutionStatus = "complete" | "partial" | "failed";
export type Verdict = "would_fire" | "would_not_fire" | "indeterminate";
export type ResourceStatus = "firing" | "healthy" | "no_data" | "error";

export interface ResourceResult {
  key: string;
  dimensions: Record<string, string>;
  status: ResourceStatus;
  severity: number | null;
  firingCount: number;
  message: string | null;
}

export interface DecisionTrace {
  evidenceId: string;
  resourceKey: string;
  conditionName: string;
  firedAtUtc: string;
  severity: number;
  summary: string;
  metrics: Record<string, number>;
}

export interface Provenance {
  monitorId: string;
  monitorName: string;
  monitorVersion: string | number | null;
  contentHash: string;
  tenant: string;
  windowStartUtc: string;
  windowEndUtc: string;
  source: string;
  homeStamp: string;
  generatedAtUtc: string;
}

export interface SimulationSummary {
  totalResources: number;
  firingResources: number;
  healthyResources: number;
  noDataResources: number;
  erroredResources: number;
}

export interface SimulationEnvelope {
  schemaVersion: "1";
  executionStatus: ExecutionStatus;
  verdict: Verdict;
  provenance: Provenance;
  summary: SimulationSummary;
  resources: ResourceResult[];
  decisionTraces: DecisionTrace[];
  diagnostics: string[];
  groupHierarchy?: string[];
}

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
  baseStatus: ResourceStatus | "absent";
  changeStatus: ResourceStatus | "absent";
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

export interface Comparison {
  schemaVersion: "1";
  base: { ref: string; envelope: SimulationEnvelope };
  change: { ref: string; envelope: SimulationEnvelope };
  diff: { resourceDiffs: ResourceDiff[]; summary: ComparisonSummary };
}

export interface BranchList {
  current: string;
  branches: string[];
  featureBranches: string[];
}

export interface MonitorRef {
  id: string;
  name: string;
}

export interface Health {
  authMode: "bearer" | "cookie" | null;
  genevaReachable: boolean;
  repoPath: string | null;
  detail: string;
}

export interface ResyncResult {
  fetched: boolean;
  pulled: boolean;
  branchCount: number;
  message: string;
}

export type TimeRange = "1h" | "6h" | "12h" | "24h";
