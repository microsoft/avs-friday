import { loadMonitor as defaultLoadMonitor, type LoadedMonitor } from "../monitor/loader.js";
import {
  listBranches as defaultListBranches,
  readMonitorAtRef as defaultReadMonitorAtRef,
  listMonitorsFromDisk as defaultListMonitorsFromDisk,
  resyncRepo as defaultResyncRepo,
  type BranchList,
  type MonitorRef,
  type ResyncResult,
} from "./git.js";
import { resolveAuth as defaultResolveAuth, resolveHomeStamp as defaultResolveHomeStamp } from "../geneva/auth.js";
import { runSimulation, type SimulationDeps } from "../report/simulate.js";
import { compareEnvelopes, type ComparisonV1 } from "../report/compare.js";
import { parseTimeRange } from "../util/time.js";
import { monitorListPath } from "../config.js";
import type { SimulationEnvelopeV1 } from "../report/envelope.js";
import { ok, err, isErr, type Result } from "../util/result.js";

/**
 * Pure request handlers for the local simulate UI. Each returns a Result so the
 * server layer maps success/failure to HTTP without any handler throwing.
 * Secrets never appear in a response — only envelopes and comparisons.
 */

export interface HealthReport {
  authMode: "bearer" | "cookie" | null;
  genevaReachable: boolean;
  repoPath: string | null;
  detail: string;
}

export interface ApiDeps {
  loadMonitor?: typeof defaultLoadMonitor;
  listBranches?: typeof defaultListBranches;
  readMonitorAtRef?: typeof defaultReadMonitorAtRef;
  listMonitorsFromDisk?: typeof defaultListMonitorsFromDisk;
  resyncRepo?: typeof defaultResyncRepo;
  resolveAuth?: typeof defaultResolveAuth;
  resolveHomeStamp?: typeof defaultResolveHomeStamp;
  simulationDeps?: SimulationDeps;
  env?: NodeJS.ProcessEnv;
}

export interface WindowInput {
  timeRange?: string;
  start?: string;
  end?: string;
}

export interface SimulateBody extends WindowInput {
  monitor: string;
  ref?: string;
  tenant?: string;
}

export interface CompareBody extends WindowInput {
  monitor: string;
  baseRef: string;
  changeRef: string;
  tenant?: string;
}

const DEFAULT_RANGE = "6h";

export async function handleHealth(deps: ApiDeps = {}): Promise<HealthReport> {
  const env = deps.env ?? process.env;
  const resolveAuth = deps.resolveAuth ?? defaultResolveAuth;
  const resolveHomeStamp = deps.resolveHomeStamp ?? defaultResolveHomeStamp;
  const repoPath = monitorListPath(env) ?? null;

  const auth = await resolveAuth();
  if (isErr(auth)) {
    return { authMode: null, genevaReachable: false, repoPath, detail: auth.error };
  }
  const stamp = await resolveHomeStamp("SkyLinkPROD", auth.value);
  return {
    authMode: auth.value.mode,
    genevaReachable: !isErr(stamp),
    repoPath,
    detail: isErr(stamp) ? stamp.error : `home stamp ${stamp.value}`,
  };
}

export async function handleBranches(deps: ApiDeps = {}): Promise<Result<BranchList, string>> {
  const listBranches = deps.listBranches ?? defaultListBranches;
  return listBranches();
}

export async function handleResync(deps: ApiDeps = {}): Promise<Result<ResyncResult, string>> {
  const resync = deps.resyncRepo ?? defaultResyncRepo;
  return resync();
}

export async function handleMonitors(
  _ref: string | undefined,
  deps: ApiDeps = {},
): Promise<Result<{ monitors: MonitorRef[] }, string>> {
  const env = deps.env ?? process.env;
  const repoPath = monitorListPath(env);
  if (!repoPath) return err("GENEVA_REPO_PATH is not set; cannot list monitors");
  const listFromDisk = deps.listMonitorsFromDisk ?? defaultListMonitorsFromDisk;
  const resolved = await listFromDisk(repoPath);
  if (isErr(resolved)) return resolved;
  return ok({ monitors: resolved.value });
}

