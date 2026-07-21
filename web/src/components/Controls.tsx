import { useEffect, useState } from "react";
import type { BranchList, MonitorRef, TimeRange } from "../types.js";
import { api } from "../api.js";
import { SearchableSelect, type Option } from "./SearchableSelect.js";

const RANGES: TimeRange[] = ["1h", "6h", "12h", "24h"];

export interface ControlsState {
  monitor: string;
  mode: "single" | "compare";
  ref: string;
  baseRef: string;
  changeRef: string;
  timeRange: TimeRange;
}

export interface ControlsProps {
  state: ControlsState;
  branches: BranchList | null;
  loading: boolean;
  resyncing: boolean;
  refreshKey: number;
  onChange: (patch: Partial<ControlsState>) => void;
  onRun: () => void;
  onResync: () => void;
}

function branchOptions(branches: BranchList | null): Option[] {
  if (!branches) return [];
  const feature = branches.featureBranches.map((b) => ({ value: b, label: `${b} (feature)` }));
  const main = branches.branches.map((b) => ({ value: b, label: b }));
  return [...feature, ...main];
}

export function Controls({ state, branches, loading, resyncing, refreshKey, onChange, onRun, onResync }: ControlsProps) {
  const [monitors, setMonitors] = useState<MonitorRef[]>([]);
  const [monitorsLoading, setMonitorsLoading] = useState(false);
  const monitorRef = state.mode === "single" ? state.ref : state.baseRef;

  useEffect(() => {
    if (!monitorRef) return;
    let cancelled = false;
    setMonitorsLoading(true);
    api
      .monitors(monitorRef)
      .then((r) => {
        if (!cancelled) setMonitors(r.monitors);
      })
      .catch(() => {
        if (!cancelled) setMonitors([]);
      })
      .finally(() => {
        if (!cancelled) setMonitorsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [monitorRef, refreshKey]);

  const monitorOptions: Option[] = monitors
    .map((m) => ({ value: m.id, label: m.name }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const branchOpts = branchOptions(branches);

  return (
    <div className="controls">
      <div className="field" style={{ minWidth: 280 }}>
        <label>Monitor</label>
        <SearchableSelect
          value={state.monitor}
          onChange={(v) => onChange({ monitor: v })}
          options={monitorOptions}
          loading={monitorsLoading}
          placeholder={monitorRef ? "Search monitors…" : "select a branch first"}
          minWidth={280}
        />
      </div>

      <div className="field">
        <label>Mode</label>
        <div className="toggle">
          <button className={state.mode === "single" ? "active" : ""} onClick={() => onChange({ mode: "single" })}>Single</button>
          <button className={state.mode === "compare" ? "active" : ""} onClick={() => onChange({ mode: "compare" })}>Compare</button>
        </div>
      </div>

      {state.mode === "single" ? (
        <div className="field">
          <label>Branch</label>
          <SearchableSelect value={state.ref} onChange={(v) => onChange({ ref: v })} options={branchOpts} placeholder="branch" minWidth={220} />
        </div>
      ) : (
        <>
          <div className="field">
            <label>Base branch</label>
            <SearchableSelect value={state.baseRef} onChange={(v) => onChange({ baseRef: v })} options={branchOpts} placeholder="base" minWidth={200} />
          </div>
          <div className="field">
            <label>Change branch</label>
            <SearchableSelect value={state.changeRef} onChange={(v) => onChange({ changeRef: v })} options={branchOpts} placeholder="change" minWidth={200} />
          </div>
        </>
      )}

      <div className="field">
        <label>Time range</label>
        <select value={state.timeRange} onChange={(e) => onChange({ timeRange: e.target.value as TimeRange })}>
          {RANGES.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </div>

      <button className="run" disabled={loading || !state.monitor} onClick={onRun}>
        {loading ? "Running…" : state.mode === "compare" ? "Compare" : "Run Simulation"}
      </button>

      <button
        className="resync"
        disabled={resyncing}
        onClick={onResync}
        title="Fetch new branches and monitors from the repo"
      >
        {resyncing ? "Resyncing…" : "Resync monitors"}
      </button>
    </div>
  );
}
