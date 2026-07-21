import { describe, it, expect } from "vitest";
import { routeApi, isSameOrigin, contentTypeFor } from "./server.js";
import { ok } from "../util/result.js";
import type { ApiDeps } from "./api.js";

const deps: ApiDeps = {
  env: { GENEVA_REPO_PATH: "/repo" },
  listBranches: async () => ok({ current: "main", branches: ["main"], featureBranches: [] }),
  listMonitorsFromDisk: async () => ok([{ id: "guid-a", name: "Alpha" }]),
};

describe("isSameOrigin", () => {
  it("allows requests with no origin (same-origin fetch)", () => {
    expect(isSameOrigin("127.0.0.1:7071", undefined)).toBe(true);
  });
  it("allows a matching origin host", () => {
    expect(isSameOrigin("127.0.0.1:7071", "http://127.0.0.1:7071")).toBe(true);
  });
  it("rejects a cross-origin host", () => {
    expect(isSameOrigin("127.0.0.1:7071", "http://evil.example.com")).toBe(false);
  });
});

describe("contentTypeFor", () => {
  it("maps common extensions", () => {
    expect(contentTypeFor("index.html")).toContain("text/html");
    expect(contentTypeFor("app.js")).toContain("javascript");
    expect(contentTypeFor("app.css")).toContain("text/css");
  });
  it("falls back to octet-stream", () => {
    expect(contentTypeFor("thing.bin")).toBe("application/octet-stream");
  });
});

describe("routeApi", () => {
  it("routes GET /api/branches", async () => {
    const r = await routeApi("GET", "/api/branches", new URLSearchParams(), {}, deps);
    expect(r.status).toBe(200);
    expect((r.body as { current: string }).current).toBe("main");
  });

  it("routes GET /api/monitors with a ref", async () => {
    const r = await routeApi("GET", "/api/monitors", new URLSearchParams("ref=main"), {}, deps);
    expect(r.status).toBe(200);
    expect((r.body as { monitors: unknown[] }).monitors).toHaveLength(1);
  });

  it("routes POST /api/resync", async () => {
    const d: ApiDeps = {
      ...deps,
      resyncRepo: async () =>
        ok({ fetched: true, pulled: true, branchCount: 2, message: "Resynced 2 branches; monitor list up to date." }),
    };
    const r = await routeApi("POST", "/api/resync", new URLSearchParams(), {}, d);
    expect(r.status).toBe(200);
    expect((r.body as { branchCount: number }).branchCount).toBe(2);
  });

  it("maps a handler error to 400", async () => {
    const bad: ApiDeps = { listBranches: async () => ({ ok: false, error: "no repo" }) };
    const r = await routeApi("GET", "/api/branches", new URLSearchParams(), {}, bad);
    expect(r.status).toBe(400);
    expect((r.body as { error: string }).error).toBe("no repo");
  });

  it("returns 404 for an unknown route", async () => {
    const r = await routeApi("GET", "/api/nope", new URLSearchParams(), {}, deps);
    expect(r.status).toBe(404);
  });

  it("returns 404 for a wrong method", async () => {
    const r = await routeApi("POST", "/api/branches", new URLSearchParams(), {}, deps);
    expect(r.status).toBe(404);
  });
});
