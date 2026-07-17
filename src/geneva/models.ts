import { z } from "zod";

/**
 * Wire models for the Geneva monitor-preview API. Response schemas validate
 * external input at the boundary; request types are what we send.
 *
 * Verified live against SkyLinkPROD (2026-07-17). Only the fields FRIDAY reads
 * are required; unknown fields pass through so Geneva can evolve its payload.
 */

/** PreviewResultType flags (Geneva). We ask for EvaluatedValue + SourceMetrics. */
export const PreviewResultType = {
  SourceMetrics: 1,
  EventEvaluatedValue: 2,
  EvaluatedValue: 4,
  PredictedRange: 8,
} as const;

/** A monitor's V2 JSON is forwarded verbatim; we don't re-model Geneva's config. */
export type MonitorConfigurationV2 = Record<string, unknown>;

export interface CombinationQuery {
  monitorConfiguration: MonitorConfigurationV2;
  startTime: number;
  endTime: number;
  maxCombinationToReturn: number;
}

export interface BatchPreviewQuery {
  monitorConfiguration: MonitorConfigurationV2;
  combinations: Array<Record<string, string>>;
  previewResultTypes: number[];
  startTime: number;
  endTime: number;
}

export const combinationListSchema = z
  .object({
    combinations: z.array(z.record(z.string())).default([]),
  })
  .passthrough();
export type CombinationList = z.infer<typeof combinationListSchema>;

const eventEvaluatedResultSchema = z
  .object({
    eventName: z.string(),
    value: z.number().nullable(),
    eventId: z.string().nullable().optional(),
  })
  .passthrough();

const alertConditionResultSchema = z
  .object({
    name: z.string(),
    violated: z.boolean(),
    alertConditionSummary: z.string().default(""),
  })
  .passthrough();

const evaluatedResultSchema = z
  .object({
    healthStatus: z.number().optional(),
    severity: z.number().optional(),
    alertSeverity: z.number().optional(),
    evaluatedValue: z.number().nullable().optional(),
  })
  .passthrough();

const singlePointSchema = z
  .object({
    timestamp: z.string(),
    eventEvaluatedResult: z.array(eventEvaluatedResultSchema).default([]),
    alertConditionResult: z.array(alertConditionResultSchema).default([]),
    evaluatedResult: evaluatedResultSchema.nullable().optional(),
  })
  .passthrough();

const dimensionKvSchema = z
  .object({ k: z.string(), v: z.string() })
  .passthrough();

export const combinationResultSchema = z
  .object({
    dimensionCombination: z.array(dimensionKvSchema).default([]),
    evaluatedValue: z.array(singlePointSchema).default([]),
    message: z.unknown().optional(),
  })
  .passthrough();
export type CombinationResult = z.infer<typeof combinationResultSchema>;

export const batchPreviewResultSchema = z
  .object({
    combinationResult: z.array(combinationResultSchema).default([]),
  })
  .passthrough();
export type BatchPreviewResult = z.infer<typeof batchPreviewResultSchema>;

export type SinglePoint = z.infer<typeof singlePointSchema>;
export type AlertConditionResult = z.infer<typeof alertConditionResultSchema>;
