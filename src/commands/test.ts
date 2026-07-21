import { writeFile as fsWriteFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { loadMonitor as defaultLoadMonitor } from "../monitor/loader.js";
import { resolveAuth as defaultResolveAuth, resolveHomeStamp as defaultResolveHomeStamp } from "../geneva/auth.js";
import { type PreviewClientOptions } from "../geneva/preview-client.js";
import { runSimulation, type PreviewCollector } from "../report/simulate.js";
import type { TopologyMap } from "../serve/topology.js";
export type { PreviewCollector };
import { renderHtml } from "../report/render-html.js";
import { renderMarkdown } from "../report/render-markdown.js";
import { EXIT, exitCodeFor, type ExitCode } from "../cli/exit-codes.js";
import type { TestOptions } from "../cli/parse-args.js";
import type { SimulationEnvelopeV1 } from "../report/envelope.js";
import { isErr } from "../util/result.js";

export interface TestDeps {
  loadMonitor?: typeof defaultLoadMonitor;
  resolveAuth?: typeof defaultResolveAuth;
  resolveHomeStamp?: typeof defaultResolveHomeStamp;
  makeClient?: (opts: PreviewClientOptions) => PreviewCollector;
  writeFile?: (path: string, data: string) => Promise<void>;
  openFile?: (path: string) => Promise<void>;
  now?: () => number;
  loadTopology?: (tenant: string) => Promise<TopologyMap>;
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
  const writeFile = deps.writeFile ?? ((p: string, d: string) => fsWriteFile(p, d, "utf8"));
  const openFile = deps.openFile ?? defaultOpen;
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

  log("Fetching resource combinations and evaluating…");
  const envelope = await runSimulation(
    {
      monitor: {
        id: monitor.value.id,
        name: monitor.value.name,
        version: monitor.value.version,
        raw: monitor.value.raw,
      },
      tenant,
      startMs: options.startMs,
      endMs: options.endMs,
    },
    {
      ...(deps.resolveAuth ? { resolveAuth: deps.resolveAuth } : {}),
      ...(deps.resolveHomeStamp ? { resolveHomeStamp: deps.resolveHomeStamp } : {}),
      ...(deps.makeClient ? { makeClient: deps.makeClient } : {}),
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.loadTopology ? { loadTopology: deps.loadTopology } : {}),
      onProgress: (e) => {
        if (e.kind === "combinations") {
          log(`Resolved ${e.total} resources · evaluating in ${e.batches} batch(es), ${e.concurrency} at a time…`);
        } else {
          log(`  ${e.done}/${e.total} resources evaluated`);
        }
      },
    },
  );

  log("Rendering report…");
  const reportPath = await emit(envelope, options, { writeFile, openFile, log });

  return {
    exitCode: exitCodeFor(envelope, options.failOnFire),
    envelope,
    reportPath,
    stderr: null,
  };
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
