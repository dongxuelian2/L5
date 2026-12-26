import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, go } from "./api";
import type { Dataset, Job, Workspace } from "./types";

const paths: Record<string, string> = {
  sidebar: "M3 4h18v16H3z M9 4v16 M5.5 8h1 M5.5 11h1",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM15 15l6 6",
  folder: "M2 6q0-2 2-2h5l2 3h9q2 0 2 2v9q0 2-2 2H4q-2 0-2-2Z M3 10h18",
  right: "m9 6 6 6-6 6",
  plants: "M3 20V9l6 4V9l6 4 1-10h4l1 17H3ZM6 16h2m3 0h2m3 0h2",
  models: "m3 7 9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5",
  datasets: "M4 6c0-5 16-5 16 0S4 11 4 6v12c0 5 16 5 16 0V6 M4 12c0 5 16 5 16 0",
  signals: "M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1",
  quality: "m3 12 2 2 4-5m-6 9 2 2 4-5M12 11h9m-9 7h9M3 4h18",
  explorer: "M1 12h5l3-9 5 18 3-12 2 3h4",
  transformations: "M3 7h18l-4-4M21 17H3l4 4M8 4v6m8 4v6",
  live: "M4 5a11 11 0 0 0 0 14M20 5a11 11 0 0 1 0 14M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  analysis: "M3 3v17h18M6 15l4-5 4 3 7-9m-9 1h2m3 12h3",
  monitoring: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM10 8l6 4-6 4Z",
  regimes: "M2 17h5V7h5v6h6V4h4M3 21h18",
  alarms: "M5 11c0-10 14-10 14 0q0 4 2 6H3q2-2 2-6ZM10 20q2 3 4 0M12 2v2",
  "sensor-health": "M3 14v-4h5l5-6v16l-5-6ZM16 8q3 4 0 8M19 5q5 7 0 14",
  incidents: "M5 21V3l14 3v9L5 12",
  history: "M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l4 2",
  experiments: "M8 3h8m-6 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8",
  tep: "M4 3h12v14H4zM8 7h5m-5 4h5m-5 10h12V7",
  calibration: "M3 7h5m4 0h9M3 17h9m4 0h5M8 4h4v6H8zM12 14h4v6h-4z",
  estimations: "M3 17Q8 2 13 11T21 6M3 21h18M4 9h.5M9 5h.5M18 18h.5",
  control: "M3 4h12v8H3zM15 8h5v11H6v-4m-3 3 3-3 3 3",
  "sensor-placement": "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 1v6m0 10v6M1 12h6m10 0h6M12 12h.1",
  "experiment-designs": "M3 4h18v16H3zM3 10h18M9 4v16m6-10v10m-6-5h12",
  resilience: "M12 2l8 3v7q-1 6-8 10-7-4-8-10V5ZM8 12l3 3 5-6",
  reachability: "M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16m6-14v16",
  maintenance: "M3 19v-5m5 5v-8m5 8V8m5 11V5M2 22h20",
  safety: "m12 3 10 18H2ZM12 9v5m0 3v.3",
  plus: "M12 4v16M4 12h16",
  import: "M4 14v5h16v-5M12 3v11m-4-4 4 4 4-4",
  density: "M3 5h18M3 10h18M3 15h18M3 20h18",
  more: "M5 12h.5m6.5 0h.5m6.5 0h.5",
};

export function Icon({ name, size = 16 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3.6 : 1.65}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}

const groups: [string, [string, string, string?][]][] = [
  ["Process", [["plants", "Plants and runs"], ["models", "Simulations", "Hydraulic and TripLens simulation"]]],
  ["Measurements", [["datasets", "Datasets"], ["explorer", "Signal explorer"], ["signals", "Signal catalog"], ["quality", "Data quality"], ["transformations", "Transformations"], ["live", "Live data", "Live data · OPC UA"]]],
  ["Analysis", [["analysis", "Analysis"], ["history", "Analysis history"], ["experiments", "Experiments"], ["incidents", "Incidents"]]],
  ["Monitoring", [["monitoring", "Replay", "Replay and monitoring"], ["alarms", "Alarms", "Alarm management"], ["regimes", "Operating regimes"], ["sensor-health", "Sensor health"]]],
  ["Reliability", [["safety", "Operating limits", "Operating limits and forecasts"], ["maintenance", "Maintenance", "Predictive maintenance"]]],
  ["Coupled tanks", [["calibration", "Twin calibration", "Digital twin calibration"], ["estimations", "State estimation"], ["control", "PI and MPC control"], ["sensor-placement", "Sensor placement"], ["experiment-designs", "Experiment design"], ["resilience", "Resilience testing"], ["reachability", "Reachability", "Recovery and reachability"]]],
  ["Reference", [["tep", "TE histories", "Tennessee Eastman histories"]]],
];
const views = groups.flatMap(([group, items]) => items.map(([key, label, title]) => ({key, label, title: title || label, group})));
export function recall<T>(key: string, fallback: T): T {
  try { return JSON.parse(sessionStorage.getItem("l5." + key) || "null") ?? fallback; } catch { return fallback; }
}
export function remember(key: string, value: unknown) {
  try { sessionStorage.setItem("l5." + key, JSON.stringify(value)); } catch { /* Private sessions may disable storage. */ }
}

