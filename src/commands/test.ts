import { writeFile as fsWriteFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { loadMonitor as defaultLoadMonitor } from "../monitor/loader.js";
import { resolveAuth as defaultResolveAuth, resolveHomeStamp as defaultResolveHomeStamp } from "../geneva/auth.js";
import {
  PreviewClient,
  type CollectRequest,
  type CollectedPreview,
  type PreviewClientOptions,
} from "../geneva/preview-client.js";
import { envelopeFromPreview, monitorContentHash, type PreviewContext } from "../report/from-preview.js";
import { renderHtml } from "../report/render-html.js";
import { renderMarkdown } from "../report/render-markdown.js";
import { EXIT, exitCodeFor, type ExitCode } from "../cli/exit-codes.js";
import type { TestOptions } from "../cli/parse-args.js";
import type { SimulationEnvelopeV1 } from "../report/envelope.js";
import { isErr, type Result } from "../util/result.js";

export interface PreviewCollector {
  collect(req: CollectRequest): Promise<Result<CollectedPreview, string>>;
}

export interface TestDeps {
  loadMonitor?: typeof defaultLoadMonitor;
  resolveAuth?: typeof defaultResolveAuth;
  resolveHomeStamp?: typeof defaultResolveHomeStamp;
  makeClient?: (opts: PreviewClientOptions) => PreviewCollector;
  writeFile?: (path: string, data: string) => Promise<void>;
  openFile?: (path: string) => Promise<void>;
  now?: () => number;
  log?: (msg: string) => void;
}

export interface TestOutcome {
  exitCode: ExitCode;
  envelope: SimulationEnvelopeV1 | null;
  reportPath: string | null;
  stderr: string | null;
}

const EXT: Record<TestOptions["format"], string> = { html: "html", md: "md", json: "json" };

function stripExt(path: string): string {
  return path.replace(/\.[^./\\]+$/, "");
}

async function defaultOpen(path: string): Promise<void> {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", path]]
      : process.platform === "darwin"
        ? ["open", [path]]
        : ["xdg-open", [path]];
  await new Promise<void>((resolve) => {
    execFile(cmd, args, { windowsHide: true }, () => resolve());
  });
}

export async function runTest(options: TestOptions, deps: TestDeps = {}): Promise<TestOutcome> {
  const loadMonitor = deps.loadMonitor ?? defaultLoadMonitor;
  const resolveAuth = deps.resolveAuth ?? defaultResolveAuth;
  const resolveHomeStamp = deps.resolveHomeStamp ?? defaultResolveHomeStamp;
  const makeClient = deps.makeClient ?? ((o: PreviewClientOptions) => new PreviewClient(o));
  const writeFile = deps.writeFile ?? ((p: string, d: string) => fsWriteFile(p, d, "utf8"));
  const openFile = deps.openFile ?? defaultOpen;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((m: string) => process.stderr.write(`${m}\n`));

  log(`Loading monitor ${options.monitor}…`);
  const monitor = await loadMonitor(options.monitor);
  if (isErr(monitor)) {
    return { exitCode: EXIT.failed, envelope: null, reportPath: null, stderr: monitor.error };
  }

  const tenant = options.tenant ?? monitor.value.tenant;
  if (!tenant) {
    return { exitCode: EXIT.failed, envelope: null, reportPath: null, stderr: "no tenant on the monitor; pass --tenant" };
  }

  const contentHash = monitorContentHash(monitor.value.raw);
  const baseCtx = {
    monitor: { id: monitor.value.id, name: monitor.value.name, version: monitor.value.version },
    tenant,
    contentHash,
    windowStartMs: options.startMs,
    windowEndMs: options.endMs,
  };

  const collected = await acquire(options, tenant, monitor.value.raw, {
    resolveAuth,
    resolveHomeStamp,
    makeClient,
    log,
  });

  const ctx: PreviewContext = {
    ...baseCtx,
    homeStamp: collected.homeStamp,
    generatedAtMs: now(),
    acquisition: collected.acquisition,
  };

  log("Rendering report…");
  const envelope = envelopeFromPreview(collected.batch, ctx);
  const reportPath = await emit(envelope, options, { writeFile, openFile, log });

  return {
    exitCode: exitCodeFor(envelope, options.failOnFire),
    envelope,
    reportPath,
    stderr: null,
  };
}

interface AcquireDeps {
  resolveAuth: typeof defaultResolveAuth;
  resolveHomeStamp: typeof defaultResolveHomeStamp;
  makeClient: (opts: PreviewClientOptions) => PreviewCollector;
  log: (msg: string) => void;
}

interface Acquired {
  batch: CollectedPreview["batch"];
  acquisition: CollectedPreview["acquisition"];
  homeStamp: string;
}

/** Resolve auth + home stamp, then collect. Any failure becomes a batch error. */
async function acquire(
  options: TestOptions,
  tenant: string,
  monitorConfiguration: Record<string, unknown>,
  deps: AcquireDeps,
): Promise<Acquired> {
  const empty = (reason: string, homeStamp = ""): Acquired => ({
    batch: { combinationResult: [] },
    acquisition: { requestedCombinations: 0, batchErrors: [reason], failedCombinations: [] },
    homeStamp,
  });

  deps.log("Resolving Geneva auth…");
  const auth = await deps.resolveAuth();
  if (isErr(auth)) return empty(auth.error);

  deps.log(`Resolving home stamp for ${tenant}…`);
  const stamp = await deps.resolveHomeStamp(tenant, auth.value);
  if (isErr(stamp)) return empty(stamp.error);

  const baseUrl = `${auth.value.hostFor(stamp.value)}/v1/tenant/${tenant}/monitor/preview`;
  const client = deps.makeClient({
    baseUrl,
    headers: auth.value.headers(),
    refresh: auth.value.refresh,
    onProgress: (e) => {
      if (e.kind === "combinations") {
        deps.log(`Resolved ${e.total} resources · evaluating in ${e.batches} batch(es), ${e.concurrency} at a time…`);
      } else {
        deps.log(`  ${e.done}/${e.total} resources evaluated`);
      }
    },
  });

  deps.log("Fetching resource combinations and evaluating…");
  const result = await client.collect({
    monitorConfiguration,
    startMs: options.startMs,
    endMs: options.endMs,
  });
  if (isErr(result)) return empty(result.error, stamp.value);

  return { batch: result.value.batch, acquisition: result.value.acquisition, homeStamp: stamp.value };
}

interface EmitDeps {
  writeFile: (path: string, data: string) => Promise<void>;
  openFile: (path: string) => Promise<void>;
  log: (msg: string) => void;
}

/** Write the report (+ a JSON sidecar) and open HTML when asked. */
async function emit(
  envelope: SimulationEnvelopeV1,
  options: TestOptions,
  deps: EmitDeps,
): Promise<string> {
  const primary = options.reportPath ?? `friday-report.${EXT[options.format]}`;
  const content =
    options.format === "html"
      ? renderHtml(envelope, options.groupBy)
      : options.format === "md"
        ? renderMarkdown(envelope, options.groupBy)
        : JSON.stringify(envelope, null, 2);
  await deps.writeFile(primary, content);

  if (options.format !== "json") {
    await deps.writeFile(`${stripExt(primary)}.json`, JSON.stringify(envelope, null, 2));
  }
  deps.log(`Report written to ${primary}`);

  if (options.format === "html" && options.open) {
    await deps.openFile(primary);
  }
  return primary;
}
