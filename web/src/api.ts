import type { BranchList, Comparison, Health, MonitorRef, ResyncResult, SimulationEnvelope } from "./types.js";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `request failed: ${res.status}`);
  return data as T;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `request failed: ${res.status}`);
  return data as T;
}

export interface WindowInput {
  timeRange?: string;
  start?: string;
  end?: string;
}

export const api = {
  health: () => getJson<Health>("/api/health"),
  branches: () => getJson<BranchList>("/api/branches"),
  resync: () => postJson<ResyncResult>("/api/resync", {}),
  monitors: (ref: string) => getJson<{ monitors: MonitorRef[] }>(`/api/monitors?ref=${encodeURIComponent(ref)}`),
  simulate: (body: { monitor: string; ref?: string } & WindowInput) =>
    postJson<SimulationEnvelope>("/api/simulate", body),
  compare: (body: { monitor: string; baseRef: string; changeRef: string } & WindowInput) =>
    postJson<Comparison>("/api/compare", body),
};
