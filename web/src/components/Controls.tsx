import { useEffect, useState } from "react";
import type { BranchList, MonitorRef, TimeRange } from "../types.js";
import { api } from "../api.js";
import { SearchableSelect, type Option } from "./SearchableSelect.js";
import { buildWindow, toLocalInput, type RangeChoice, type WindowChoice } from "../window.js";

const RANGES: TimeRange[] = ["1h", "6h", "12h", "24h"];
const DEFAULT_CUSTOM_MS = 86_400_000;

export interface ControlsState extends WindowChoice {
  monitor: string;
  mode: "single" | "compare";
  ref: string;
  baseRef: string;
  changeRef: string;
}

function rangePatch(value: RangeChoice, state: ControlsState): Partial<ControlsState> {
  if (value !== "custom" || (state.customStart && state.customEnd)) return { timeRange: value };
  const now = Date.now();
  return { timeRange: value, customStart: toLocalInput(now - DEFAULT_CUSTOM_MS), customEnd: toLocalInput(now) };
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
  const windowError = buildWindow(state).error;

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
        <label htmlFor="time-range">Time range</label>
        <select id="time-range" value={state.timeRange} onChange={(e) => onChange(rangePatch(e.target.value as RangeChoice, state))}>
          {RANGES.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
          <option value="custom">Custom…</option>
        </select>
      </div>

      {state.timeRange === "custom" && (
        <>
          <div className="field">
            <label htmlFor="custom-start">Start</label>
            <input id="custom-start" type="datetime-local" value={state.customStart} max={state.customEnd || undefined} onChange={(e) => onChange({ customStart: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="custom-end">End</label>
            <input id="custom-end" type="datetime-local" value={state.customEnd} min={state.customStart || undefined} onChange={(e) => onChange({ customEnd: e.target.value })} />
          </div>
          {windowError && <span className="window-error">{windowError}</span>}
        </>
      )}

      <button className="run" disabled={loading || !state.monitor || !!windowError} onClick={onRun}>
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
