import { parseTimeRange, isoToUnixMs, KNOWN_RANGES } from "../util/time.js";

export type ReportFormat = "html" | "md" | "json";

export interface TestOptions {
  monitor: string;
  startMs: number;
  endMs: number;
  tenant: string | null;
  reportPath: string | null;
  open: boolean;
  failOnFire: boolean;
  format: ReportFormat;
  groupBy: string | null;
}

export interface ServeOptions {
  port: number;
  host: string;
  open: boolean;
}

export type ParsedCommand =
  | { kind: "test"; options: TestOptions }
  | { kind: "doctor"; json: boolean }
  | { kind: "serve"; options: ServeOptions }
  | { kind: "help" }
  | { kind: "error"; message: string };

const DEFAULT_RANGE = "6h";
const DEFAULT_PORT = 7071;
const FORMATS: ReportFormat[] = ["html", "md", "json"];

interface RawFlags {
  positionals: string[];
  values: Map<string, string>;
  bools: Set<string>;
}

const VALUE_FLAGS = new Set(["--time-range", "--start", "--end", "--tenant", "--report", "--format", "--group-by", "--port", "--host"]);
const BOOL_FLAGS = new Set(["--no-open", "--fail-on-fire", "--json", "--help", "-h"]);

function tokenize(argv: string[]): RawFlags | string {
  const positionals: string[] = [];
  const values = new Map<string, string>();
  const bools = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (VALUE_FLAGS.has(arg)) {
      const next = argv[i + 1];
      if (next === undefined) return `missing value for ${arg}`;
      values.set(arg, next);
      i++;
    } else if (BOOL_FLAGS.has(arg)) {
      bools.add(arg);
    } else if (arg.startsWith("-")) {
      return `unknown flag: ${arg}`;
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, values, bools };
}

function resolveWindow(
  flags: RawFlags,
  now: number,
): { startMs: number; endMs: number } | string {
  const range = flags.values.get("--time-range");
  const start = flags.values.get("--start");
  const end = flags.values.get("--end");

  if (range && (start || end)) {
    return "cannot combine --time-range with --start/--end";
  }
  if ((start && !end) || (end && !start)) {
    return "both --start and --end are required for an absolute window";
  }

  let startMs: number;
  let endMs: number;
  if (start && end) {
    try {
      startMs = isoToUnixMs(start);
      endMs = isoToUnixMs(end);
    } catch (e) {
      return (e as Error).message;
    }
  } else {
    const rangeMs = parseTimeRange(range ?? DEFAULT_RANGE);
    if (rangeMs === null) return `unknown --time-range "${range}" (use ${KNOWN_RANGES.join(", ")})`;
    endMs = now;
    startMs = now - rangeMs;
  }
  if (endMs <= startMs) return "the end time must be after the start time";
  return { startMs, endMs };
}

export function parseArgs(argv: string[], now: number = Date.now()): ParsedCommand {
  const tokenized = tokenize(argv);
  if (typeof tokenized === "string") return { kind: "error", message: tokenized };

  if (tokenized.bools.has("--help") || tokenized.bools.has("-h") || tokenized.positionals.length === 0) {
    return { kind: "help" };
  }

  const [command, ...rest] = tokenized.positionals;
  if (command === "doctor") {
    return { kind: "doctor", json: tokenized.bools.has("--json") };
  }
  if (command === "serve") {
    return parseServe(tokenized);
  }
  if (command === "help") {
    return { kind: "help" };
  }
  if (command !== "test") {
    return { kind: "error", message: `unknown command "${command}" (expected test, serve, or doctor)` };
  }

  const monitor = rest[0];
  if (!monitor) return { kind: "error", message: "friday test needs a monitor (path, guid, or name)" };

  const window = resolveWindow(tokenized, now);
  if (typeof window === "string") return { kind: "error", message: window };

  const format = (tokenized.values.get("--format") ?? "html") as ReportFormat;
  if (!FORMATS.includes(format)) {
    return { kind: "error", message: `unknown --format "${format}" (use ${FORMATS.join(", ")})` };
  }

  return {
    kind: "test",
    options: {
      monitor,
      startMs: window.startMs,
      endMs: window.endMs,
      tenant: tokenized.values.get("--tenant") ?? null,
      reportPath: tokenized.values.get("--report") ?? null,
      open: !tokenized.bools.has("--no-open"),
      failOnFire: tokenized.bools.has("--fail-on-fire"),
      format,
      groupBy: tokenized.values.get("--group-by") ?? null,
    },
  };
}

function parseServe(flags: RawFlags): ParsedCommand {
  const portRaw = flags.values.get("--port");
  let port = DEFAULT_PORT;
  if (portRaw !== undefined) {
    port = Number(portRaw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { kind: "error", message: `invalid --port "${portRaw}"` };
    }
  }
  return {
    kind: "serve",
    options: {
      port,
      host: flags.values.get("--host") ?? "127.0.0.1",
      open: !flags.bools.has("--no-open"),
    },
  };
}
