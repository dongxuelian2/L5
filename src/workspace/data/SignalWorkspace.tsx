import { errorMessage, t as tr } from "../../lib/text";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, go, message, withPlantRun } from "../api";
import { Plot, Timeline } from "../Charts";
import { recall, remember } from "../Navigation";
import { IncidentLinkDialog } from "../investigation/IncidentLinkDialog";
import { axisLabel, datasetClock, number, signalLabel, timeLabel, type CatalogSignal, type Dataset, type ExplorerAxis, type ExplorerData, type ExplorerSample, type ExplorerSeries, type ExplorerView, type ExplorerWindow, type Job, type TimeAxis, type TimeReference } from "../types";
import "./signals.css";

type Mode = "signals" | "quality" | "explorer";
type Props = { workspaceId: string; datasets: Dataset[]; jobs: Job[]; mode: Mode; initialSignalIds?: string;
  initialDatasetId?: string; initialRange?: [number, number]; onChanged: () => void;
  onAnalyze: (datasetId: string, signals: string[], range: [number, number]) => void };
type Selection = Pick<ExplorerView, "signalIds" | "windows" | "name" | "displayMode"> & { viewId: string };
type Inspector = "signals" | "clocks" | "closed";
const colors = ["#0865ce", "#00877d", "#8452c8", "#c46313", "#be3863", "#42722e"];
const categories = ["Temperature", "Pressure", "Flow", "Current", "Voltage", "Vibration", "Speed", "Power", "State"];
const emptyFilters = { search: "", dataset: "", device: "", category: "", tag: "" };
const blank: Selection = { signalIds: [], windows: {}, name: "Signal review", viewId: "", displayMode: "separate" };
const emptyData: ExplorerData = { axes: [], series: [] };
function errorText(error: string) { return error && <p className="ws-error" role="alert">{errorMessage(error)}</p>; }
function axisTime(axis: ExplorerAxis): TimeAxis { return { kind: axis.origin ? "datetime" : "numeric", origin: axis.origin, column: null, start: axis.start, end: axis.end }; }
function qualityNumber(n: number | null | undefined) { return n == null ? "—" : number(n); }
function savedSelection({ id, name, displayMode, signalIds, windows }: ExplorerView): Selection {
  return { viewId: id, name, displayMode, signalIds, windows };
}
function sourceWindow(dataset: Dataset, start: number, end: number, padding = 0, at = start) {
  const { axisId, offset } = datasetClock(dataset);
  const cursor = Number.isFinite(at) && at >= start && at <= end ? at : start;
  return { [axisId]: { start: start + offset - padding, end: end + offset + padding, at: cursor + offset } };
}
function matches(s: CatalogSignal, search: string) {
  return [s.name, s.displayName, s.datasetName, s.description, s.logicalKey, s.unit, s.device, s.category, ...s.tags || []]
    .join(" ").toLowerCase().includes(search.trim().toLowerCase());
}

type Session = { selection: Selection; qualityId: string; filters: typeof emptyFilters; panel: Inspector; link?: string };