type Destination = { key: string; title: string; label?: string; group: string; href: string };
function QuickOpen({ items }: { items: Destination[] }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(""), [index, select] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const words = text.toLowerCase().trim().split(/\s+/);
  const matches = open ? items.filter(item => {
    const name = [item.title, item.label, item.group].join(" ").toLowerCase();
    return words.every(part => name.includes(part));
  }) : [];
  const current = Math.min(index, matches.length - 1);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        e.preventDefault(); field.current?.focus(); field.current?.select(); setOpen(true);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => { if (open) document.getElementById("choice-" + current)?.scrollIntoView({ block: "nearest" }); }, [open, current]);
  function close() { setOpen(false); setText(""); select(0); }
  return <div className="quick-open" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) close(); }}>
    <Icon name="search" size={15}/>
    <input type="search" ref={field} role="combobox" placeholder="Find tools and records" aria-label="Find tools and records"
      aria-controls={open ? "quick-results" : undefined} aria-expanded={open} aria-autocomplete="list" aria-activedescendant={open && current >= 0 ? "choice-" + current : undefined}
      value={text} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={e => { setText(e.target.value); select(0); setOpen(true); }}
      onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); field.current?.blur(); }
        if (e.key === "Enter" && matches[current]) { e.preventDefault(); go(matches[current].href); field.current?.blur(); }
        if (["ArrowUp","ArrowDown"].includes(e.key) && matches.length) {
          e.preventDefault(); select((current + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
        }
      }} />
    {!open && <kbd>{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>}
    {open && <div id="quick-results" role="listbox" aria-label="Search results">
      {matches.map((item, i) => <a key={item.group + item.href} id={"choice-" + i} href={"#/" + item.href} role="option" tabIndex={-1} aria-selected={current === i}
        onMouseDown={e => e.preventDefault()} onClick={() => field.current?.blur()}><Icon name={item.key}/><span>{item.title}</span><small>{item.group}</small></a>)}
      {!matches.length && <p>No matching tools or records</p>}
    </div>}
  </div>;
}

type RunState = { workspaceId: string; id: string; title: string; status: string };
const running = (run: RunState) => ["configured", "running", "measurements_available", "analysis_available"].includes(run.status);

function RunStatus({ id, here, refresh }: { id: string; here: string; refresh: () => void }) {
  const [run, setRun] = useState(() => recall<RunState | null>("running." + id, null));
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const notify = (e: Event) => {
      const next = (e as CustomEvent<RunState>).detail;
      if (next.workspaceId === id) { setRun(next); setUnavailable(false); }
    };
    window.addEventListener("l5:plant-run", notify);
    return () => window.removeEventListener("l5:plant-run", notify);
  }, [id]);
  const route = "workspaces/" + id + "/plants/" + run?.id;
  const visible = here.split("?")[0] === route;
  useEffect(() => {
    remember("running." + id, run && running(run) ? run : null);
    if (!run || !running(run) || visible) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const data = await api<RunState>("/workspaces/" + id + "/plants/runs/" + run!.id, undefined, "GET", controller.signal);
        if (controller.signal.aborted) return;
        setUnavailable(false);
        if (!running(data)) { setRun({ ...run!, status: data.status }); refresh(); return; }
      } catch { if (controller.signal.aborted) return; setUnavailable(true); }
      timer = setTimeout(poll, 2500);
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, run, visible, refresh]);
  if (!run || visible) return null;
  return <a className="ws-link status-task" href={"#/" + route}>{run.title} · {unavailable ? "Reconnecting…" : running(run) ? "Running…" : run.status.replaceAll("_", " ")}</a>;
}

