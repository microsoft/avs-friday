import type { ReportModel, ResourceGroup } from "./report-model.js";
import { toReportModel } from "./report-model.js";
import type { SimulationEnvelopeV1, Verdict, ResourceStatus } from "./envelope.js";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function dims(key: string): string {
  return key.replace(/;/g, ", ");
}

const VERDICT_CLASS: Record<Verdict, string> = {
  would_fire: "fire",
  would_not_fire: "ok",
  indeterminate: "warn",
};

const STATUS_CLASS: Record<ResourceStatus, string> = {
  firing: "fire",
  healthy: "ok",
  no_data: "muted",
  error: "muted",
};

const STATUS_LABEL: Record<ResourceStatus, string> = {
  firing: "firing",
  healthy: "healthy",
  no_data: "no data",
  error: "unknown",
};

function summaryChips(m: ReportModel): string {
  const c = m.counts;
  const chip = (label: string, n: number, cls: string) =>
    `<span class="chip ${cls}"><b>${n}</b> ${esc(label)}</span>`;
  return [
    chip("total", c.totalResources, "muted"),
    chip("firing", c.firingResources, "fire"),
    chip("healthy", c.healthyResources, "ok"),
    chip("no data", c.noDataResources, "muted"),
    chip("unknown", c.erroredResources, "muted"),
  ].join(" ");
}

