import type { ReportModel, ResourceGroup } from "./report-model.js";
import { toReportModel } from "./report-model.js";
import type { SimulationEnvelopeV1 } from "./envelope.js";

function cell(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").replace(/`/g, "'");
}

function dims(key: string): string {
  return key.replace(/;/g, ", ");
}

function statusLabelMd(status: ReportModel["resources"][number]["status"]): string {
  return status === "error" ? "unknown" : status === "no_data" ? "no data" : status;
}

function resourceRowsMd(resources: ReportModel["resources"]): string[] {
  const rows = [
    "| Status | Resource | Sev | Firing points | Message |",
    "|--------|----------|----:|--------------:|---------|",
  ];
  for (const r of resources) {
    rows.push(
      `| ${statusLabelMd(r.status)} | ${cell(dims(r.key))} | ${r.severity ?? ""} | ${r.firingCount} | ${cell(r.message ?? "")} |`,
    );
  }
  return rows;
}

function pushGroupMd(g: ResourceGroup, lines: string[]): void {
  const c = g.counts;
  const tag = c.firing ? ` — ${c.firing} firing` : c.errored ? ` — ${c.errored} unknown` : "";
  lines.push(`<details${g.status === "fire" ? " open" : ""}>`);
  lines.push(`<summary>${g.label} · ${c.total} resources${tag}</summary>`);
  lines.push("");
  if (g.children.length > 0) {
    for (const child of g.children) pushGroupMd(child, lines);
  } else {
    lines.push(...resourceRowsMd(g.resources));
    lines.push("");
  }
  lines.push("</details>");
  lines.push("");
}

export function renderMarkdown(env: SimulationEnvelopeV1, groupBy: string | null = null): string {
  const m: ReportModel = toReportModel(env, groupBy);
  const lines: string[] = [];

  lines.push(`# ${m.title}`);
  lines.push("");
  lines.push(`**Verdict:** ${m.verdictLabel} · **Execution:** ${m.executionStatus}`);
  if (m.trustBanner) {
    lines.push("");
    lines.push(`> ⚠️ ${m.trustBanner}`);
  }
  lines.push("");
  lines.push(`- Monitor: ${m.monitor.name}${m.monitor.version ? ` (v${m.monitor.version})` : ""} · id \`${m.monitor.id}\` · tenant \`${m.monitor.tenant}\``);
  lines.push(`- Window: ${m.window.startUtc} → ${m.window.endUtc}`);
  lines.push(`- Source: ${m.source} @ ${m.homeStamp}`);
  lines.push(`- Content hash: \`${m.contentHash}\``);
  lines.push("");

  lines.push("## Summary");
  lines.push("| Total | Firing | Healthy | No data | Errored |");
  lines.push("|------:|-------:|--------:|--------:|--------:|");
  lines.push(
    `| ${m.counts.totalResources} | ${m.counts.firingResources} | ${m.counts.healthyResources} | ${m.counts.noDataResources} | ${m.counts.erroredResources} |`,
  );
  lines.push("");

  lines.push(`## Firings (${m.firings.length})`);
  if (m.firings.length === 0) {
    lines.push("");
    lines.push("No firings in this window.");
  } else {
    lines.push("| Resource | Condition | Fired at (UTC) | Sev | Summary | Evidence |");
    lines.push("|----------|-----------|----------------|----:|---------|----------|");
    for (const f of m.firings) {
      lines.push(
        `| ${cell(dims(f.resourceKey))} | ${cell(f.conditionName)} | ${f.firedAtUtc} | ${f.severity} | ${cell(f.summary)} | \`${f.evidenceId}\` |`,
      );
    }
  }
  lines.push("");

  if (m.groups.length > 0) {
    lines.push(`## Resources (${m.resources.length}) — grouped by ${m.groupHierarchy.join(" > ")}`);
    lines.push("");
    for (const g of m.groups) pushGroupMd(g, lines);
  } else {
    lines.push("## Resources");
    lines.push(...resourceRowsMd(m.resources));
    lines.push("");
  }

  if (m.diagnostics.length > 0) {
    lines.push("## Diagnostics");
    for (const d of m.diagnostics) lines.push(`- ${d}`);
    lines.push("");
  }

  lines.push(`_Generated ${m.generatedAtUtc} · Geneva preview engine_`);
  return lines.join("\n");
}
