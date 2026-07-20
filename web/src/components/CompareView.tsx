import { useState } from "react";
import type { Comparison } from "../types.js";
import { dimsLabel } from "../view.js";
import { VerdictBanner } from "./VerdictBanner.js";
import { ResourceGroups } from "./ResourceGroups.js";

const DIFF_LABEL: Record<string, string> = {
  new_firing: "new firing",
  severity_up: "severity ↑",
  severity_down: "severity ↓",
  resolved: "resolved",
  indeterminate: "indeterminate",
  new_resource: "new resource",
  missing: "missing",
  unchanged: "unchanged",
};

function sideLabel(status: string, severity: number | null): string {
  const label = status === "error" ? "unknown" : status === "no_data" ? "no data" : status;
  return severity !== null ? `${label} (sev${severity})` : label;
}

export function CompareView({ cmp, groupBy }: { cmp: Comparison; groupBy: string | null }) {
  const [tab, setTab] = useState<"overview" | "base" | "change">("overview");
  const s = cmp.diff.summary;
  const changed = cmp.diff.resourceDiffs.filter((d) => d.diffType !== "unchanged");

  return (
    <div>
      <div className="tabs">
        {(["overview", "base", "change"] as const).map((t) => (
          <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
            {t === "base" ? `base (${cmp.base.ref})` : t === "change" ? `change (${cmp.change.ref})` : "overview"}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div>
          <div className="chips">
            <span className="chip fire">new firings <b>{s.newFirings}</b></span>
            <span className="chip fire">severity ↑ <b>{s.severityUp}</b></span>
            <span className="chip ok">resolved <b>{s.resolvedFirings}</b></span>
            <span className="chip ok">severity ↓ <b>{s.severityDown}</b></span>
            <span className="chip warn">indeterminate <b>{s.indeterminate}</b></span>
            <span className="chip">new <b>{s.newResource}</b></span>
            <span className="chip">missing <b>{s.missing}</b></span>
            <span className="chip">Δ firings <b>{s.firingsDelta >= 0 ? `+${s.firingsDelta}` : s.firingsDelta}</b></span>
          </div>
          <h2>Changed resources ({changed.length})</h2>
          {changed.length === 0 ? (
            <p className="spinner">No differences between {cmp.base.ref} and {cmp.change.ref}.</p>
          ) : (
            <table>
              <thead>
                <tr><th>Change</th><th>Resource</th><th>Base</th><th>Change</th></tr>
              </thead>
              <tbody>
                {changed.map((d) => (
                  <tr key={d.key}>
                    <td className={`diff-${d.diffType}`}>{DIFF_LABEL[d.diffType] ?? d.diffType}</td>
                    <td className="mono">{dimsLabel(d.key)}</td>
                    <td>{sideLabel(d.baseStatus, d.baseSeverity)}</td>
                    <td>{sideLabel(d.changeStatus, d.changeSeverity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "base" && (
        <div>
          <VerdictBanner env={cmp.base.envelope} />
          <ResourceGroups resources={cmp.base.envelope.resources} groupBy={groupBy} />
        </div>
      )}
      {tab === "change" && (
        <div>
          <VerdictBanner env={cmp.change.envelope} />
          <ResourceGroups resources={cmp.change.envelope.resources} groupBy={groupBy} />
        </div>
      )}
    </div>
  );
}
