import type { ResourceResult } from "../types.js";
import { buildGroups, dimsLabel, groupDimensionFor, STATUS_CLASS, type ResourceGroup } from "../view.js";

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
            <td><span className={`badge ${STATUS_CLASS[r.status]}`}>{r.status}</span></td>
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

function Group({ group }: { group: ResourceGroup }) {
  const c = group.counts;
  const bits = [`${c.total} resources`];
  if (c.firing) bits.push(`${c.firing} firing`);
  if (c.errored) bits.push(`${c.errored} errored`);
  if (c.noData) bits.push(`${c.noData} no-data`);
  const badge = group.status === "fire" ? "firing" : group.status === "warn" ? "attention" : "healthy";
  return (
    <details className={`group ${group.status}`} open={group.status !== "ok"}>
      <summary>
        <span className={`badge ${group.status}`}>{badge}</span>
        <span>{group.dimension} = <b>{group.value}</b></span>
        <span className="gcount">{bits.join(" · ")}</span>
      </summary>
      <ResourceTable resources={group.resources} />
    </details>
  );
}

export function ResourceGroups({ resources, groupBy }: { resources: ResourceResult[]; groupBy: string | null }) {
  const dim = groupDimensionFor(resources, groupBy);
  const groups = buildGroups(resources, dim);
  if (groups.length === 0) return <ResourceTable resources={resources} />;
  return (
    <div>
      {groups.map((g) => (
        <Group key={g.value} group={g} />
      ))}
    </div>
  );
}
