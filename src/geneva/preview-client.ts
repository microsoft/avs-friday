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
  failedCombinations: Array<Record<string, string>>;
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
}

export interface CollectRequest {
  monitorConfiguration: MonitorConfigurationV2;
  startMs: number;
  endMs: number;
}

function classify(status: number): string {
  if (status === 401 || status === 403 || status === 302) return "auth_error";
  return "query_error";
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

  constructor(opts: PreviewClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.currentHeaders = { Accept: "application/json", ...opts.headers };
    this.refresh = opts.refresh;
    this.onProgress = opts.onProgress;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.batchSize = opts.batchSize ?? 100;
    this.concurrency = Math.max(1, opts.concurrency ?? 6);
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 120_000;
    this.maxCombinationToReturn = opts.maxCombinationToReturn ?? 5000;
  }

  async getCombinations(
    req: CollectRequest,
  ): Promise<Result<Array<Record<string, string>>, string>> {
    const body = JSON.stringify({
      monitorConfiguration: req.monitorConfiguration,
      startTime: req.startMs,
      endTime: req.endMs,
      maxCombinationToReturn: this.maxCombinationToReturn,
    });
    const res = await this.post("/combination", body);
    if (!res.ok) return err(res.error);
    const parsed = combinationListSchema.safeParse(res.value);
    if (!parsed.success) return err(`combination response parse error: ${parsed.error.message}`);
    return ok(parsed.data.combinations);
  }

  async evaluateBatch(
    req: CollectRequest,
    combinations: Array<Record<string, string>>,
  ): Promise<Result<CombinationResult[], string>> {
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
    if (!parsed.success) return err(`preview response parse error: ${parsed.error.message}`);
    return ok(parsed.data.combinationResult);
  }

  /** Two-step collect: combinations, then batched evaluate (concurrent). Fail-closed. */
  async collect(req: CollectRequest): Promise<Result<CollectedPreview, string>> {
    const combos = await this.getCombinations(req);
    if (!combos.ok) return err(combos.error);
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
      await this.evaluateWithSplit(req, batch, out, errors);
      done += batch.length;
      this.onProgress?.({ kind: "batch", done, total: combos.value.length });
      return { out, errors };
    });

    const merged = perBatch.flatMap((b) => b.out);
    const errorSet = new Set<string>();
    for (const b of perBatch) for (const e of b.errors) errorSet.add(e);

    const evaluated = new Set(merged.map((cr) => keyFromPairs(cr.dimensionCombination)));
    const failedCombinations = combos.value.filter((c) => !evaluated.has(keyFromRecord(c)));

    return ok({
      batch: { combinationResult: merged },
      acquisition: {
        requestedCombinations: combos.value.length,
        batchErrors: [...errorSet],
        failedCombinations,
      },
    });
  }

  /** Evaluate a group; on a server error, halve and retry to isolate bad combos. */
  private async evaluateWithSplit(
    req: CollectRequest,
    group: Array<Record<string, string>>,
    out: CombinationResult[],
    errors: Set<string>,
  ): Promise<void> {
    const result = await this.evaluateBatch(req, group);
    if (result.ok) {
      out.push(...result.value);
      return;
    }
    if (group.length <= 1) {
      errors.add(result.error);
      return;
    }
    const mid = Math.ceil(group.length / 2);
    await this.evaluateWithSplit(req, group.slice(0, mid), out, errors);
    await this.evaluateWithSplit(req, group.slice(mid), out, errors);
  }

  private async post(path: string, body: string): Promise<Result<unknown, string>> {
    let sent = await this.send(path, body);
    if (sent.ok && isAuthStale(sent.value.status) && this.refresh) {
      const refreshed = await this.refreshAuth();
      if (refreshed.ok) sent = await this.send(path, body);
    }
    if (!sent.ok) return err(sent.error);

    const res = sent.value;
    if (!res.ok) {
      const detail = await safeText(res);
      return err(`${classify(res.status)} ${res.status}: ${detail.slice(0, 200)}`);
    }
    try {
      return ok(await res.json());
    } catch (e) {
      return err(`response_parse_error: ${(e as Error).message}`);
    }
  }

  private async send(path: string, body: string): Promise<Result<Response, string>> {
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
        return err(
          `timeout after ${Math.round(this.requestTimeoutMs / 1000)}s — Geneva is slow or throttling; retry shortly`,
        );
      }
      return err(`network_error: ${error.message}`);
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
