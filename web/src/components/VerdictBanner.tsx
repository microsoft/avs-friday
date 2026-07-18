import type { SimulationEnvelope } from "../types.js";
import { VERDICT_CLASS, VERDICT_LABEL } from "../view.js";

const TRUST: Record<string, string> = {
  failed: "Execution failed — no trustworthy verdict. The data below is incomplete.",
  partial: "Partial data — some resources could not be evaluated. Treat the verdict with caution.",
};

export function VerdictBanner({ env }: { env: SimulationEnvelope }) {
  const trust = TRUST[env.executionStatus];
  const s = env.summary;
  return (
    <div>
      <span className={`verdict ${VERDICT_CLASS[env.verdict]}`}>{VERDICT_LABEL[env.verdict]}</span>
      <span className="exec">execution: {env.executionStatus}</span>
      {trust && <div className="banner">⚠️ {trust}</div>}
      <div className="chips">
        <span className="chip">total <b>{s.totalResources}</b></span>
        <span className="chip fire">firing <b>{s.firingResources}</b></span>
        <span className="chip ok">healthy <b>{s.healthyResources}</b></span>
        <span className="chip">no data <b>{s.noDataResources}</b></span>
        <span className="chip warn">errored <b>{s.erroredResources}</b></span>
      </div>
      {env.diagnostics.length > 0 && (
        <ul>
          {env.diagnostics.map((d, i) => (
            <li key={i} className="mono">{d}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
