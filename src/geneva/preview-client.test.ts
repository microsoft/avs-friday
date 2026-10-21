import { describe, it, expect } from "vitest";
import { PreviewClient, type CollectRequest, type ProgressEvent } from "./preview-client.js";
import { ok } from "../util/result.js";

type Combos = Array<Record<string, string>>;

interface Handler {
  match: (url: string) => boolean;
  handle: (combinations: Combos, body: Record<string, unknown>) => { status: number; json: unknown };
}

function bodyAwareFetch(handlers: Handler[]): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    const handler = handlers.find((h) => h.match(String(url)));
    if (!handler) throw new Error(`no route for ${url}`);
    const body = init?.body ? (JSON.parse(String(init.body)) as { combinations?: Combos }) : {};
    const { status, json } = handler.handle(body.combinations ?? [], body);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(),
      json: async () => json,
      text: async () => JSON.stringify(json),
    } as unknown as Response;
  }) as typeof fetch;
}

const req: CollectRequest = { monitorConfiguration: { name: "m" }, startMs: 1000, endMs: 2000 };
const combos = { combinations: [{ SddcID: "a" }, { SddcID: "b" }, { SddcID: "c" }] };

/** Echo the requested combinations back as evaluated results, like Geneva does. */
function echo(combinations: Combos) {
  return {
    combinationResult: combinations.map((c) => ({
      dimensionCombination: Object.entries(c).map(([k, v]) => ({ k, v })),
      message: [] as unknown[],
      evaluatedValue: [],
    })),
  };
}

function client(handlers: Handler[], batchSize = 100) {
  return new PreviewClient({
    baseUrl: "https://host/user-api/v1/tenant/T/monitor/preview",
    headers: {},
    fetchFn: bodyAwareFetch(handlers),
    batchSize,
  });
}

const comboRoute: Handler = {
  match: (u) => u.endsWith("/combination"),
  handle: () => ({ status: 200, json: combos }),
};

function seriesCapError(estimated: number, cap: number) {
  return {
    status: 500,
    json: {
      message: `Too many series requested. Total estimated requested time series:${estimated}, Total requested for this partition:${estimated}, Maximum allowed series count for this partition: ${cap}`,
    },
  };
}

function cappedComboRoute(estimated: number, caps: number[]): Handler {
  return {
    match: (u) => u.endsWith("/combination"),
    handle: (_cs, body) => {
      const cap = Number(body.maxCombinationToReturn);
      caps.push(cap);
      return estimated > cap ? seriesCapError(estimated, cap) : { status: 200, json: combos };
    },
  };
}

const echoRoute: Handler = { match: (u) => u.endsWith("/preview/"), handle: (cs) => ({ status: 200, json: echo(cs) }) };

