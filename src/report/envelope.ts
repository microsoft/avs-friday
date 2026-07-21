import { z } from "zod";

/**
 * SimulationEnvelopeV1 — the trust contract every run produces.
 *
 * The core honesty rule: executionStatus (did we get a usable preview?) is
 * separate from verdict (what the data says). A failed or partial run can
 * never present a confident would_fire / would_not_fire.
 */

export const EXECUTION_STATUS = ["complete", "partial", "failed"] as const;
export const VERDICT = ["would_fire", "would_not_fire", "indeterminate"] as const;
export const RESOURCE_STATUS = ["firing", "healthy", "no_data", "error"] as const;

export type ExecutionStatus = (typeof EXECUTION_STATUS)[number];
export type Verdict = (typeof VERDICT)[number];
export type ResourceStatus = (typeof RESOURCE_STATUS)[number];

const finiteNumber = z
  .number()
  .refine(Number.isFinite, { message: "must be a finite, JSON-safe number" });

const finiteInt = z
  .number()
  .int()
  .nonnegative()
  .refine(Number.isFinite, { message: "must be a finite, JSON-safe integer" });

export const decisionTraceSchema = z.object({
  evidenceId: z.string().min(1),
  resourceKey: z.string().min(1),
  conditionName: z.string(),
  firedAtUtc: z.string().min(1),
  severity: finiteNumber,
  summary: z.string(),
  metrics: z.record(finiteNumber),
});

export const resourceResultSchema = z.object({
  key: z.string().min(1),
  dimensions: z.record(z.string()),
  status: z.enum(RESOURCE_STATUS),
  severity: finiteNumber.nullable(),
  firingCount: finiteInt,
  message: z.string().nullable(),
});

export const provenanceSchema = z.object({
  monitorId: z.string(),
  monitorName: z.string(),
  monitorVersion: z.union([z.string(), finiteNumber]).nullable(),
  contentHash: z.string().min(1),
  tenant: z.string().min(1),
  windowStartUtc: z.string().min(1),
  windowEndUtc: z.string().min(1),
  source: z.literal("geneva-preview"),
  homeStamp: z.string(),
  generatedAtUtc: z.string().min(1),
});

export const summarySchema = z.object({
  totalResources: finiteInt,
  firingResources: finiteInt,
  healthyResources: finiteInt,
  noDataResources: finiteInt,
  erroredResources: finiteInt,
});

export const simulationEnvelopeSchema = z
  .object({
    schemaVersion: z.literal("1"),
    executionStatus: z.enum(EXECUTION_STATUS),
    verdict: z.enum(VERDICT),
    provenance: provenanceSchema,
    summary: summarySchema,
    resources: z.array(resourceResultSchema),
    decisionTraces: z.array(decisionTraceSchema),
    diagnostics: z.array(z.string()),
    groupHierarchy: z.array(z.string()).optional(),
  })
  .superRefine((env, ctx) => {
    for (const issue of envelopeInvariantIssues(env)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue });
    }
  });

export type DecisionTrace = z.infer<typeof decisionTraceSchema>;
export type ResourceResult = z.infer<typeof resourceResultSchema>;
export type Provenance = z.infer<typeof provenanceSchema>;
export type SimulationSummary = z.infer<typeof summarySchema>;
export type SimulationEnvelopeV1 = z.infer<typeof simulationEnvelopeSchema>;

/**
 * The trust invariants, as plain strings so both zod and a direct assert can
 * use them. Empty array = valid.
 */
export function envelopeInvariantIssues(
  env: Omit<SimulationEnvelopeV1, "schemaVersion"> & { schemaVersion?: string },
): string[] {
  const issues: string[] = [];

  if (env.executionStatus === "failed" && env.verdict !== "indeterminate") {
    issues.push("a failed run must have an indeterminate verdict");
  }
  if (env.executionStatus === "complete" && env.verdict === "indeterminate") {
    issues.push("a complete run must resolve to would_fire or would_not_fire");
  }

  const firing = env.resources.filter((r) => r.status === "firing");
  if (env.verdict === "would_fire") {
    if (env.decisionTraces.length === 0) {
      issues.push("would_fire must cite at least one decision trace");
    }
    if (firing.length === 0) {
      issues.push("would_fire must have at least one firing resource");
    }
  }
  if (env.verdict === "would_not_fire" && firing.length > 0) {
    issues.push("would_not_fire cannot have a firing resource");
  }

  if (env.summary.firingResources !== firing.length) {
    issues.push("summary.firingResources must match the firing resource count");
  }
  if (env.summary.totalResources !== env.resources.length) {
    issues.push("summary.totalResources must match the resource count");
  }

  return issues;
}

/** Throws if the envelope violates a trust invariant. */
export function assertEnvelopeInvariants(env: SimulationEnvelopeV1): void {
  const issues = envelopeInvariantIssues(env);
  if (issues.length > 0) {
    throw new Error(`envelope invariant violation: ${issues.join("; ")}`);
  }
}
