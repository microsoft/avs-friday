import { createHash } from "node:crypto";
import type {
  BatchPreviewResult,
  CombinationResult,
  SinglePoint,
} from "../geneva/models.js";
import {
  simulationEnvelopeSchema,
  type SimulationEnvelopeV1,
  type ResourceResult,
  type DecisionTrace,
  type ExecutionStatus,
  type Verdict,
} from "./envelope.js";
import { unixMsToIso } from "../util/time.js";
import { keyFromPairs, keyFromRecord } from "../util/dimension-key.js";
import type { AcquisitionReport } from "../geneva/preview-client.js";
import { intersectHierarchy } from "../serve/topology.js";

export interface PreviewContext {
  monitor: { id: string; name: string; version: string | number | null };
  tenant: string;
  homeStamp: string;
  contentHash: string;
  windowStartMs: number;
  windowEndMs: number;
  generatedAtMs: number;
  acquisition: AcquisitionReport;
  topologyHierarchy: string[];
}

function dimensionMap(
  dims: ReadonlyArray<{ k: string; v: string }>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of dims) out[d.k] = d.v;
  return out;
}

function severityFromName(name: string): number | null {
  const m = /sev\s*(\d)/i.exec(name);
  return m ? Number(m[1]) : null;
}

function metricsAt(point: SinglePoint): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of point.eventEvaluatedResult) {
    if (e.value !== null && Number.isFinite(e.value)) out[e.eventName] = e.value;
  }
  return out;
}

function evidenceId(
  key: string,
  condition: string,
  firedAtUtc: string,
): string {
  return createHash("sha256")
    .update(`${key}|${condition}|${firedAtUtc}`)
    .digest("hex")
    .slice(0, 16);
}

interface ResourceEval {
  resource: ResourceResult;
  trace: DecisionTrace | null;
}

function normalizeMessage(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") return raw.length > 0 ? raw : null;
  if (Array.isArray(raw)) {
    const parts = raw
      .map((m) => (typeof m === "string" ? m : JSON.stringify(m)))
      .filter((s) => s.length > 0);
    return parts.length > 0 ? parts.join("; ") : null;
  }
  return JSON.stringify(raw);
}

function evaluateCombination(cr: CombinationResult): ResourceEval {
  const key = keyFromPairs(cr.dimensionCombination);
  const dimensions = dimensionMap(cr.dimensionCombination);
  const message = normalizeMessage(cr.message);

  if (message) {
    return {
      resource: { key, dimensions, status: "error", severity: null, firingCount: 0, message },
      trace: null,
    };
  }
  if (cr.evaluatedValue.length === 0) {
    return {
      resource: { key, dimensions, status: "no_data", severity: null, firingCount: 0, message: null },
      trace: null,
    };
  }

  let firingCount = 0;
  let firstFire: { point: SinglePoint; condition: string; summary: string } | null = null;
  let severity: number | null = null;

  for (const point of cr.evaluatedValue) {
    const violated = point.alertConditionResult.find((a) => a.violated);
    if (!violated) continue;
    firingCount++;
    if (!firstFire) {
      firstFire = { point, condition: violated.name, summary: violated.alertConditionSummary };
    }
    const sev = point.evaluatedResult?.alertSeverity ?? severityFromName(violated.name);
    if (sev !== null && sev !== undefined && (severity === null || sev < severity)) {
      severity = sev;
    }
  }

  if (!firstFire) {
    return {
      resource: { key, dimensions, status: "healthy", severity: null, firingCount: 0, message: null },
      trace: null,
    };
  }

  const firedAtUtc = new Date(firstFire.point.timestamp).toISOString();
  const trace: DecisionTrace = {
    evidenceId: evidenceId(key, firstFire.condition, firedAtUtc),
    resourceKey: key,
    conditionName: firstFire.condition,
    firedAtUtc,
    severity: severity ?? 0,
    summary: firstFire.summary,
    metrics: metricsAt(firstFire.point),
  };
  return {
    resource: { key, dimensions, status: "firing", severity, firingCount, message: null },
    trace,
  };
}

