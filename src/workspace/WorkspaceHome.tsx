import { useEffect, useState, type FormEvent } from "react";
import temperature from "../../examples/data-foundation/temperature-1s.csv?raw";
import flow from "../../examples/data-foundation/flow-2s-unix-ms.csv?raw";
import { api, go, message } from "./api";
import { Icon, recall } from "./Navigation";
import { Plot, Timeline } from "./Charts";
import { dateLabel, type Dataset, type Workspace } from "./types";

const sources = [
  { name: "temperature-1s.csv", csv: temperature, title: "Motor temperature (°C)", color: "#0865ce", timeKind: "datetime", timeUnit: "seconds" },
  { name: "flow-2s-unix-ms.csv", csv: flow, title: "Cooling flow (m³/h)", color: "#00877d", timeKind: "unix", timeUnit: "milliseconds" },
];
const samples = sources.map(source => {
  const rows = source.csv.trim().split(/\r?\n/).slice(1).map(row => row.split(","));
  const times = rows.map(([stamp]) => source.timeKind === "unix" ? Number(stamp) : Date.parse(stamp));
  return { ...source, times, values: rows.map(([, value]) => value ? Number(value) : null) };
});
const origin = samples[0].times[0];
const traces = samples.map(s => ({ ...s, times: s.times.map(t => (t - origin) / 1000) }));
const axis = { kind: "numeric" as const, start: 0, end: traces[0].times.at(-1)!, origin: null, column: null };

export function WorkspaceHome({ workspaces, refresh }: { workspaces: Workspace[]; refresh: () => void }) {
  const [name, setName] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [manage, setManage] = useState<Workspace | null>(null), [newName, setNewName] = useState(""), [deleting, setDeleting] = useState(false);
  useEffect(() => { document.title = "Workspaces · L5"; }, []);
  async function create(target: string) {
    setBusy(true); setError("");
    const route = location.hash;
    try {
      const workspace = await api<Workspace>("/workspaces", { name: name.trim() || (target === "explorer" ? "Motor cooling" : "Plant investigations") });
      const base = "workspaces/" + workspace.id + "/";
      if (target === "explorer") {
        const ids: string[] = [];
        for (const { csv, name, timeKind, timeUnit } of sources) {
          const d = await api<Dataset>("/" + base + "datasets", { csv, name, filename: name, plantName: "Motor A", timeColumn: "timestamp", timeKind, timeUnit });
          const id = d.metadata.columns[0].id;
          if (id) {
            const metadata = csv === temperature ? { displayName: "Motor temperature", unit: "°C", category: "Temperature" } :
              { displayName: "Cooling flow", unit: "m³/h", category: "Flow" };
            await api("/signals/" + id, { ...metadata, device: "Motor A", tags: [] }, "PATCH");
            ids.push(id);
          }
        }
        target += "/" + ids.join(",");
      }
      if (location.hash === route) go(base + target);
    } catch (e) { setError(message(e)); }
    finally { refresh(); setBusy(false); }
  }
  async function update(e: FormEvent) {
    e.preventDefault(); if (!manage) return; setBusy(true); setError("");
    try { await api("/workspaces/" + manage.id, deleting ? undefined : { name: newName }, deleting ? "DELETE" : "PATCH"); setManage(null); refresh(); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const projects = workspaces.filter(w => w.name.toLowerCase().includes(filter.toLowerCase().trim()));
  return <div className="ws-shell ws-launch">
    <header className="ws-header"><div className="ws-brand"><a href="#/" aria-label="L5 home"><img width="24" height="24" src="./favicon.svg" alt=""/>L5</a></div>
      <strong>Industrial workstation</strong><span className="ws-muted">Local storage</span></header>
    <main className="ws-home">
      <section className="ws-library">
        <div className="ws-section-heading"><h1>Workspaces</h1>
          {workspaces.length > 0 && <input type="search" placeholder="Filter workspaces" aria-label="Filter workspaces" value={filter} onChange={e => setFilter(e.target.value)}/>}</div>
        <form className="ws-create" onSubmit={e => { e.preventDefault(); void create("plants"); }}>
          <input aria-label="Workspace name" placeholder="Workspace name" maxLength={160} value={name} onChange={e => setName(e.target.value)}/>
          <button className="ws-primary" disabled={busy}><Icon name="plus"/>Create workspace</button>
          <button type="button" disabled={busy} onClick={() => void create("datasets")} title="New workspace for recorded measurements"><Icon name="import"/>Start with CSV or TSV</button>
        </form>
        {error && <p className="ws-error" role="alert">{error}</p>}
        {!!workspaces.length && <div className="project-list">
          {projects.map(w => {
            const base = "workspaces/" + w.id + "/";
            const last = recall("last." + w.id, "");
            return <div className="ws-project" key={w.id}>
              <a href={"#/" + (last.startsWith(base) ? last : base + "plants")}>
                <Icon name="folder" size={21}/><span><strong>{w.name}</strong><small>{w.dataset_count || 0} {w.dataset_count === 1 ? "dataset" : "datasets"} · {w.analysis_count || 0} {w.analysis_count === 1 ? "analysis" : "analyses"}</small></span>
                <time>{dateLabel(w.updated_at)}</time>
              </a>
              <button aria-label={"Manage " + w.name} title="Manage workspace" onClick={() => { setManage(manage?.id === w.id ? null : w); setNewName(w.name); setDeleting(false); }}><Icon name="more"/></button>
              {manage?.id === w.id && <form className="ws-inline" onSubmit={update}>
                {deleting ? <p>Delete “{w.name}” with all its datasets and analysis history from this machine?</p> :
                  <input aria-label="Rename workspace" value={newName} onChange={e => setNewName(e.target.value)} required maxLength={160} autoFocus />}
                <button type="button" onClick={() => setManage(null)}>Cancel</button>
                {!deleting && <button type="button" className="ws-danger" onClick={() => setDeleting(true)}>Delete workspace</button>}
                <button disabled={busy} className={deleting ? "ws-danger" : "ws-primary"}>{deleting ? "Delete permanently" : "Save name"}</button>
              </form>}
            </div>;
          })}
          {!projects.length && <p>No matching workspaces</p>}
        </div>}
        {!workspaces.length && <p>Create a workspace to run a process simulation, import measurements or record live OPC UA signals.</p>}
      </section>
      <section className="ws-example">
        <div className="ws-section-heading"><div><h2>Motor cooling</h2><p>Example recording · Two simulated channels on a shared clock</p></div>
          <button disabled={busy} onClick={() => void create("explorer")}><Icon name="explorer"/>Open in new workspace</button></div>
        <Timeline axis={axis} start={axis.start} end={axis.end} storageKey="motor-preview">
          {traces.map(({title, color, times, values}) => <Plot key={title} {...{title, color, times, values, axis}} />)}
        </Timeline>
      </section>
    </main>
  </div>;
}
