import { resolveAuth as defaultResolveAuth, resolveHomeStamp as defaultResolveHomeStamp } from "../geneva/auth.js";
import {
  PreviewClient,
  type CollectedPreview,
  type PreviewClientOptions,
  type ProgressEvent,
} from "../geneva/preview-client.js";
import { envelopeFromPreview, monitorContentHash, type PreviewContext } from "./from-preview.js";
import type { SimulationEnvelopeV1 } from "./envelope.js";
import { isErr, type Result } from "../util/result.js";
import {
  loadTopologyForTenant,
  hierarchyForResourceType,
  type TopologyMap,
} from "../serve/topology.js";

export interface PreviewCollector {
  collect(req: {
    monitorConfiguration: Record<string, unknown>;
    startMs: number;
    endMs: number;
  }): Promise<Result<CollectedPreview, string>>;
}

export interface SimulationMonitor {
  id: string;
  name: string;
  version: string | number | null;
  raw: Record<string, unknown>;
}

export interface SimulationInput {
  monitor: SimulationMonitor;
  tenant: string;
  startMs: number;
  endMs: number;
}

export interface SimulationDeps {
  resolveAuth?: typeof defaultResolveAuth;
  resolveHomeStamp?: typeof defaultResolveHomeStamp;
  makeClient?: (opts: PreviewClientOptions) => PreviewCollector;
  now?: () => number;
  onProgress?: (event: ProgressEvent) => void;
  loadTopology?: (tenant: string) => Promise<TopologyMap>;
}

interface Acquired {
  batch: CollectedPreview["batch"];
  acquisition: CollectedPreview["acquisition"];
  homeStamp: string;
}

/**
 * Run one monitor against Geneva's preview and return a trust envelope.
 * Always returns an envelope (fail-closed): auth / network / no-data failures
 * become batch errors that downgrade executionStatus — never a thrown error.
 */
export async function runSimulation(
  input: SimulationInput,
  deps: SimulationDeps = {},
): Promise<SimulationEnvelopeV1> {
  const now = deps.now ?? Date.now;
  const loadTopology = deps.loadTopology ?? loadTopologyForTenant;
  const collected = await acquire(input, deps);
  const topoMap = await loadTopology(input.tenant);
  const resourceType =
    typeof input.monitor.raw.resourceType === "string" ? input.monitor.raw.resourceType : undefined;
  const ctx: PreviewContext = {
    monitor: input.monitor,
    tenant: input.tenant,
    contentHash: monitorContentHash(input.monitor.raw),
    windowStartMs: input.startMs,
    windowEndMs: input.endMs,
    homeStamp: collected.homeStamp,
    generatedAtMs: now(),
    acquisition: collected.acquisition,
    topologyHierarchy: hierarchyForResourceType(topoMap, resourceType),
  };
  return envelopeFromPreview(collected.batch, ctx);
}

async function acquire(input: SimulationInput, deps: SimulationDeps): Promise<Acquired> {
  const resolveAuth = deps.resolveAuth ?? defaultResolveAuth;
  const resolveHomeStamp = deps.resolveHomeStamp ?? defaultResolveHomeStamp;
  const makeClient = deps.makeClient ?? ((o: PreviewClientOptions) => new PreviewClient(o));

  const empty = (reason: string, homeStamp = ""): Acquired => ({
    batch: { combinationResult: [] },
    acquisition: { requestedCombinations: 0, batchErrors: [reason], failedCombinations: [] },
    homeStamp,
  });

  const auth = await resolveAuth();
  if (isErr(auth)) return empty(auth.error);

  const stamp = await resolveHomeStamp(input.tenant, auth.value);
  if (isErr(stamp)) return empty(stamp.error);

  const baseUrl = `${auth.value.hostFor(stamp.value)}/v1/tenant/${input.tenant}/monitor/preview`;
  const clientOpts: PreviewClientOptions = {
    baseUrl,
    headers: auth.value.headers(),
    refresh: auth.value.refresh,
  };
  if (deps.onProgress) clientOpts.onProgress = deps.onProgress;
  const client = makeClient(clientOpts);

  const result = await client.collect({
    monitorConfiguration: input.monitor.raw,
    startMs: input.startMs,
    endMs: input.endMs,
  });
  if (isErr(result)) return empty(result.error, stamp.value);

  return { batch: result.value.batch, acquisition: result.value.acquisition, homeStamp: stamp.value };
}
