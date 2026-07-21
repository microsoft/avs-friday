import type { ResourceResult, SimulationEnvelope } from "../types.js";
import { buildGroups, dimsLabel, resolveHierarchy, STATUS_CLASS, STATUS_LABEL, type ResourceGroup } from "../view.js";

function ResourceTable({ resources }: { resources: ResourceResult[] }) {
  return (
    <table>
      <thead>
        <tr>
          <th>Status</th>
          <th>Resource</th>
          <th>Sev</th>
          <th>Firing pts</th>
          <th>Message</th>
        </tr>
      </thead>
      <tbody>
        {resources.map((r) => (
          <tr key={r.key}>
            <td><span className={`badge ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span></td>
            <td className="mono">{dimsLabel(r.key)}</td>
            <td>{r.severity ?? ""}</td>
            <td>{r.firingCount}</td>
            <td>{r.message ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const GROUP_BADGE: Record<ResourceGroup["status"], { label: string; cls: string }> = {
  fire: { label: "firing", cls: "fire" },
  unknown: { label: "unknown", cls: "muted" },
  ok: { label: "healthy", cls: "ok" },
};

function Group({ group }: { group: ResourceGroup }) {
  const c = group.counts;
  const bits = [`${c.total} resources`];
  if (c.firing) bits.push(`${c.firing} firing`);
  if (c.errored) bits.push(`${c.errored} unknown`);
  if (c.noData) bits.push(`${c.noData} no-data`);
  const badge = GROUP_BADGE[group.status];
  return (
    <details className={`group ${group.status}`} open={group.status === "fire"}>
      <summary>
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
        <span>{group.dimension} = <b>{group.value}</b></span>
        <span className="gcount">{bits.join(" · ")}</span>
      </summary>
      {group.children.length > 0 ? (
        <div className="subgroups">
          {group.children.map((child) => (
            <Group key={child.value} group={child} />
          ))}
        </div>
      ) : (
        <ResourceTable resources={group.resources} />
      )}
    </details>
  );
}

export function ResourceGroups({ env, groupBy }: { env: SimulationEnvelope; groupBy: string | null }) {
  const hierarchy = resolveHierarchy(env, groupBy);
  const groups = buildGroups(env.resources, hierarchy);
  if (groups.length === 0) return <ResourceTable resources={env.resources} />;
  return (
    <div>
      {groups.map((g) => (
        <Group key={g.value} group={g} />
      ))}
    </div>
  );
}