export function Workbench({ workspace, active, route, datasets, jobs, refresh, here, children }: {
  workspace: Workspace; active: string; route: (key: string) => string; here: string; datasets: Dataset[]; jobs: Job[]; refresh: () => void; children: ReactNode;
}) {
  const view = views.find(item => item.key === active) || views[2];
  const [hidden, hide] = useState(() => recall("hideNavigator", false));
  const [compact, density] = useState(() => recall("compact", false));
  const [closed, collapse] = useState(() => recall("closedGroups", ["Coupled tanks", "Reference"]).filter((group: string) => group !== view.group));
  const [drawer, showDrawer] = useState(false);
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 840px)").matches);
  const nav = useRef<HTMLElement>(null);
  const prefix = "workspaces/" + workspace.id + "/";
  const expanded = narrow ? drawer : !hidden;
  const toggle = () => narrow ? showDrawer(v => !v) : hide(v => !v);
  useEffect(() => {
    const media = matchMedia("(max-width: 840px)");
    function resize() { setNarrow(media.matches); showDrawer(false); }
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b" && !document.querySelector("dialog[open]")) {
        e.preventDefault(); toggle();
      }
      if (e.key === "Escape") showDrawer(false);
    }
    media.addEventListener("change", resize);
    window.addEventListener("keydown", shortcut);
    return () => { media.removeEventListener("change", resize); window.removeEventListener("keydown", shortcut); };
  }, [narrow]);
  useEffect(() => {
    document.title = view.title + " — " + workspace.name + " · L5";
    showDrawer(false); collapse(items => items.filter(item => item !== view.group));
    remember("last." + workspace.id, here);
  }, [here, view, workspace]);
  useEffect(() => {
    remember("closedGroups", closed);
    const pane = nav.current, link = pane?.querySelector<HTMLElement>("[aria-current]");
    if (link && pane) {
      const rect = link.getBoundingClientRect(), bounds = pane.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) pane.scrollTop += rect.top - bounds.top - 50;
    }
  }, [closed, expanded, active]);
  useEffect(() => { remember("hideNavigator", hidden); remember("compact", compact); }, [hidden, compact]);
  const items = [
    ...views.map(item => ({ ...item, href: route(item.key) })),
    ...datasets.map(d => ({ key: "datasets", title: d.name, group: "Dataset", href: prefix + "datasets/" + d.id })),
    ...jobs.map(j => ({ key: "analysis", title: j.name, group: "Saved analysis", href: prefix + (j.config.regimeRunId ? "regimes/runs/" + j.config.regimeRunId : "analysis/" + j.id) })),
  ];
  return <div className="ws-shell" data-compact={compact} data-sidebar={expanded}>
    <header className="ws-header">
      <div className="ws-brand"><a href="#/" aria-label="L5 home" title="All workspaces"><img src="./favicon.svg" width="24" height="24" alt=""/>L5</a>
        <button aria-expanded={expanded} aria-label="Toggle navigator" title="Toggle navigator (Ctrl / ⌘ B)" onClick={toggle}><Icon name="sidebar" size={18}/></button></div>
      <div className="ws-path"><a href="#/" title="All workspaces">{workspace.name}</a><Icon name="right" size={13}/><strong>{view.title}</strong></div>
      <QuickOpen items={items} />
      <button title="Compact spacing" aria-label="Compact spacing" aria-pressed={compact} onClick={() => density(v => !v)}><Icon name="density"/></button>
    </header>
    <div className="ws-layout">
      {expanded && <aside className="ws-sidebar">
        <nav aria-label="Workspace" ref={nav}>{groups.map(([group, links]) => {
          const folded = closed.includes(group);
          return <section key={group}>
            <button type="button" aria-expanded={!folded} onClick={() => collapse(folded ? closed.filter(v => v !== group) : [...closed, group])}>
              <Icon name="right" size={12}/>{group}</button>
            {!folded && links.map(([key, label, full]) => <a key={key} href={"#/" + route(key)} aria-label={full || label} title={full}
              onClick={() => showDrawer(false)} aria-current={active === key ? "page" : undefined}><Icon name={key}/>{label}
              {key === "datasets" && !!datasets.length && <small>{datasets.length}</small>}
              {key === "history" && !!jobs.length && <small>{jobs.length}</small>}
            </a>)}
          </section>;
        })}</nav>
        <a className="ws-back" href="#/"><Icon name="folder"/>All workspaces</a>
      </aside>}
      {narrow && drawer && <button className="ws-drawer-dismiss" aria-label="Close navigator" onClick={() => showDrawer(false)}/>}
      {children}
    </div>
    <footer className="ws-status"><span>Local workspace</span>
      <RunStatus id={workspace.id} here={here} refresh={refresh}/>
      <a href={"#/" + route("datasets")}>{datasets.length} {datasets.length === 1 ? "dataset" : "datasets"}</a><a href={"#/" + route("history")}>{jobs.length} {jobs.length === 1 ? "analysis" : "analyses"}</a>
    </footer>
  </div>;
}