describe("PreviewClient combination series cap", () => {
  it("retries once with Geneva's estimated series count when it exceeds the default cap", async () => {
    const caps: number[] = [];
    const r = await client([cappedComboRoute(5347, caps), echoRoute]).collect(req);
    expect(caps).toEqual([5000, 5347]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.batch.combinationResult).toHaveLength(3);
  });

  it("does not retry when the estimate exceeds the ceiling and says so", async () => {
    const caps: number[] = [];
    const r = await client([cappedComboRoute(60_000, caps), echoRoute]).collect(req);
    expect(caps).toEqual([5000]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("60000");
    expect(r.error).toContain("50000");
  });
});

describe("PreviewClient.collect", () => {
  it("merges batched evaluate results and reports zero failures", async () => {
    const c = client(
      [comboRoute, { match: (u) => u.endsWith("/preview/"), handle: (cs) => ({ status: 200, json: echo(cs) }) }],
      1,
    );
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.acquisition.requestedCombinations).toBe(3);
    expect(r.value.batch.combinationResult).toHaveLength(3);
    expect(r.value.acquisition.failedCombinations).toHaveLength(0);
  });

  it("halves a failing batch only for the too-many-series cap and recovers", async () => {
    const c = client([
      comboRoute,
      {
        match: (u) => u.endsWith("/preview/"),
        handle: (cs) =>
          cs.length > 1
            ? { status: 500, json: { message: "Too many series requested. Maximum allowed 200" } }
            : { status: 200, json: echo(cs) },
      },
    ]);
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.batch.combinationResult).toHaveLength(3);
    expect(r.value.acquisition.failedCombinations).toHaveLength(0);
  });

  it("does NOT split on a generic server error (no amplification)", async () => {
    let previewCalls = 0;
    const c = client([
      comboRoute,
      {
        match: (u) => u.endsWith("/preview/"),
        handle: () => {
          previewCalls++;
          return { status: 500, json: { message: "boom" } };
        },
      },
    ]);
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // One batch of 3 fails once — it must not subdivide into more calls.
    expect(previewCalls).toBe(1);
    expect(r.value.acquisition.failedCombinations).toHaveLength(3);
    // Each failed resource carries the real batch reason, not a generic string.
    expect(r.value.acquisition.failedCombinations[0]!.reason).toContain("query_error 500");
  });

  it("does NOT split on a 429 throttle and backs off instead", async () => {
    let previewCalls = 0;
    const slept: number[] = [];
    const c = new PreviewClient({
      baseUrl: "https://host/user-api/v1/tenant/T/monitor/preview",
      headers: {},
      fetchFn: bodyAwareFetch([
        comboRoute,
        {
          match: (u) => u.endsWith("/preview/"),
          handle: (cs) => {
            previewCalls++;
            return previewCalls <= 2 ? { status: 429, json: { message: "throttled" } } : { status: 200, json: echo(cs) };
          },
        },
      ]),
      sleepFn: async (ms) => {
        slept.push(ms);
      },
    });
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 2 throttles (retried, not split) then success = 3 calls for the one group.
    expect(previewCalls).toBe(3);
    expect(slept.length).toBe(2);
    expect(r.value.acquisition.failedCombinations).toHaveLength(0);
  });

  it("gives up after maxThrottleRetries and records the throttle once", async () => {
    let previewCalls = 0;
    const c = new PreviewClient({
      baseUrl: "https://host/user-api/v1/tenant/T/monitor/preview",
      headers: {},
      batchSize: 3,
      fetchFn: bodyAwareFetch([
        comboRoute,
        {
          match: (u) => u.endsWith("/preview/"),
          handle: () => {
            previewCalls++;
            return { status: 429, json: { message: "throttled" } };
          },
        },
      ]),
      maxThrottleRetries: 2,
      sleepFn: async () => {},
    });
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // initial + 2 retries = 3 attempts, no subdivision.
    expect(previewCalls).toBe(3);
    expect(r.value.acquisition.failedCombinations).toHaveLength(3);
    expect(r.value.acquisition.batchErrors.some((e) => e.includes("429"))).toBe(true);
  });

  it("is fatal when the combination call is forbidden", async () => {
    const c = client([{ match: (u) => u.endsWith("/combination"), handle: () => ({ status: 403, json: {} }) }]);
    const r = await c.collect(req);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("auth_error");
  });

  it("returns zero requested when there are no combinations", async () => {
    const c = client([
      { match: (u) => u.endsWith("/combination"), handle: () => ({ status: 200, json: { combinations: [] } }) },
    ]);
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.acquisition.requestedCombinations).toBe(0);
  });

  it("emits a combinations event then per-batch progress events", async () => {
    const events: ProgressEvent[] = [];
    const c = new PreviewClient({
      baseUrl: "https://host/user-api/v1/tenant/T/monitor/preview",
      headers: {},
      fetchFn: bodyAwareFetch([
        comboRoute,
        { match: (u) => u.endsWith("/preview/"), handle: (cs) => ({ status: 200, json: echo(cs) }) },
      ]),
      batchSize: 1,
      concurrency: 1,
      onProgress: (e) => events.push(e),
    });
    await c.collect(req);
    expect(events[0]).toEqual({ kind: "combinations", total: 3, batches: 3, concurrency: 1 });
    const batchEvents = events.filter((e) => e.kind === "batch");
    expect(batchEvents.at(-1)).toEqual({ kind: "batch", done: 3, total: 3 });
  });

  it("refreshes auth and retries once when Geneva returns 302", async () => {
    let previewCalls = 0;
    let refreshed = 0;
    const c = new PreviewClient({
      baseUrl: "https://host/user-api/v1/tenant/T/monitor/preview",
      headers: { Authorization: "Bearer old" },
      fetchFn: bodyAwareFetch([
        comboRoute,
        {
          match: (u) => u.endsWith("/preview/"),
          handle: (cs) =>
            previewCalls++ === 0
              ? { status: 302, json: { message: "AAD Token expired" } }
              : { status: 200, json: echo(cs) },
        },
      ]),
      refresh: async () => {
        refreshed++;
        return ok({ Authorization: "Bearer new" });
      },
    });
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(refreshed).toBe(1);
    expect(r.value.batch.combinationResult).toHaveLength(3);
    expect(r.value.acquisition.failedCombinations).toHaveLength(0);
  });
});