export function SignalWorkspace({ workspaceId, datasets, jobs, mode, initialSignalIds, initialDatasetId, initialRange, onChanged, onAnalyze }: Props) {
  const prefix = `/workspaces/${workspaceId}`;
  const sessionKey = `signals.${workspaceId}`;
  const [session] = useState(() => recall<Session | null>(sessionKey, null));
  const [catalog, setCatalog] = useState<CatalogSignal[]>([]), [views, setViews] = useState<ExplorerView[]>([]);
  const [selection, setSelection] = useState(session?.selection ?? blank);
  const { signalIds: selected, windows, displayMode, name, viewId } = selection;
  const [filters, setFilters] = useState(session?.filters ?? emptyFilters);
  const [qualityId, setQualityId] = useState(session?.qualityId ?? "");
  const [panel, setPanel] = useState<Inspector>(session?.panel ?? (matchMedia("(max-width: 840px)").matches ? "closed" : "signals"));
  const [saved, setSaved] = useState(""), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [ready, setReady] = useState(false), [revision, setRevision] = useState(0);
  const [data, setData] = useState<ExplorerData>(emptyData), [plotting, setPlotting] = useState(false);
  const [showSave, setShowSave] = useState(false);
  const previousLink = useRef(session?.link);
  const initialized = useRef(false);
  const entryDataset = datasets.find(d => d.id === initialDatasetId);
  const qualityDataset = datasets.find(d => d.id === qualityId) ?? datasets[0];
  const search = new URLSearchParams(window.location.hash.split("?")[1]);
  const at = search.get("at"), align = search.get("clocks") === "1";
  const link = initialSignalIds && JSON.stringify([initialSignalIds, initialDatasetId, initialRange, at]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    Promise.all([api<{ signals: CatalogSignal[] }>(`${prefix}/signals`, undefined, "GET", controller.signal),
      api<{ views: ExplorerView[] }>(`${prefix}/views`, undefined, "GET", controller.signal)])
      .then(([c, v]) => {
        if (controller.signal.aborted) return;
        setCatalog(c.signals);
        setViews(v.views);
        if (!initialized.current) {
          initialized.current = true;
          const active = session?.selection ?? (v.views[0] ? savedSelection(v.views[0]) : blank);
          const valid = new Set(c.signals.map(s => s.id));
          const signalIds = active.signalIds.filter(id => valid.has(id));
          setSelection({ ...active, signalIds, viewId: v.views.some(view => view.id === active.viewId) ? active.viewId : "" });
        }
        setReady(true);
      }).catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [prefix, datasets, revision]);

  useEffect(() => {
    if (!ready) return;
    if (mode === "signals" && entryDataset) setFilters(f => ({ ...f, dataset: entryDataset.id }));
    if (mode === "quality" && entryDataset) setQualityId(entryDataset.id);
    if (mode !== "explorer") return;
    if (align) setPanel("clocks");
    if (link && initialSignalIds && link !== previousLink.current) {
      const windows = entryDataset && initialRange ? sourceWindow(entryDataset, ...initialRange, 0, at ? Number(at) : undefined) : {};
      setSelection({ ...blank, signalIds: initialSignalIds.split(",").filter(Boolean), windows });
      setSaved("");
    } else if (!link && !selected.length && catalog.length) {
      const source = entryDataset ?? qualityDataset;
      const signals = catalog.filter(s => s.datasetId === source?.id && s.quality.validCount).slice(0, 3);
      setSelection({ ...blank, signalIds: signals.map(s => s.id) });
    }
    previousLink.current = link;
  }, [ready, link, entryDataset?.id, mode, align]);

  useEffect(() => {
    if (!ready) return;
    const state: Session = { selection, qualityId, filters, panel, link: previousLink.current };
    remember(sessionKey, state);
  }, [ready, selection, qualityId, filters, panel, sessionKey]);

  // Cursor motion reads samples separately. Only a new time range or signal set reloads the tracks.
  const bounds = useMemo(() => {
    const ids = new Set(selected);
    const result = new Map<string, { start: number; end: number }>();
    for (const signal of catalog) {
      if (!ids.has(signal.id)) continue;
      const { axisId, offset } = signal.clock;
      const span = result.get(axisId);
      result.set(axisId, { start: Math.min(span?.start ?? Infinity, signal.time.start + offset),
        end: Math.max(span?.end ?? -Infinity, signal.time.end + offset) });
    }
    return result;
  }, [catalog, selected]);
  const query = JSON.stringify({ signalIds: selected, windows: Object.fromEntries(Object.entries(windows)
    .filter(([id, w]) => bounds.has(id) && (bounds.get(id)?.start !== w.start || bounds.get(id)?.end !== w.end))
    .map(([id, w]) => [id, { start: w.start, end: w.end }])) });
  useEffect(() => {
    if (mode !== "explorer" || !ready) return;
    if (!selected.length) { setData(emptyData); setPlotting(false); return; }
    const controller = new AbortController();
    setPlotting(true); setError("");
    api<ExplorerData>(`${prefix}/explore`, JSON.parse(query), "POST", controller.signal)
      .then(d => {
        if (!controller.signal.aborted) setData(d);
      }).catch(e => {
        if (!controller.signal.aborted) { setError(message(e)); setData(emptyData); }
      }).finally(() => { if (!controller.signal.aborted) setPlotting(false); });
    return () => controller.abort();
  }, [mode, ready, prefix, query, catalog]);

  function changed() { onChanged(); setSaved(""); }
  function retry() { setRevision(v => v + 1); }
  function update(change: Partial<Selection>) {
    setSelection(current => ({ ...current, ...change }));
    setSaved("");
  }
  function select(ids: string[]) {
    update(ids.length ? { signalIds: ids } : { signalIds: [], windows: {} });
  }
  function open(signalIds: string[], start?: number, end?: number) {
    let focused = windows;
    if (mode === "quality" && qualityDataset && start !== undefined && end !== undefined) {
      const padding = Math.max((end - start) * .2, (qualityDataset.metadata.time.typicalInterval || 1) * 2);
      const full = start === qualityDataset.metadata.time.start && end === qualityDataset.metadata.time.end;
      focused = sourceWindow(qualityDataset, start, end, full ? 0 : padding);
    }
    update({ ...blank, signalIds, windows: focused, displayMode });
    go(withPlantRun(`workspaces/${workspaceId}/explorer`));
  }
  const canSave = !busy && !plotting && !!data.axes.length && !!name.trim() && !!selected.length;
  async function save(asNew = false) {
    if (!canSave) return;
    setBusy(true); setError("");
    try {
      const activeWindows = Object.fromEntries(data.axes.map(a => [a.id, windows[a.id] || a.window]));
      const overwrite = viewId && !asNew;
      const view = await api<ExplorerView>(`${prefix}/views${overwrite ? `/${viewId}` : ""}`,
        { name, signalIds: selected, windows: activeWindows, displayMode }, overwrite ? "PATCH" : "POST");
      setViews(previous => [view, ...previous.filter(v => v.id !== view.id)]);
      setSelection(current => current === selection ? { ...current, viewId: view.id, name: view.name } : current);
      setSaved(`Saved ${view.name}`);
      setShowSave(false);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const transform = selected.length > 0 && <a className="ws-link" href={withPlantRun(`#${prefix}/transformations/new/${selected.join(",")}`)}>Transform ({selected.length})</a>;
  const activePanel = !selected.length && panel === "closed" ? "signals" : panel;
  const selectedDataset = catalog.find(s => selected.includes(s.id) && s.clock.reference?.mode === "independent")?.datasetId ??
    catalog.find(s => s.id === selected[0])?.datasetId;
  if (!datasets.length) return <p className="ws-notice"><a className="ws-link" href={`#${prefix}/datasets`}>Import a CSV or TSV</a> or{" "}
    <a className="ws-link" href={`#${prefix}/simulations`}>save a process simulation</a> to inspect signals.</p>;
  if (!ready) return error ? <>{errorText(error)}<button onClick={retry}>Retry</button></> : <p role="status">Opening signals…</p>;
  return <div className="signal-workspace" onKeyDown={e => {
    if (mode !== "explorer" || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "s" || e.target instanceof Element && e.target.closest("dialog")) return;
    e.preventDefault();
    if ((viewId || showSave) && canSave) void save();
    else setShowSave(true);
  }}>
    {errorText(error)}
    {mode === "signals" && <SignalCatalog catalog={catalog} datasets={datasets} selected={selected} filters={filters} setFilters={setFilters}
      select={select} open={open} changed={changed} workspaceId={workspaceId} transform={transform}
      inspect={id => { setQualityId(id); go(withPlantRun(`workspaces/${workspaceId}/quality?dataset=${id}`)); }} />}
    {mode === "quality" && qualityDataset && <>
      <div className="signal-bar">
        <select aria-label="Dataset to inspect" value={qualityDataset.id} onChange={e => setQualityId(e.target.value)}>
          {datasets.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <span className="ws-muted">{qualityDataset.metadata.columns.length} {qualityDataset.metadata.columns.length === 1 ? "signal" : "signals"}</span>
        <span className="signal-fill" />
        {transform}
        <button className="ws-primary" onClick={() => open(qualityDataset.metadata.columns.flatMap(c => c.id ? [c.id] : []).slice(0, 3), qualityDataset.metadata.time.start, qualityDataset.metadata.time.end)}>Explore signals</button>
      </div>
      <QualityExplorer key={qualityDataset.id} dataset={qualityDataset} open={open} />
      <details><summary>Time relationship</summary>
        <TimeReferenceEditor key={qualityDataset.id + JSON.stringify(qualityDataset.metadata.clock)} dataset={qualityDataset} datasets={datasets} onSaved={changed} />
      </details>
    </>}
    {mode === "explorer" && <>
      <div className="signal-bar explorer-tools">
        <select aria-label="Saved browsing view" disabled={busy} value={viewId} onChange={e => {
          const view = views.find(v => v.id === e.target.value);
          update(view ? savedSelection(view) : { viewId: "" });
          setShowSave(false);
        }}><option value="">Unsaved view</option>{views.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
        <button aria-expanded={showSave} title="Save view (Ctrl or ⌘ S)" onClick={() => setShowSave(!showSave)}>Save view…</button>
        <div className="signal-segments" role="group" aria-label="Curve layout">
          <button aria-pressed={displayMode === "separate"} onClick={() => update({ displayMode: "separate" })}>Tracks</button>
          <button aria-pressed={displayMode === "overlay"} title="Overlay signals with matching units and categories"
            onClick={() => update({ displayMode: "overlay" })}>Overlay</button>
        </div>
        {transform}
        <span className="signal-fill ws-muted" role="status">{plotting ? "Updating…" : saved}</span>
        <div className="signal-segments" role="group" aria-label="Inspector">
          <button aria-pressed={activePanel === "signals"} onClick={() => setPanel(activePanel === "signals" ? "closed" : "signals")}>Signals ({selected.length})</button>
          <button aria-pressed={activePanel === "clocks"} onClick={() => setPanel(activePanel === "clocks" ? "closed" : "clocks")}>Clocks ({data.axes.length})</button>
        </div>
      </div>
      {showSave && <form className="signal-bar explorer-save" onSubmit={e => { e.preventDefault(); void save(); }}
        onKeyDown={e => { if (e.key === "Escape") setShowSave(false); }}>
        <label className="ws-inline">View name<input autoFocus maxLength={160} required value={name} onChange={e => update({ name: e.target.value })} /></label>
        <button className="ws-primary" disabled={!canSave}>{busy ? "Saving…" : "Save browsing view"}</button>
        {viewId && <button type="button" disabled={!canSave} onClick={() => void save(true)}>Save as new view</button>}
        <button type="button" onClick={() => setShowSave(false)}>Cancel</button>
      </form>}
      <div className="signal-layout">
        {activePanel !== "closed" && <aside className="signal-inspector" aria-label="Signal inspector">
          {activePanel === "signals" ? <SignalPicker catalog={catalog} datasets={datasets} selected={selected} select={select} />
            : <ClockInspector datasets={datasets} initialId={selectedDataset} onSaved={changed} />}
        </aside>}
        <div className="explorer-canvas" aria-busy={plotting}>
          {data.axes.length > 1 && <p className="ws-notice">{data.axes.length} independent clocks. <button className="ws-link" onClick={() => setPanel("clocks")}>Align sources</button></p>}
          {!selected.length && <p className="ws-notice">Select signals in the inspector to plot them together.</p>}
          {selected.length > 0 && data.axes.map(axis => <ExplorerGroup key={axis.id} workspaceId={workspaceId}
            axis={axis} series={data.series.filter(s => s.signal.clock.axisId === axis.id)} datasets={datasets} jobs={jobs}
            window={windows[axis.id] || axis.window} displayMode={displayMode} updating={plotting}
            onWindow={w => update({ windows: { ...windows, [axis.id]: w } })} onAnalyze={onAnalyze} />)}
          {error && !data.axes.length && selected.length > 0 && <button onClick={retry}>Retry</button>}
        </div>
      </div>
    </>}
  </div>;
}


type PickerProps = { catalog: CatalogSignal[]; datasets: Dataset[]; selected: string[]; select: (ids: string[]) => void };

function SignalPicker({ catalog, datasets, selected, select }: PickerProps) {
  const [search, setSearch] = useState(""), [onlySelected, setOnlySelected] = useState(false);
  const visible = useMemo(() => {
    const groups = new Map<string, CatalogSignal[]>();
    for (const s of catalog) {
      if (onlySelected && !selected.includes(s.id) || !matches(s, search)) continue;
      if (!groups.has(s.datasetId)) groups.set(s.datasetId, []);
      groups.get(s.datasetId)!.push(s);
    }
    return groups;
  }, [catalog, search, onlySelected, selected]);
  const chosen = new Set(selected);
  return <>
    <div className="signal-search">
      <input type="search" aria-label="Search signals" placeholder="Find a signal or source" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="ws-inline ws-between">
        <label className="ws-inline"><input type="checkbox" checked={onlySelected} onChange={e => setOnlySelected(e.target.checked)} />Selected only</label>
        <button className="ws-link" disabled={!selected.length} onClick={() => { select([]); setOnlySelected(false); }}>Clear selection</button>
      </div>
    </div>
    <div className="signal-sources">
      {datasets.map(d => {
        const items = visible.get(d.id);
        if (!items) return null;
        const count = items.filter(s => chosen.has(s.id)).length;
        return <details className="signal-source" key={d.id} open={!!count || !!search || visible.size === 1}>
          <summary title={d.name}><span>{d.name}</span><small>{count} / {items.length}</small></summary>
          {items.map(s => <label key={s.id} title={[signalLabel(s), s.name, s.category, s.description].filter(Boolean).join(" · ")}>
            <input type="checkbox" checked={chosen.has(s.id)} aria-label={`Select ${s.datasetName} / ${s.name}`}
              onChange={() => select(chosen.has(s.id) ? selected.filter(id => id !== s.id) : [...selected, s.id])} />
            <span>{s.displayName || s.name}</span><small>{s.unit}</small>
          </label>)}
          {items.length > 1 && <button className="ws-link" onClick={() => {
            const ids = new Set(items.map(s => s.id));
            select(count === items.length ? selected.filter(id => !ids.has(id)) : Array.from(new Set([...selected, ...ids])));
          }}>{count === items.length ? "Remove" : "Select"} {search || onlySelected ? "matching" : "all"} signals</button>}
        </details>;
      })}
      {!visible.size && <p className="ws-muted">No matching signals.</p>}
    </div>
  </>;
}

function ClockInspector({ datasets, initialId, onSaved }: { datasets: Dataset[]; initialId?: string; onSaved: () => void }) {
  const [sourceId, setSourceId] = useState(initialId);
  const dataset = datasets.find(d => d.id === sourceId) || datasets[0];
  return <div className="clock-inspector">
    <label>Source clock<select value={dataset.id} onChange={e => setSourceId(e.target.value)}>
      {datasets.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
    </select></label>
    <TimeReferenceEditor key={dataset.id + JSON.stringify(dataset.metadata.clock)} dataset={dataset} datasets={datasets} onSaved={onSaved} />
    <p className="ws-muted">Absolute clocks share UTC. To align a relative clock, choose a reference and add an offset in seconds. The source keeps its original timestamps.</p>
  </div>;
}

function SignalCatalog({ catalog, datasets, selected, filters, setFilters, select, open, changed, inspect, workspaceId, transform }: PickerProps & {
  filters: typeof emptyFilters; setFilters: (filters: typeof emptyFilters) => void;
  open: (ids: string[]) => void; changed: () => void; inspect: (id: string) => void;
  workspaceId: string; transform: React.ReactNode;
}) {
  const [editing, setEditing] = useState<CatalogSignal>();
  const [advanced, setAdvanced] = useState(!!(filters.device || filters.category || filters.tag));
  const filtered = catalog.filter(s => (!filters.dataset || s.datasetId === filters.dataset) && matches(s, filters.search) &&
    (s.device || "").toLowerCase().includes(filters.device.toLowerCase()) && (s.category || "").toLowerCase().includes(filters.category.toLowerCase()) &&
    (s.tags || []).join(" ").toLowerCase().includes(filters.tag.toLowerCase()));
  const chosen = new Set(selected);
  const matched = new Set(filtered.map(s => s.id));
  const all = filtered.length > 0 && filtered.every(s => chosen.has(s.id));
  return <>
    <div className="signal-bar catalog-filter">
      <input type="search" aria-label="Search signals" placeholder="Search signals, devices or tags" value={filters.search}
        onChange={e => setFilters({ ...filters, search: e.target.value })} />
      <select aria-label="Source dataset" value={filters.dataset} onChange={e => setFilters({ ...filters, dataset: e.target.value })}>
        <option value="">All datasets</option>{datasets.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
      <button aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>Filters{filters.device || filters.category || filters.tag ? " •" : ""}</button>
      {Object.values(filters).some(Boolean) && <button className="ws-link" onClick={() => setFilters(emptyFilters)}>Reset</button>}
      <span className="signal-fill" />
      {transform}
      <button className="ws-primary" disabled={!selected.length} onClick={() => open(selected)}>Explore selected signals ({selected.length})</button>
    </div>
    {advanced && <div className="signal-bar">
      {(["device", "category", "tag"] as const).map(key => <label className="ws-inline" key={key}>Filter by {key}
        <input value={filters[key]} onChange={e => setFilters({ ...filters, [key]: e.target.value })} /></label>)}
    </div>}
    <div className="signal-layout signal-catalog-layout">
      {editing && <SignalEditor key={editing.id} signal={editing} catalog={catalog} onClose={() => setEditing(undefined)}
        onSaved={() => { setEditing(current => current?.id === editing.id ? undefined : current); changed(); }} />}
      <div>
        <div className="signal-bar catalog-count">
          <span>{filtered.length} matching signals</span>
          <span className="ws-muted">{selected.length} selected</span>
          {!!selected.length && <button className="ws-link" onClick={() => select([])}>Clear selection</button>}
        </div>
        <div className="ws-table-scroll catalog-scroll"><table className="signal-catalog">
          <thead><tr>
            <th><label className="ws-inline"><input type="checkbox" aria-label="Select matching signals" disabled={!filtered.length} checked={all}
              onChange={() => select(all ? selected.filter(id => !matched.has(id)) : [...new Set([...selected, ...matched])])} />Signal</label></th>
            <th>Source / clock</th><th>Device / category</th><th>Usable / missing</th><th>Actions</th>
          </tr></thead>
          <tbody>{filtered.map(s => <tr key={s.id} data-chosen={chosen.has(s.id)} data-editing={editing?.id === s.id}>
            <td><label className="ws-inline"><input type="checkbox" aria-label={`Select ${s.datasetName} / ${s.name}`} checked={chosen.has(s.id)}
              onChange={() => select(chosen.has(s.id) ? selected.filter(id => id !== s.id) : [...selected, s.id])} />
              <span><strong>{signalLabel(s)}</strong>{s.name !== s.displayName && <small>{s.name}</small>}</span></label></td>
            <td><button className="ws-link" aria-label={`Inspect quality of ${s.datasetName}`} onClick={() => inspect(s.datasetId)}>{s.datasetName}</button>
              <small>{s.source} · {axisLabel({ id: s.clock.axisId, label: s.clock.label, origin: null }, datasets)}</small></td>
            <td>{[s.device, s.category].filter(Boolean).join(" · ") || "—"}
              {s.logicalKey && <small>Key {s.logicalKey}</small>}{!!s.tags?.length && <small>{s.tags.join(" · ")}</small>}</td>
            <td>{s.quality.validCount.toLocaleString("en")} · <span className={s.quality.missing ? "signal-warning" : ""}>{number(s.quality.missingFraction * 100)}%</span>
              <small>{timeLabel(s.time, s.time.start)} → {timeLabel(s.time, s.time.end)}</small></td>
            <td><div className="signal-actions">
              <button className="ws-link" onClick={() => open([s.id])}>Open curve</button>
              <button aria-label={`Edit metadata for ${s.datasetName} / ${s.name}`} onClick={() => setEditing(s)}>Edit</button>
              {s.simulationId && <a className="ws-link" href={`#/workspaces/${workspaceId}/simulations/${s.simulationId}`}>Simulation</a>}
            </div></td>
          </tr>)}</tbody>
        </table></div>
        {!filtered.length && <p className="ws-notice">No signals match these filters.</p>}
      </div>
    </div>
  </>;
}

export function SignalEditor({ signal, catalog, onClose, onSaved }: { signal: CatalogSignal; catalog: CatalogSignal[]; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState({ displayName: signal.displayName || signal.name, unit: signal.unit || "", description: signal.description || "", category: signal.category || "", device: signal.device || "", logicalKey: signal.logicalKey || "" });
  const [tags, setTags] = useState(signal.tags?.join(", ") || ""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    form.current?.querySelector("input")?.focus();
    return () => previous?.focus({ preventScroll: true });
  }, []);
  async function save(e: FormEvent) { e.preventDefault(); setBusy(true); setError(""); try { await api(`/signals/${signal.id}`, { ...draft, tags: tags.split(",").map(t => t.trim()).filter(Boolean) }, "PATCH"); onSaved(); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  return <aside className="signal-inspector signal-editor" aria-label="Edit signal metadata">
    <form ref={form} onSubmit={save} className="incident-form" onKeyDown={e => { if (e.key === "Escape" && !busy) onClose(); }}>
      <div className="ws-inline ws-between"><h2>Edit signal metadata</h2><button type="button" aria-label="Close signal editor" onClick={onClose} disabled={busy}>×</button></div>
      <p className="ws-muted">{signal.datasetName} / {signal.name}<br />Signal ID {signal.id}</p>
    <div className="ws-form-grid">{([ ["displayName", "Display name"], ["unit", "Physical unit"], ["category", "Category"], ["device", "Device / subsystem"], ["logicalKey", "Logical measurement key"] ] as const).map(([key, label]) => <label key={key}>{tr(label)}<input  required={key === "displayName"} maxLength={160} value={draft[key]} list={key === "category" ? "signal-categories" : key === "logicalKey" ? "measurement-keys" : key === "device" ? "signal-devices" : undefined} onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></label>)}<label>Tags (comma separated)<input value={tags} onChange={e => setTags(e.target.value)} /></label></div>
    <datalist id="signal-categories">{categories.map(c => <option key={c} value={c}>{tr(c)}</option>)}</datalist><datalist id="measurement-keys">{[...new Set(catalog.map(s => s.logicalKey).filter(Boolean))].map(k => <option key={k}>{k}</option>)}</datalist><datalist id="signal-devices">{[...new Set(catalog.map(s => s.device).filter(Boolean))].map(k => <option key={k}>{k}</option>)}</datalist>
    <label>Description<textarea maxLength={4000} rows={3} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label><p className="ws-muted">Use one key to associate measurements across datasets. Change values with a unit transformation.</p>{errorText(error)}<button className="ws-primary" disabled={busy}>{busy ? "Saving…" : "Save signal metadata"}</button></form></aside>;
}

export function TimeReferenceEditor({ dataset, datasets, onSaved }: { dataset: Dataset; datasets: Dataset[]; onSaved: () => void }) {
  const clock = dataset.metadata.clock;
  const [draft, setDraft] = useState<TimeReference>(clock?.reference || { mode: "independent", offsetSeconds: 0 });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save(e: FormEvent) { e.preventDefault(); setBusy(true); setError(""); try { await api(`/datasets/${dataset.id}/time-reference`, draft, "PATCH"); onSaved(); } catch (e) { setError(message(e)); } finally { setBusy(false); } }
  return <form className="time-reference" onSubmit={save} aria-label={tr("Time reference for {0}", {0: dataset.name})}><h3>{dataset.name}</h3><p className="ws-muted">Source · {tr(dataset.metadata.time.kind)} · {timeLabel(dataset.metadata.time, dataset.metadata.time.start)} → {timeLabel(dataset.metadata.time, dataset.metadata.time.end)}<br />Clock · {clock ? axisLabel({id:clock.axisId,label:clock.label,origin:null},datasets) : dataset.name}{" "}· offset{" "}{number(clock?.offset || 0)} s</p>
    {dataset.metadata.transformation ? <p className="ws-saved">Frozen transformation clock · edit the transformation to generate a new dataset.</p> : dataset.metadata.time.origin ? <p className="ws-saved">Absolute source clock · UTC origin{" "}{dataset.metadata.time.origin}</p> : <><div className="ws-form-grid"><label>Time relationship<select value={draft.mode} onChange={e => setDraft({ ...draft, mode: e.target.value as TimeReference["mode"] })}><option value="independent">Independent relative clock</option><option value="reference">Reference another dataset</option><option value="utc">Set UTC origin for source zero</option></select></label>
      {draft.mode === "reference" && <label>Reference dataset<select required value={draft.referenceDatasetId || ""} onChange={e => setDraft({ ...draft, referenceDatasetId: e.target.value })}><option value="">Choose a reference</option>{datasets.filter(d => d.id !== dataset.id).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
      {draft.mode === "utc" && <label>Source zero (ISO date/time with timezone)<input required value={draft.utcOrigin || ""} placeholder="2026-10-24T08:00:00+08:00" onChange={e => setDraft({ ...draft, utcOrigin: e.target.value })} /></label>}
      {draft.mode !== "independent" && <label>Offset added to source seconds<input type="number" step="any" required value={draft.offsetSeconds || 0} onChange={e => setDraft({ ...draft, offsetSeconds: Number(e.target.value) })} /></label>}</div>{errorText(error)}<button className="ws-outlined" disabled={busy}>Save time relationship</button></>}
  </form>;
}


export function QualityExplorer({ dataset, open }: { dataset: Dataset; open: (signals: string[], start: number, end: number) => void }) {
  const quality = dataset.metadata.quality;
  const [all, setAll] = useState(false);
  if (!quality) return <p className="ws-notice">Quality metadata is loading.</p>;
  const signals = dataset.metadata.columns, axis = dataset.metadata.time;
  const ids = signals.map(s => s.id!).filter(Boolean);
  const issues = [...quality.gaps.map(g => ({ kind: "Sampling gap", start: g.start, end: g.end, detail: tr("{0} s without recorded samples", {0: number(g.duration)}), ids })),
    ...signals.flatMap(s => quality.signals[s.name].missingSpans.map(span => ({ kind: "Missing measurement", start: span.start, end: span.end, detail: tr("{0} · {1} samples", {0: signalLabel(s), 1: span.count}), ids: [s.id!] }))),
    ...quality.duplicates.map(d => ({ kind: "Duplicate timestamp", start: d.time, end: d.time, detail: tr("{0} rows at this time", {0: d.count}), ids })),
    ...quality.invalidTimes.map(i => ({ kind: "Invalid timestamp", start: i.nearbyTime ?? quality.start, end: i.nearbyTime ?? quality.start, detail: tr("CSV row {0} · {1} · near the preceding valid time", {0: i.row, 1: i.raw}), ids }))].sort((a, b) => a.start - b.start);
  function position({ start, end }: { start: number; end: number }) {
    const span = quality!.end - quality!.start || 1;
    return { left: `${100 * (start - quality!.start) / span}%`, width: `${100 * (end - start) / span}%` };
  }
  return <section className="quality-explorer" aria-label="Dataset quality overview">
    <div className="ws-stats">
      <div><strong>{quality.totalCount.toLocaleString("en")}</strong><span>Rows · {quality.timedCount.toLocaleString("en")} valid timestamps</span></div>
      <div><strong>{qualityNumber(quality.typicalInterval)} s</strong><span>Median sampling interval</span></div>
      <div><strong>{quality.gapCount}</strong><span>Sampling gaps · {quality.irregularCount} irregular steps</span></div>
      <div><strong>{quality.invalidTimeCount} / {quality.duplicateCount}</strong><span>Invalid / duplicate timestamps</span></div>
    </div>
    <div className="quality-heading">
      <h2>Quality over time</h2>
      <span><i className="quality-samples" />Sample spans</span>
      <span><i className="quality-missing" />Missing values</span>
      <span><i className="quality-gap" />Sampling gaps</span>
      <button className="ws-link" onClick={() => document.getElementById("quality-issues")?.focus()}>{issues.length} issues</button>
    </div>
    <div className="ws-table-scroll quality-table"><table>
      <thead><tr><th>Signal</th>
        <th><div className="quality-clock"><span>{timeLabel(axis, quality.start)}</span><span>{timeLabel(axis, quality.end)}</span></div></th>
        <th>Usable / total</th><th>Missing / ratio</th><th>Min / max</th><th>Mean / std</th><th>Spans</th>
      </tr></thead>
      <tbody>{signals.map(s => {
        const q = quality.signals[s.name];
        return <tr key={s.name}>
          <td><button className="ws-link" onClick={() => open([s.id!], quality.start, quality.end)}>{signalLabel(s)}</button></td>
          <td><div className="quality-strip" role="group" aria-label={`Data quality time distribution for ${signalLabel(s)}`}>
            {q.availableSpans.map((span, i) => <span className="quality-samples" style={position(span)} key={i}
              title={`${span.count} samples · ${timeLabel(axis, span.start)} → ${timeLabel(axis, span.end)}`} />)}
            {[...quality.gaps.map(g => ({ ...g, kind: "Sampling gap" })),
              ...q.missingSpans.map(g => ({ ...g, kind: "Missing measurement" }))].map((span, i) =>
                <button className={span.kind === "Sampling gap" ? "quality-gap" : "quality-missing"} key={i} style={position(span)}
                  aria-label={`${span.kind} · ${s.name} · ${span.start} to ${span.end}`}
                  title={`${span.kind} · ${timeLabel(axis, span.start)} → ${timeLabel(axis, span.end)}`}
                  onClick={() => open([s.id!], span.start, span.end)} />)}
          </div></td>
          <td>{q.validCount} / {q.totalCount}{q.invalidTimeMeasurements > 0 && <small>Invalid times · {q.invalidTimeMeasurements}</small>}</td>
          <td className={q.missing > 0 ? "signal-warning" : ""}>{q.missing} / {number(q.missingFraction * 100)}%</td>
          <td>{qualityNumber(q.min)} / {qualityNumber(q.max)}</td><td>{qualityNumber(q.mean)} / {qualityNumber(q.std)}</td>
          <td><details><summary title="Inspect spans">{q.availableSpans.length}</summary>
            {q.availableSpans.map((span, i) => <button className="quality-span ws-link" key={i} onClick={() => open([s.id!], span.start, span.end)}>
              {timeLabel(axis, span.start)} → {timeLabel(axis, span.end)} · {span.count} samples</button>)}
          </details></td>
        </tr>;
      })}</tbody>
    </table></div>
    <p className="ws-muted">A gap exceeds five median intervals ({qualityNumber(quality.gapThreshold)} s). Other steps that differ by more than 5% count as irregular. Spans group recorded samples.</p>
    <h2 id="quality-issues" tabIndex={-1}>Timestamp and measurement issues · {issues.length}</h2>
    {issues.length ? <div className="quality-issues">
      {(all ? issues : issues.slice(0, 30)).map((issue, i) => <button key={i} className="quality-issue" onClick={() => open(issue.ids, issue.start, issue.end)}>
        <strong>{issue.kind}</strong><span>{timeLabel(axis, issue.start)} → {timeLabel(axis, issue.end)}</span>
        <span>{issue.detail}</span><span className="ws-link">Inspect curve</span>
      </button>)}
      {issues.length > 30 && <button onClick={() => setAll(!all)}>{all ? "Show first 30 issues" : `Show all ${issues.length} issues`}</button>}
    </div> : <p className="ws-muted">Complete measurements and valid, unique timestamps. No sampling gaps detected.</p>}
  </section>;
}


export function ExplorerGroup({ workspaceId, axis, series, datasets, jobs, window: windowValue, displayMode, onWindow, onAnalyze, updating }: {
  workspaceId: string; axis: ExplorerAxis; series: ExplorerSeries[]; datasets: Dataset[]; jobs: Job[];
  window: ExplorerWindow; displayMode: Selection["displayMode"]; updating: boolean;
  onWindow: (window: ExplorerWindow) => void; onAnalyze: Props["onAnalyze"];
}) {
  const [sourceId, setSourceId] = useState(series[0]?.signal.datasetId || ""), [linking, setLinking] = useState(false);
  const [showWindow, setShowWindow] = useState(false), [hover, setHover] = useState<number | null>(null);
  const sourceIds = [...new Set(series.map(s => s.signal.datasetId))];
  const dataset = datasets.find(d => d.id === sourceId && sourceIds.includes(d.id)) || datasets.find(d => d.id === sourceIds[0]);
  const clock = axisLabel(axis, datasets);
  const { start, end, at } = windowValue;
  const tracks = useMemo(() => {
    const groups = new Map<string, ExplorerSeries[]>();
    for (const s of series) {
      const { unit, category, id } = s.signal;
      const key = displayMode === "overlay" && unit?.trim() && category?.trim() ? `${unit}\0${category}` : id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(s);
    }
    const color = (s: ExplorerSeries) => colors[series.indexOf(s) % colors.length];
    const title = (s: ExplorerSeries) => signalLabel(s.signal) + (sourceIds.length > 1 ? ` · ${s.signal.datasetName}` : "");
    return [...groups.entries()].map(([key, items]) => {
      const [first, ...others] = items.filter(s => s.times.length);
      if (!first) return <p className="ws-notice" key={key}>{items.map(title).join(", ")} · No samples in this window.</p>;
      return <Plot key={key} title={items.map(title).join(" / ")} times={first.times} values={first.values}
        segmentIds={first.segmentIds} color={color(first)} axis={axisTime(axis)} showIsolatedPoints
        hideReadout={items.some(s => s.displayRows < s.sourceRows)}
        overlays={others.map(s => ({ times: s.times, values: s.values, segmentIds: s.segmentIds, title: title(s), color: color(s) }))}
        gaps={items.flatMap(s => (datasets.find(d => d.id === s.signal.datasetId)?.metadata.quality?.gaps ?? [])
          .map(g => ({ start: g.start + s.signal.clock.offset, end: g.end + s.signal.clock.offset })))} />;
    });
  }, [series, datasets, axis, displayMode]);
  const nativeRange: [number, number] | undefined = dataset && [
    Math.max(dataset.metadata.time.start, start - datasetClock(dataset).offset),
    Math.min(dataset.metadata.time.end, end - datasetClock(dataset).offset),
  ];
  const available = !updating && nativeRange && nativeRange[0] <= nativeRange[1];
  const chosen = series.filter(s => s.signal.datasetId === dataset?.id).map(s => s.signal.name);
  const analyses = jobs.filter(j => j.dataset_id === dataset?.id && nativeRange &&
    j.config.analysisRange[1] >= nativeRange[0] && j.config.analysisRange[0] <= nativeRange[1]);
  return <section className="explorer-group" aria-label={`Explorer clock ${clock}`} style={{ "--lane-count": tracks.length } as React.CSSProperties}>
    <div className="signal-bar explorer-workflow">
      <h2 title={clock}>{clock}</h2>
      <span className="signal-fill" />
      {dataset && <>
        {(sourceIds.length > 1 || clock !== dataset.name) && <select aria-label="Continue with source" value={dataset.id}
          onChange={e => setSourceId(e.target.value)}>
          {sourceIds.map(id => <option key={id} value={id}>{datasets.find(d => d.id === id)?.name}</option>)}</select>}
        <button disabled={!available} onClick={() => setLinking(true)} title="Create an incident from the selected window">Create incident</button>
        <button className="ws-primary" disabled={!available}
          onClick={() => nativeRange && onAnalyze(dataset.id, chosen, nativeRange)}>Analyze window</button>
      </>}
    </div>
    {showWindow && <ObservationWindow key={`${start}:${end}`} axis={axis} value={windowValue} apply={onWindow} />}
    <Timeline start={axis.start} end={axis.end} axis={axisTime(axis)} storageKey={`explorer.${workspaceId}.${axis.id}`}
      range={[start, end]} onRangeChange={([a, b]) => onWindow({ start: a, end: b, at: Math.max(a, Math.min(b, at)) })}
      selectedTime={at} onSelectTime={time => onWindow({ start, end, at: time })} onHoverTime={setHover}
      controls={<button aria-expanded={showWindow} onClick={() => setShowWindow(!showWindow)}>Window…</button>}>
      {tracks}
    </Timeline>
    <CursorReadout workspaceId={workspaceId} axis={axis} series={series} at={hover ?? at} />
    {(analyses.length > 0 || dataset?.metadata.model) && <div className="signal-bar">
      {dataset?.metadata.model && <a className="ws-link" href={`#/workspaces/${workspaceId}/simulations/${dataset.metadata.model.simulationId}`}>Open simulation</a>}
      {analyses.map(j => <a className="ws-link" key={j.id} href={withPlantRun(`#/workspaces/${workspaceId}/analysis/${j.id}`)}>Analysis · {j.name}</a>)}
    </div>}
    {linking && dataset && nativeRange && <IncidentLinkDialog workspaceId={workspaceId} source={{ kind: "dataset", datasetId: dataset.id }}
      draft={{ title: `${dataset.name} · signal investigation`, start: nativeRange[0], end: nativeRange[1], origin: dataset.metadata.time.origin,
        description: `Source · ${dataset.name}\nSignals · ${series.filter(s => s.signal.datasetId === dataset.id).map(s => signalLabel(s.signal)).join(", ")}\nObservation · ${timeLabel(axisTime(axis), start)} → ${timeLabel(axisTime(axis), end)}` }}
      onClose={() => setLinking(false)} />}
  </section>;
}

function ObservationWindow({ axis, value, apply }: { axis: ExplorerAxis; value: ExplorerWindow; apply: (value: ExplorerWindow) => void }) {
  const relative = axis.origin ? axis.start : 0;
  const [start, setStart] = useState(String(value.start - relative)), [end, setEnd] = useState(String(value.end - relative));
  const duration = value.end - value.start;
  function setCursor(offset: number) {
    if (Number.isFinite(offset) && offset >= 0 && offset <= duration) apply({ ...value, at: value.start + offset });
  }
  return <form className="observation-window" onSubmit={e => {
    e.preventDefault();
    const a = Number(start) + relative, b = Number(end) + relative;
    if (Number.isFinite(a) && Number.isFinite(b) && a <= b) apply({ start: a, end: b, at: Math.max(a, Math.min(b, value.at)) });
  }}>
    {axis.origin && <p className="ws-muted">Times in seconds from {timeLabel(axisTime(axis), axis.start)}</p>}
    <div className="signal-bar">
      <label>Window start (s)<input required type="number" step="any" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>Window end (s)<input required type="number" step="any" min={start} value={end} onChange={e => setEnd(e.target.value)} /></label>
      <button>Apply window</button>
      <label>Cursor offset (s)<input type="number" step="any" min={0} max={duration} value={value.at - value.start}
        onChange={e => setCursor(e.target.valueAsNumber)} /></label>
      <label>Observation cursor<input type="range" min={0} max={duration} step="any" value={value.at - value.start}
        onChange={e => setCursor(e.target.valueAsNumber)} /></label>
    </div>
  </form>;
}

export function CursorReadout({ workspaceId, axis, series, at }: { workspaceId: string; axis: ExplorerAxis; series: ExplorerSeries[]; at: number }) {
  const [reading, setReading] = useState<{ at: number; ids: string; samples: ExplorerSample[] }>(), [error, setError] = useState("");
  const ids = JSON.stringify(series.map(s => s.signal.id));
  useEffect(() => {
    if (reading?.at === at && reading.ids === ids) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api<{ samples: ExplorerSample[] }>(`/workspaces/${workspaceId}/cursor`, { signalIds: JSON.parse(ids), at, axisId: axis.id }, "POST", controller.signal)
        .then(d => { if (!controller.signal.aborted) { setReading({ at, ids, samples: d.samples }); setError(""); } })
        .catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    }, 75);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [workspaceId, axis.id, at, ids]);
  const statuses = { gap: "Sampling gap", outside: "Outside coverage", missing: "Missing measurement", measured: "Measured", processed: "Processed" };
  const pending = reading?.at !== at || reading.ids !== ids;
  return <div className="cursor-readout" aria-label="Original measurement values">
    <div className="cursor-summary">
      <h3>Measurements at cursor</h3>
      <span>{reading && timeLabel(axisTime(axis), reading.at)}</span>
      <span className="ws-muted">{pending ? "Reading…" : "Nearest source samples"}</span>
    </div>
    {errorText(error)}
    <div className="ws-table-scroll" aria-busy={pending}><table>
      <thead><tr><th>Signal</th><th>Value</th><th>Sample time</th><th>Status</th><th>Source</th><th>Samples</th></tr></thead>
      <tbody>{series.map((s, i) => {
        const sample = reading?.samples.find(v => v.signalId === s.signal.id);
        const valid = sample && sample.status !== "outside" && sample.status !== "gap";
        return <tr key={s.signal.id}>
          <td><i style={{ background: colors[i % colors.length] }} />{signalLabel(s.signal)}</td>
          <td><strong>{sample?.value == null ? "—" : String(sample.value)}</strong></td>
          <td>{valid ? <details><summary>{timeLabel(axisTime(axis), sample.time)}</summary>
            <small>Native {number(sample.nativeTime)} s · Δ {number(sample.deltaSeconds)} s · index {sample.sourceIndex}</small>
          </details> : "—"}</td>
          <td>{sample ? statuses[sample.status] : "—"}{sample?.status === "processed" && <small>{sample.provenance}</small>}
            {valid && sample.duplicateCount > 1 && <small>First of {sample.duplicateCount} rows at this time</small>}</td>
          <td>{s.signal.datasetName}</td>
          <td>{s.sourceRows.toLocaleString("en")}</td>
        </tr>;
      })}</tbody>
    </table></div>
    {series.some(s => s.displayRows < s.sourceRows) && <p className="ws-muted">Tracks show extrema and missing-data boundaries. Cursor values use full-resolution measurements.</p>}
  </div>;
}
