import {
  batchPreviewResultSchema,
  combinationListSchema,
  PreviewResultType,
  type BatchPreviewResult,
  type CombinationResult,
  type MonitorConfigurationV2,
} from "./models.js";
import { ok, err, type Result } from "../util/result.js";
import { keyFromPairs, keyFromRecord } from "../util/dimension-key.js";

export interface AcquisitionReport {
  requestedCombinations: number;
  batchErrors: string[];
  failedCombinations: Array<{ combination: Record<string, string>; reason: string }>;
}

export interface CollectedPreview {
  batch: BatchPreviewResult;
  acquisition: AcquisitionReport;
}

export type ProgressEvent =
  | { kind: "combinations"; total: number; batches: number; concurrency: number }
  | { kind: "batch"; done: number; total: number };

export interface PreviewClientOptions {
  /** Base like https://<host>/user-api/v1/tenant/<tenant>/monitor/preview */
  baseUrl: string;
  headers: Record<string, string>;
  /** Re-acquire auth headers when Geneva signals a stale token (302/401). */
  refresh?: () => Promise<Result<Record<string, string>, string>>;
  onProgress?: (event: ProgressEvent) => void;
  fetchFn?: typeof fetch;
  batchSize?: number;
  concurrency?: number;
  requestTimeoutMs?: number;
  maxCombinationToReturn?: number;
  /** Highest series cap to retry /combination with when Geneva's estimate exceeds the default. */
  maxSeriesCeiling?: number;
  /** Max retries for a 429 throttle response (honoring Retry-After). */
  maxThrottleRetries?: number;
  /** Test seam: replaces the real backoff sleep. */
  sleepFn?: (ms: number) => Promise<void>;
}

type PreviewErrorKind =
  | "auth"
  | "throttle"
  | "too_many_series"
  | "timeout"
  | "network"
  | "server"
  | "parse";

interface PreviewError {
  kind: PreviewErrorKind;
  message: string;
  retryAfterMs?: number;
  /** Geneva's "Total estimated requested time series" from a too-many-series reply. */
  estimatedSeries?: number;
}

export interface CollectRequest {
  monitorConfiguration: MonitorConfigurationV2;
  startMs: number;
  endMs: number;
}

function classifyResponse(res: Response, detail: string): PreviewError {
  const status = res.status;
  const snippet = detail.slice(0, 200);
  if (status === 429) {
    const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
    return {
      kind: "throttle",
      message: `throttled (429): ${snippet}`,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    };
  }
  if (status === 401 || status === 403 || status === 302) {
    return { kind: "auth", message: `auth_error ${status}: ${snippet}` };
  }
  if (status >= 500 && /too many series/i.test(detail)) {
    const estimatedSeries = parseEstimatedSeries(detail);
    return {
      kind: "too_many_series",
      message: `too_many_series ${status}: ${snippet}`,
      ...(estimatedSeries !== undefined ? { estimatedSeries } : {}),
    };
  }
  return { kind: "server", message: `query_error ${status}: ${snippet}` };
}

function parseEstimatedSeries(detail: string): number | undefined {
  const match = /Total estimated requested time series:\s*(\d+)/i.exec(detail);
  return match ? Number(match[1]) : undefined;
}

/** Retry-After may be seconds or an HTTP date; cap at 60s. */
function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const secs = Number(header);
  if (Number.isFinite(secs)) return Math.min(Math.max(secs, 0) * 1000, 60_000);
  const when = Date.parse(header);
  if (!Number.isNaN(when)) return Math.min(Math.max(when - Date.now(), 0), 60_000);
  return undefined;
}

function backoffMs(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 8000);
}

function realSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < items.length; i = next++) {
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export class PreviewClient {
  private readonly baseUrl: string;
  private currentHeaders: Record<string, string>;
  private readonly refresh: (() => Promise<Result<Record<string, string>, string>>) | undefined;
  private readonly onProgress: ((event: ProgressEvent) => void) | undefined;
  private refreshInFlight: Promise<Result<Record<string, string>, string>> | null = null;
  private readonly fetchFn: typeof fetch;
  private readonly batchSize: number;
  private readonly concurrency: number;
  private readonly requestTimeoutMs: number;
  private readonly maxCombinationToReturn: number;
  private readonly maxSeriesCeiling: number;
  private readonly maxThrottleRetries: number;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(opts: PreviewClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.currentHeaders = { Accept: "application/json", ...opts.headers };
    this.refresh = opts.refresh;
    this.onProgress = opts.onProgress;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.batchSize = opts.batchSize ?? 100;
    this.concurrency = Math.max(1, opts.concurrency ?? 3);
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 120_000;
    this.maxCombinationToReturn = opts.maxCombinationToReturn ?? 5000;
    this.maxSeriesCeiling = opts.maxSeriesCeiling ?? 50_000;
    this.maxThrottleRetries = opts.maxThrottleRetries ?? 3;
    this.sleepFn = opts.sleepFn ?? realSleep;
  }

  /**
   * Geneva enforces maxCombinationToReturn as the per-partition series cap. When
   * the monitor's estimate exceeds it, retry once at the estimate (up to the ceiling).
   */
  async getCombinations(
    req: CollectRequest,
  ): Promise<Result<Array<Record<string, string>>, PreviewError>> {
    const first = await this.requestCombinations(req, this.maxCombinationToReturn);
    if (first.ok || first.error.kind !== "too_many_series") return first;
    const estimate = first.error.estimatedSeries;
    if (estimate === undefined || estimate <= this.maxCombinationToReturn) return first;
    if (estimate > this.maxSeriesCeiling) return err(this.overCeiling(first.error, estimate));
    return this.requestCombinations(req, estimate);
  }

  private overCeiling(error: PreviewError, estimate: number): PreviewError {
    const message = `monitor needs ${estimate} series, above FRIDAY's ceiling of ${this.maxSeriesCeiling}; ${error.message}`;
    return { ...error, message };
  }

  private async requestCombinations(
    req: CollectRequest,
    cap: number,
  ): Promise<Result<Array<Record<string, string>>, PreviewError>> {
    const body = JSON.stringify({
      monitorConfiguration: req.monitorConfiguration,
      startTime: req.startMs,
      endTime: req.endMs,
      maxCombinationToReturn: cap,
    });
    const res = await this.post("/combination", body);
    if (!res.ok) return err(res.error);
    const parsed = combinationListSchema.safeParse(res.value);
    if (!parsed.success) {
      return err({ kind: "parse", message: `combination response parse error: ${parsed.error.message}` });
    }
    return ok(parsed.data.combinations);
  }

  async evaluateBatch(
    req: CollectRequest,
    combinations: Array<Record<string, string>>,
  ): Promise<Result<CombinationResult[], PreviewError>> {
    const body = JSON.stringify({
      monitorConfiguration: req.monitorConfiguration,
      combinations,
      previewResultTypes: [PreviewResultType.EvaluatedValue, PreviewResultType.SourceMetrics],
      startTime: req.startMs,
      endTime: req.endMs,
    });
    const res = await this.post("/", body);
    if (!res.ok) return err(res.error);
    const parsed = batchPreviewResultSchema.safeParse(res.value);
    if (!parsed.success) {
      return err({ kind: "parse", message: `preview response parse error: ${parsed.error.message}` });
    }
    return ok(parsed.data.combinationResult);
  }

  /** Two-step collect: combinations, then batched evaluate (concurrent). Fail-closed. */
  async collect(req: CollectRequest): Promise<Result<CollectedPreview, string>> {
    const combos = await this.getCombinations(req);
    if (!combos.ok) return err(combos.error.message);
    if (combos.value.length === 0) {
      return ok({
        batch: { combinationResult: [] },
        acquisition: { requestedCombinations: 0, batchErrors: [], failedCombinations: [] },
      });
    }

    const batches = chunk(combos.value, this.batchSize);
    this.onProgress?.({
      kind: "combinations",
      total: combos.value.length,
      batches: batches.length,
      concurrency: this.concurrency,
    });

    let done = 0;
    const perBatch = await mapWithConcurrency(batches, this.concurrency, async (batch) => {
      const out: CombinationResult[] = [];
      const errors = new Set<string>();
      const failed: Array<{ combination: Record<string, string>; reason: string }> = [];
      await this.evaluateWithSplit(req, batch, out, errors, failed);
      done += batch.length;
      this.onProgress?.({ kind: "batch", done, total: combos.value.length });
      return { out, errors, failed };
    });

    const merged = perBatch.flatMap((b) => b.out);
    const errorSet = new Set<string>();
    for (const b of perBatch) for (const e of b.errors) errorSet.add(e);

    const evaluated = new Set(merged.map((cr) => keyFromPairs(cr.dimensionCombination)));
    const reasonByKey = new Map<string, string>();
    for (const b of perBatch) for (const f of b.failed) reasonByKey.set(keyFromRecord(f.combination), f.reason);

    const failedCombinations = combos.value
      .filter((c) => !evaluated.has(keyFromRecord(c)))
      .map((c) => ({
        combination: c,
        reason: reasonByKey.get(keyFromRecord(c)) ?? "not returned by Geneva in the preview response",
      }));

    return ok({
      batch: { combinationResult: merged },
      acquisition: {
        requestedCombinations: combos.value.length,
        batchErrors: [...errorSet],
        failedCombinations,
      },
    });
  }

  /**
   * Evaluate a group. ONLY the genuine per-partition "too many series" cap is
   * isolated by halving — any other failure (throttle, timeout, auth, server)
   * is recorded once without subdividing, so a throttle is never amplified into
   * more calls. Every combination in a terminally-failed group is recorded with
   * the batch failure reason.
   */
  private async evaluateWithSplit(
    req: CollectRequest,
    group: Array<Record<string, string>>,
    out: CombinationResult[],
    errors: Set<string>,
    failed: Array<{ combination: Record<string, string>; reason: string }>,
  ): Promise<void> {
    const result = await this.evaluateBatch(req, group);
    if (result.ok) {
      out.push(...result.value);
      return;
    }
    if (result.error.kind === "too_many_series" && group.length > 1) {
      const mid = Math.ceil(group.length / 2);
      await this.evaluateWithSplit(req, group.slice(0, mid), out, errors, failed);
      await this.evaluateWithSplit(req, group.slice(mid), out, errors, failed);
      return;
    }
    errors.add(result.error.message);
    for (const combination of group) failed.push({ combination, reason: result.error.message });
  }

  /** POST with token-refresh on stale auth and bounded backoff on 429 throttle. */
  private async post(path: string, body: string): Promise<Result<unknown, PreviewError>> {
    for (let attempt = 0; ; attempt++) {
      let sent = await this.send(path, body);
      if (sent.ok && isAuthStale(sent.value.status) && this.refresh) {
        const refreshed = await this.refreshAuth();
        if (refreshed.ok) sent = await this.send(path, body);
      }
      if (!sent.ok) return err(sent.error);

      const res = sent.value;
      if (res.ok) {
        try {
          return ok(await res.json());
        } catch (e) {
          return err({ kind: "parse", message: `response_parse_error: ${(e as Error).message}` });
        }
      }

      const detail = await safeText(res);
      const problem = classifyResponse(res, detail);
      if (problem.kind === "throttle" && attempt < this.maxThrottleRetries) {
        await this.sleepFn(problem.retryAfterMs ?? backoffMs(attempt));
        continue;
      }
      return err(problem);
    }
  }

  private async send(path: string, body: string): Promise<Result<Response, PreviewError>> {
    try {
      const res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: "POST",
        headers: this.currentHeaders,
        body,
        signal: AbortSignal.timeout(this.requestTimeoutMs),
      });
      return ok(res);
    } catch (e) {
      const error = e as Error;
      if (error.name === "TimeoutError" || error.name === "AbortError") {
        return err({
          kind: "timeout",
          message: `timeout after ${Math.round(this.requestTimeoutMs / 1000)}s — Geneva is slow or throttling; retry shortly`,
        });
      }
      return err({ kind: "network", message: `network_error: ${error.message}` });
    }
  }

  /** Single-flight token refresh shared across concurrent callers. */
  private refreshAuth(): Promise<Result<Record<string, string>, string>> {
    if (!this.refresh) return Promise.resolve(err("no refresh available"));
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.refresh().then((r) => {
        this.refreshInFlight = null;
        if (r.ok) this.currentHeaders = { Accept: "application/json", ...r.value };
        return r;
      });
    }
    return this.refreshInFlight;
  }
}

function isAuthStale(status: number): boolean {
  return status === 302 || status === 401;
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}