function firingsSection(m: ReportModel): string {
  if (m.firings.length === 0) {
    return `<p class="none">No firings in this window.</p>`;
  }
  const rows = m.firings
    .map(
      (f) => `<tr>
      <td class="mono">${esc(dims(f.resourceKey))}</td>
      <td><span class="badge fire">${esc(f.conditionName)}</span></td>
      <td class="mono">${esc(f.firedAtUtc)}</td>
      <td>${esc(String(f.severity))}</td>
      <td>${esc(f.summary)}</td>
      <td class="mono ev">${esc(f.evidenceId)}</td></tr>`,
    )
    .join("\n");
  return `<table>
    <thead><tr><th>Resource</th><th>Condition</th><th>Fired at (UTC)</th><th>Sev</th><th>Summary</th><th>Evidence</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function resourceRows(resources: ReportModel["resources"]): string {
  return resources
    .map(
      (r) => `<tr>
      <td><span class="badge ${STATUS_CLASS[r.status]}">${esc(STATUS_LABEL[r.status])}</span></td>
      <td class="mono">${esc(dims(r.key))}</td>
      <td>${r.severity === null ? "" : esc(String(r.severity))}</td>
      <td>${esc(String(r.firingCount))}</td>
      <td>${esc(r.message ?? "")}</td></tr>`,
    )
    .join("\n");
}

function resourceTable(resources: ReportModel["resources"]): string {
  return `<table>
    <thead><tr><th>Status</th><th>Resource</th><th>Sev</th><th>Firing points</th><th>Message</th></tr></thead>
    <tbody>${resourceRows(resources)}</tbody></table>`;
}

const GROUP_BADGE: Record<ResourceGroup["status"], { label: string; cls: string }> = {
  fire: { label: "firing", cls: "fire" },
  unknown: { label: "unknown", cls: "muted" },
  ok: { label: "healthy", cls: "ok" },
};

function groupSummaryText(g: ResourceGroup): string {
  const c = g.counts;
  const bits = [`${c.total} resources`];
  if (c.firing) bits.push(`${c.firing} firing`);
  if (c.errored) bits.push(`${c.errored} unknown`);
  if (c.noData) bits.push(`${c.noData} no-data`);
  return bits.join(" · ");
}

function renderGroup(g: ResourceGroup): string {
  const open = g.status === "fire" ? " open" : "";
  const badge = GROUP_BADGE[g.status];
  const inner =
    g.children.length > 0 ? g.children.map(renderGroup).join("\n") : resourceTable(g.resources);
  return `<details class="group ${g.status}"${open}>
      <summary>
        <span class="badge ${badge.cls}">${badge.label}</span>
        <span class="gkey">${esc(g.dimension)} = <b>${esc(g.value)}</b></span>
        <span class="muted gcount">${esc(groupSummaryText(g))}</span>
      </summary>
      ${inner}
    </details>`;
}

function groupsSection(m: ReportModel): string {
  return m.groups.map(renderGroup).join("\n");
}

function resourcesSection(m: ReportModel): string {
  return m.groups.length > 0 ? groupsSection(m) : resourceTable(m.resources);
}

const STYLE = `
:root{--bg:#0f1420;--card:#171d2b;--line:#26304a;--fg:#e6ebf5;--muted:#8a97b1;
--ok:#2ea043;--fire:#e5484d;--warn:#e3a008;}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);
font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;padding:32px}
.wrap{max-width:1100px;margin:0 auto}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:28px 0 10px;color:var(--muted);
text-transform:uppercase;letter-spacing:.05em}
.verdict{display:inline-block;padding:8px 16px;border-radius:8px;font-weight:700;
font-size:16px;margin:8px 0}
.verdict.fire{background:rgba(229,72,77,.15);color:var(--fire);border:1px solid var(--fire)}
.verdict.ok{background:rgba(46,160,67,.15);color:var(--ok);border:1px solid var(--ok)}
.verdict.warn{background:rgba(227,160,8,.15);color:var(--warn);border:1px solid var(--warn)}
.banner{background:rgba(227,160,8,.12);border:1px solid var(--warn);color:var(--warn);
padding:10px 14px;border-radius:8px;margin:12px 0}
.meta{color:var(--muted);font-size:13px;margin:6px 0}.meta b{color:var(--fg);font-weight:600}
.chip{display:inline-block;background:var(--card);border:1px solid var(--line);
border-radius:20px;padding:4px 12px;margin:2px 4px 2px 0;font-size:13px}
.chip.fire b{color:var(--fire)}.chip.ok b{color:var(--ok)}.chip.warn b{color:var(--warn)}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:8px;
overflow:hidden;margin:8px 0}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
tr:last-child td{border-bottom:none}
.badge{display:inline-block;padding:2px 8px;border-radius:6px;font-size:12px;font-weight:600}
.badge.fire{background:rgba(229,72,77,.15);color:var(--fire)}
.badge.ok{background:rgba(46,160,67,.15);color:var(--ok)}
.badge.warn{background:rgba(227,160,8,.15);color:var(--warn)}
.badge.muted{background:var(--line);color:var(--muted)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
.ev{color:var(--muted)}.none{color:var(--muted)}
footer{margin-top:32px;color:var(--muted);font-size:12px;border-top:1px solid var(--line);padding-top:12px}
ul{margin:6px 0;padding-left:20px}
details.group{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:8px 0;overflow:hidden}
details.group>summary{list-style:none;cursor:pointer;padding:10px 14px;display:flex;align-items:center;gap:10px;user-select:none}
details.group>summary::-webkit-details-marker{display:none}
details.group>summary::before{content:"▸";color:var(--muted);font-size:11px;transition:transform .1s}
details.group[open]>summary::before{transform:rotate(90deg)}
details.group>summary:hover{background:rgba(255,255,255,.03)}
details.group .gkey{font-size:14px}details.group .gcount{margin-left:auto;font-size:12px}
details.group.fire{border-color:var(--fire)}details.group.warn{border-color:var(--warn)}
details.group table{margin:0;border-radius:0;border-top:1px solid var(--line)}
details.group .group{margin:8px 12px;border-left:2px solid var(--line)}`;

export function renderHtml(env: SimulationEnvelopeV1, groupBy: string | null = null): string {
  const m: ReportModel = toReportModel(env, groupBy);
  const banner = m.trustBanner
    ? `<div class="banner">⚠️ ${esc(m.trustBanner)}</div>`
    : "";
  const diagnostics =
    m.diagnostics.length > 0
      ? `<h2>Diagnostics</h2><ul>${m.diagnostics.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>`
      : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(m.title)}</title>
<style>${STYLE}</style></head>
<body><div class="wrap">
<h1>${esc(m.title)}</h1>
<div class="verdict ${VERDICT_CLASS[m.verdict]}">${esc(m.verdictLabel)}</div>
<span class="meta">execution: <b>${esc(m.executionStatus)}</b></span>
${banner}
<p class="meta">Monitor <b>${esc(m.monitor.name)}</b>${m.monitor.version ? ` v${esc(m.monitor.version)}` : ""} · id <span class="mono">${esc(m.monitor.id)}</span> · tenant <b>${esc(m.monitor.tenant)}</b></p>
<p class="meta">Window <b>${esc(m.window.startUtc)}</b> → <b>${esc(m.window.endUtc)}</b> · source ${esc(m.source)} @ ${esc(m.homeStamp)}</p>
<div>${summaryChips(m)}</div>
<h2>Firings (${m.firings.length})</h2>
${firingsSection(m)}
<h2>Resources (${m.resources.length})${m.groupHierarchy.length > 0 ? ` — grouped by ${esc(m.groupHierarchy.join(" › "))}` : ""}</h2>
${resourcesSection(m)}
${diagnostics}
<footer>content hash <span class="mono">${esc(m.contentHash)}</span> · generated ${esc(m.generatedAtUtc)} · rendered from Geneva's production preview engine — no evaluation logic in this tool.</footer>
</div></body></html>`;
}