function deriveStatusAndVerdict(
  usableCount: number,
  firingCount: number,
  erroredCount: number,
  batchErrors: number,
): { executionStatus: ExecutionStatus; verdict: Verdict } {
  if (usableCount === 0) {
    return {
      executionStatus: batchErrors > 0 || erroredCount > 0 ? "failed" : "partial",
      verdict: "indeterminate",
    };
  }
  const verdict: Verdict = firingCount > 0 ? "would_fire" : "would_not_fire";
  const degraded = batchErrors > 0 || erroredCount > 0;
  return { executionStatus: degraded ? "partial" : "complete", verdict };
}

function failedResource(entry: { combination: Record<string, string>; reason: string }): ResourceResult {
  return {
    key: keyFromRecord(entry.combination),
    dimensions: entry.combination,
    status: "error",
    severity: null,
    firingCount: 0,
    message: `not evaluated — ${entry.reason}`,
  };
}

/** Map Geneva's preview result into the trust envelope (fail-closed). */
export function envelopeFromPreview(
  batch: BatchPreviewResult,
  ctx: PreviewContext,
): SimulationEnvelopeV1 {
  const evals = batch.combinationResult.map(evaluateCombination);
  const evaluated = evals.map((e) => e.resource);
  const decisionTraces = evals
    .map((e) => e.trace)
    .filter((t): t is DecisionTrace => t !== null);

  const evaluatedKeys = new Set(evaluated.map((r) => r.key));
  const failed = ctx.acquisition.failedCombinations
    .filter((e) => !evaluatedKeys.has(keyFromRecord(e.combination)))
    .map(failedResource);
  const resources = [...evaluated, ...failed];

  const firing = resources.filter((r) => r.status === "firing").length;
  const healthy = resources.filter((r) => r.status === "healthy").length;
  const noData = resources.filter((r) => r.status === "no_data").length;
  const errored = resources.filter((r) => r.status === "error").length;
  const usable = firing + healthy + noData;

  const { executionStatus, verdict } = deriveStatusAndVerdict(
    usable,
    firing,
    errored,
    ctx.acquisition.batchErrors.length,
  );

  const diagnostics: string[] = [...ctx.acquisition.batchErrors];
  if (usable === 0) {
    diagnostics.push("Geneva returned 0 evaluated resources for this monitor and window.");
  }
  if (errored > 0) {
    diagnostics.push(`${errored} of ${resources.length} resource(s) could not be evaluated.`);
  }

  const availableDims = resources[0] ? Object.keys(resources[0].dimensions) : [];
  const groupHierarchy = intersectHierarchy(ctx.topologyHierarchy, availableDims);

  const envelope: SimulationEnvelopeV1 = {
    schemaVersion: "1",
    executionStatus,
    verdict,
    provenance: {
      monitorId: ctx.monitor.id,
      monitorName: ctx.monitor.name,
      monitorVersion: ctx.monitor.version,
      contentHash: ctx.contentHash,
      tenant: ctx.tenant,
      windowStartUtc: unixMsToIso(ctx.windowStartMs),
      windowEndUtc: unixMsToIso(ctx.windowEndMs),
      source: "geneva-preview",
      homeStamp: ctx.homeStamp,
      generatedAtUtc: unixMsToIso(ctx.generatedAtMs),
    },
    summary: {
      totalResources: resources.length,
      firingResources: firing,
      healthyResources: healthy,
      noDataResources: noData,
      erroredResources: errored,
    },
    resources,
    decisionTraces,
    diagnostics,
    groupHierarchy,
  };

  return simulationEnvelopeSchema.parse(envelope);
}

/** Compute the monitor content hash used in provenance. */
export function monitorContentHash(raw: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(raw))
    .digest("hex")
    .slice(0, 32);
}
