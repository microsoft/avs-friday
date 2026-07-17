import type { SimulationEnvelopeV1 } from "../report/envelope.js";

/** Process exit codes. Separates "tool failed" from "monitor would fire". */
export const EXIT = {
  ok: 0,
  firing: 1,
  failed: 2,
  indeterminate: 3,
  usage: 64,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export function exitCodeFor(
  env: SimulationEnvelopeV1,
  failOnFire: boolean,
): ExitCode {
  if (env.executionStatus === "failed") return EXIT.failed;
  if (env.verdict === "indeterminate") return EXIT.indeterminate;
  if (env.verdict === "would_fire" && failOnFire) return EXIT.firing;
  return EXIT.ok;
}
