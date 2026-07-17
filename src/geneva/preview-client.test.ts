import { describe, it, expect } from "vitest";
import { PreviewClient, type CollectRequest, type ProgressEvent } from "./preview-client.js";
import { ok } from "../util/result.js";

type Combos = Array<Record<string, string>>;

interface Handler {
  match: (url: string) => boolean;
  handle: (combinations: Combos) => { status: number; json: unknown };
}

function bodyAwareFetch(handlers: Handler[]): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    const handler = handlers.find((h) => h.match(String(url)));
    if (!handler) throw new Error(`no route for ${url}`);
    const body = init?.body ? (JSON.parse(String(init.body)) as { combinations?: Combos }) : {};
    const { status, json } = handler.handle(body.combinations ?? []);
    return {
      ok: status >= 200 && status < 300,
      status,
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

  it("halves a failing batch and recovers resources that evaluate one at a time", async () => {
    const c = client([
      comboRoute,
      {
        match: (u) => u.endsWith("/preview/"),
        handle: (cs) => (cs.length > 1 ? { status: 500, json: { message: "too big" } } : { status: 200, json: echo(cs) }),
      },
    ]);
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.batch.combinationResult).toHaveLength(3);
    expect(r.value.acquisition.failedCombinations).toHaveLength(0);
  });

  it("marks combinations that fail even at size one as failed", async () => {
    const c = client([
      comboRoute,
      { match: (u) => u.endsWith("/preview/"), handle: () => ({ status: 500, json: { message: "boom" } }) },
    ]);
    const r = await c.collect(req);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.batch.combinationResult).toHaveLength(0);
    expect(r.value.acquisition.failedCombinations).toHaveLength(3);
    expect(r.value.acquisition.batchErrors.length).toBeGreaterThan(0);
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