export async function handleSimulate(
  body: SimulateBody,
  deps: ApiDeps = {},
): Promise<Result<SimulationEnvelopeV1, string>> {
  if (!body.monitor) return err("monitor is required");
  const window = resolveWindow(body, Date.now());
  if (isErr(window)) return window;

  const loaded = await resolveMonitor(body.monitor, body.ref, deps);
  if (isErr(loaded)) return loaded;

  const tenant = body.tenant ?? loaded.value.tenant;
  if (!tenant) return err("no tenant on the monitor; pass tenant");

  const envelope = await runSimulation(
    {
      monitor: {
        id: loaded.value.id,
        name: loaded.value.name,
        version: loaded.value.version,
        raw: loaded.value.raw,
      },
      tenant,
      startMs: window.value.startMs,
      endMs: window.value.endMs,
    },
    deps.simulationDeps ?? {},
  );
  return ok(envelope);
}

export async function handleCompare(
  body: CompareBody,
  deps: ApiDeps = {},
): Promise<Result<ComparisonV1, string>> {
  if (!body.monitor) return err("monitor is required");
  if (!body.baseRef || !body.changeRef) return err("baseRef and changeRef are required");
  const window = resolveWindow(body, Date.now());
  if (isErr(window)) return window;

  const base = await handleSimulate({ ...body, ref: body.baseRef }, deps);
  if (isErr(base)) return base;
  const change = await handleSimulate({ ...body, ref: body.changeRef }, deps);
  if (isErr(change)) return change;

  return ok(
    compareEnvelopes(
      { ref: body.baseRef, envelope: base.value },
      { ref: body.changeRef, envelope: change.value },
    ),
  );
}

async function resolveMonitor(
  monitor: string,
  ref: string | undefined,
  deps: ApiDeps,
): Promise<Result<LoadedMonitor, string>> {
  if (!ref) {
    const loadMonitor = deps.loadMonitor ?? defaultLoadMonitor;
    return loadMonitor(monitor);
  }
  const readMonitorAtRef = deps.readMonitorAtRef ?? defaultReadMonitorAtRef;
  const guid = await resolveGuid(monitor, deps);
  if (isErr(guid)) return guid;
  const raw = await readMonitorAtRef(ref, guid.value);
  if (isErr(raw)) return raw;
  return ok(toLoaded(raw.value, null));
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveGuid(monitor: string, deps: ApiDeps): Promise<Result<string, string>> {
  if (GUID.test(monitor)) return ok(monitor);
  const env = deps.env ?? process.env;
  const repoPath = monitorListPath(env);
  if (!repoPath) return err(`"${monitor}" is not a guid and GENEVA_REPO_PATH is unset`);
  const listFromDisk = deps.listMonitorsFromDisk ?? defaultListMonitorsFromDisk;
  const list = await listFromDisk(repoPath);
  if (isErr(list)) return list;
  const matches = list.value.filter((m) => m.name.toLowerCase() === monitor.toLowerCase());
  if (matches.length === 0) return err(`no monitor named "${monitor}"`);
  if (matches.length > 1) return err(`"${monitor}" is ambiguous; pass the guid`);
  return ok(matches[0]!.id);
}

function toLoaded(raw: Record<string, unknown>, path: string | null): LoadedMonitor {
  const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
  const id = str(raw.id) ?? "";
  return {
    raw,
    id,
    name: str(raw.name) ?? id,
    version: typeof raw.version === "string" || typeof raw.version === "number" ? raw.version : null,
    tenant: str(raw.tenant) ?? "",
    path,
  };
}

export function resolveWindow(
  input: WindowInput,
  now: number,
): Result<{ startMs: number; endMs: number }, string> {
  const { timeRange, start, end } = input;
  if (timeRange && (start || end)) return err("cannot combine timeRange with start/end");
  if ((start && !end) || (end && !start)) return err("both start and end are required");

  if (start && end) {
    const startMs = Date.parse(start);
    const endMs = Date.parse(end);
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) return err("invalid start/end datetime");
    if (endMs <= startMs) return err("end must be after start");
    return ok({ startMs, endMs });
  }

  const rangeMs = parseTimeRange(timeRange ?? DEFAULT_RANGE);
  if (rangeMs === null) return err(`unknown timeRange "${timeRange}"`);
  return ok({ startMs: now - rangeMs, endMs: now });
}
