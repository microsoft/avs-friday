import { parseArgs } from "./cli/parse-args.js";
import { EXIT, type ExitCode } from "./cli/exit-codes.js";
import { runTest } from "./commands/test.js";
import { runDoctor, type DoctorReport } from "./commands/doctor.js";
import { runServe } from "./commands/serve.js";
import type { SimulationEnvelopeV1 } from "./report/envelope.js";

export interface CliIo {
  stdout: (msg: string) => void;
  stderr: (msg: string) => void;
}

const HELP = `friday — test a Geneva V2 monitor against real data via Geneva's own preview engine

Usage:
  friday test <monitor> [options]     monitor = path | guid | name
  friday serve [options]              launch the local simulate UI
  friday doctor [--json]              check auth, Geneva reachability, repo

Options for test:
  --time-range <1h|6h|12h|24h>   window ending now (default 6h)
  --start <iso> --end <iso>      absolute UTC window (mutually exclusive with --time-range)
  --tenant <name>                override the monitor's tenant
  --report <path>                report output path
  --no-open                      do not auto-open the HTML report
  --fail-on-fire                 exit 1 when the monitor would fire
  --group-by <dims|none>         nest resources by comma-separated dimensions
                                 (default: the monitor's topology hierarchy,
                                 e.g. location,SddcID; use none to disable)
  --format <html|md|json>        report format (default html)

Options for serve:
  --port <n>                     port to bind (default 7071)
  --host <addr>                  host to bind (default 127.0.0.1)
  --no-open                      do not auto-open the browser

Exit codes: 0 clean · 1 would-fire (with --fail-on-fire) · 2 failed · 3 indeterminate · 64 usage`;

function printDoctor(report: DoctorReport, json: boolean, io: CliIo): void {
  if (json) {
    io.stdout(JSON.stringify(report, null, 2));
    return;
  }
  io.stdout(`friday doctor — ${report.ok ? "READY" : "NOT READY"}`);
  for (const c of report.checks) {
    io.stdout(`  ${c.ok ? "✓" : "✗"} ${c.name}: ${c.detail}`);
  }
}

function printSummary(env: SimulationEnvelopeV1, reportPath: string | null, io: CliIo): void {
  const s = env.summary;
  io.stdout(`verdict: ${env.verdict}  ·  execution: ${env.executionStatus}`);
  io.stdout(
    `resources: ${s.totalResources} total · ${s.firingResources} firing · ${s.healthyResources} healthy · ${s.noDataResources} no-data · ${s.erroredResources} errored`,
  );
  for (const d of env.diagnostics) io.stdout(`note: ${d}`);
  if (reportPath) io.stdout(`report: ${reportPath}`);
}

export async function main(
  argv: string[],
  io: CliIo = { stdout: (m) => process.stdout.write(`${m}\n`), stderr: (m) => process.stderr.write(`${m}\n`) },
): Promise<ExitCode> {
  const parsed = parseArgs(argv);

  if (parsed.kind === "help") {
    io.stdout(HELP);
    return EXIT.ok;
  }
  if (parsed.kind === "error") {
    io.stderr(`error: ${parsed.message}`);
    io.stderr("run `friday --help` for usage");
    return EXIT.usage;
  }
  if (parsed.kind === "doctor") {
    const report = await runDoctor();
    printDoctor(report, parsed.json, io);
    return report.ok ? EXIT.ok : EXIT.failed;
  }
  if (parsed.kind === "serve") {
    const started = await runServe(parsed.options, io.stdout);
    if (!started) return EXIT.failed;
    await new Promise<void>(() => {}); // run until Ctrl+C
    return EXIT.ok;
  }

  const outcome = await runTest(parsed.options);
  if (outcome.stderr) io.stderr(`error: ${outcome.stderr}`);
  if (outcome.envelope) printSummary(outcome.envelope, outcome.reportPath, io);
  return outcome.exitCode;
}
