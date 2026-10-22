import { useEffect, useState } from "react";
import { api } from "./api.js";
import type { BranchList, Comparison, Health, SimulationEnvelope } from "./types.js";
import { Controls, type ControlsState } from "./components/Controls.js";
import { VerdictBanner } from "./components/VerdictBanner.js";
import { ResourceGroups } from "./components/ResourceGroups.js";
import { CompareView } from "./components/CompareView.js";
import { buildWindow } from "./window.js";

export function App() {
  const [state, setState] = useState<ControlsState>({
    monitor: "",
    mode: "single",
    ref: "",
    baseRef: "",
    changeRef: "",
    timeRange: "6h",
    customStart: "",
    customEnd: "",
  });
  const [branches, setBranches] = useState<BranchList | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [envelope, setEnvelope] = useState<SimulationEnvelope | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [resyncing, setResyncing] = useState(false);
  const [resyncMsg, setResyncMsg] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    api
      .branches()
      .then((b) => {
        setBranches(b);
        setState((s) => ({ ...s, ref: b.current, baseRef: b.current, changeRef: b.featureBranches[0] ?? b.current }));
      })
      .catch(() => setBranches(null));
  }, []);

  function patch(p: Partial<ControlsState>) {
    setState((s) => ({ ...s, ...p }));
  }

  async function run() {
    const built = buildWindow(state);
    if (built.error !== undefined) return setError(built.error);
    setLoading(true);
    setError(null);
    setEnvelope(null);
    setComparison(null);
    try {
      if (state.mode === "single") {
        const env = await api.simulate({ monitor: state.monitor, ref: state.ref || undefined, ...built.window });
        setEnvelope(env);
      } else {
        const cmp = await api.compare({ monitor: state.monitor, baseRef: state.baseRef, changeRef: state.changeRef, ...built.window });
        setComparison(cmp);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function resync() {
    setResyncing(true);
    setResyncMsg(null);
    setError(null);
    try {
      const r = await api.resync();
      const b = await api.branches();
      setBranches(b);
      setRefreshKey((k) => k + 1);
      setResyncMsg(r.message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setResyncing(false);
    }
  }

  return (
    <div className="wrap">
      <h1>FRIDAY — Simulate</h1>
      <p className="sub">Test a Geneva V2 monitor against real data via Geneva's own preview engine.</p>

      <Controls
        state={state}
        branches={branches}
        loading={loading}
        resyncing={resyncing}
        refreshKey={refreshKey}
        onChange={patch}
        onRun={run}
        onResync={resync}
      />
      {resyncMsg && <p className="resync-msg">{resyncMsg}</p>}

      {error && <div className="error">error: {error}</div>}
      {loading && <p className="spinner">Querying Geneva's preview engine… (large monitors take up to a couple of minutes)</p>}

      {!loading && envelope && (
        <div>
          <VerdictBanner env={envelope} />
          <h2>Resources ({envelope.summary.totalResources})</h2>
          <ResourceGroups env={envelope} groupBy={null} />
        </div>
      )}

      {!loading && comparison && <CompareView cmp={comparison} groupBy={null} />}

      {health && (
        <p className="health">
          auth: {health.authMode ?? "none"} · geneva: {health.genevaReachable ? "reachable" : "unreachable"} · repo:{" "}
          {health.repoPath ?? "unset"} — rendered from Geneva's production preview engine, no evaluation logic in this tool.
        </p>
      )}
    </div>
  );
}
