import { errorMessage, t as tr } from "../lib/text";
import { Activity, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { analysisPath, api, go, message, withPlantRun } from "./api";
import { Plot, SignalPlots, Timeline } from "./Charts";
import { ResultView } from "./monitoring/Results";
import { AlgorithmControls } from "./monitoring/AlgorithmControls";
import { AnalysisComparison } from "./monitoring/AnalysisComparison";
import { IncidentsPage } from "./investigation/Incidents";
import { ReplayWorkspace } from "./monitoring/ReplayWorkspace";
import { SignalWorkspace } from "./data/SignalWorkspace";
import { TransformationWorkspace, TransformationLineage } from "./data/TransformationWorkspace";
import { TEPWorkspace, ExternalProvenance } from "./investigation/TEPWorkspace";
import { ExperimentWorkspace } from "./investigation/ExperimentWorkspace";
import { PlantWorkspace } from "./investigation/PlantWorkspace";
import { SensorHealthWorkspace } from "./monitoring/SensorHealthWorkspace";
import { EstimationProvenance } from "./modeling/EstimationProvenance";
import { LiveWorkspace } from "./data/LiveWorkspace";
const AlarmWorkspace = lazy(() => import("./monitoring/AlarmWorkspace").then(m => ({ default: m.AlarmWorkspace })));
const ExperimentDesign = lazy(() => import("./modeling/ExperimentDesign").then(m => ({ default: m.ExperimentDesign })));
const ModelWorkspace = lazy(() => import("./modeling/ModelWorkspace").then(m => ({ default: m.ModelWorkspace })));
const ControlWorkspace = lazy(() => import("./modeling/ControlWorkspace").then(m => ({ default: m.ControlWorkspace })));
const CalibrationWorkspace = lazy(() => import("./modeling/CalibrationWorkspace").then(m => ({ default: m.CalibrationWorkspace })));
const EstimationWorkspace = lazy(() => import("./modeling/EstimationWorkspace").then(m => ({ default: m.EstimationWorkspace })));
const RegimeWorkspace = lazy(() => import("./monitoring/RegimeWorkspace").then(m => ({ default: m.RegimeWorkspace })));
const PrognosticWorkspace = lazy(() => import("./reliability/PrognosticWorkspace").then(m => ({ default: m.PrognosticWorkspace })));
const SafetyWorkspace = lazy(() => import("./reliability/SafetyWorkspace").then(m => ({ default: m.SafetyWorkspace })));
const ResilienceWorkspace = lazy(() => import("./reliability/ResilienceWorkspace").then(m => ({ default: m.ResilienceWorkspace })));
const SensorPlacementWorkspace = lazy(() => import("./modeling/SensorPlacementWorkspace").then(m => ({ default: m.SensorPlacementWorkspace })));
const ReachabilityWorkspace = lazy(() => import("./reliability/ReachabilityWorkspace").then(m => ({ default: m.ReachabilityWorkspace })));
import { dateLabel, number, signalLabel, suggestedWindows, timeLabel, type AnalysisResult, type Config, type Dataset, type Job, type Metadata, type Series, type Signal, type Workspace } from "./types";
import { Icon, recall, remember, Workbench } from "./Navigation";
import { WorkspaceHome } from "./WorkspaceHome";
import "./workspace.css";

function ErrorText({ error }: { error: string }) {
  return error ? <p className="ws-error" role="alert">{errorMessage(error)}</p> : null; }
function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="ws-empty"><Icon name="datasets" size={32}/><h2>{title}</h2><p>{children}</p></div>; }
function Stats({ metadata }: { metadata: Metadata }) {
  return <div className="ws-stats"><div><strong>{metadata.rowCount.toLocaleString("en")}</strong><span>samples</span></div><div><strong>{metadata.columns.length}</strong><span>numeric {metadata.columns.length === 1 ? "signal" : "signals"}</span></div><div><strong>{metadata.missingCount.toLocaleString("en")}</strong><span>missing {metadata.missingCount === 1 ? "value" : "values"}</span></div><div><strong>{number(metadata.time.end - metadata.time.start)} s</strong><span>duration</span></div></div>;
}

function SignalPicker({ columns, selected, onChange, title = "Analysis signals" }: { columns: Signal[]; selected: string[]; onChange: (signals: string[]) => void; title?: string }) {
  const [search, setSearch] = useState("");
  const matches = columns.filter(c => [c.name, c.displayName, c.unit, c.device].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  return <fieldset className="ws-signal-picker"><legend>{title} <span className="ws-muted">{selected.length} / {columns.length}</span></legend>
    {columns.length > 1 && <div className="ws-inline"><input type="search" aria-label={tr("Filter {0}", {0: title.toLowerCase()})} placeholder={"Filter signals…"} value={search} onChange={e => setSearch(e.target.value)} /><button type="button" onClick={() => onChange([...new Set([...selected, ...matches.map(c => c.name)])])}>{search ? "Select matches" : "Select all"}</button><button type="button" onClick={() => onChange([])}>Clear</button></div>}
    <div className="ws-signal-list">{matches.map(c => <label key={c.name}><input type="checkbox" checked={selected.includes(c.name)} onChange={e => onChange(e.target.checked ? [...selected, c.name] : selected.filter(s => s !== c.name))} /><span>{signalLabel(c)}</span>{c.missing > 0 && <small>{c.missing}{" "}missing</small>}</label>)}</div>
  </fieldset>;
}

export function ImportDataset({ workspaceId, onImport }: { workspaceId: string; onImport: (dataset: Dataset, open: boolean, analyze: boolean) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const fileVersion = useRef(0);
  const [csv, setCsv] = useState(""), [filename, setFilename] = useState(""), [name, setName] = useState("");
  const [plantName, setPlantName] = useState("");
  const [timeColumn, setTimeColumn] = useState("__auto"), [timeKind, setTimeKind] = useState("auto"), [timeUnit, setTimeUnit] = useState("seconds"), [interval, setInterval] = useState("1");
  const [timezone, setTimezone] = useState("UTC");
  const [preview, setPreview] = useState<{ metadata: Metadata; series: Series } | null>(null), [columns, setColumns] = useState<string[]>([]);
  const [error, setError] = useState(""), [loading, setLoading] = useState(false), [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const options = { ...(timeColumn === "__auto" ? {} : { timeColumn: timeColumn === "__generated" ? null : timeColumn }), timeKind, timeUnit, timezone, sampleInterval: Number(interval) };
  const optionKey = JSON.stringify(options);
  useEffect(() => {
    setPreview(null);
    if (!csv) return;
    setError("");
    const controller = new AbortController(); setLoading(true);
    const timer = setTimeout(() => {
      api<{ metadata: Metadata; series: Series }>("/datasets/preview", { csv, ...JSON.parse(optionKey) }, "POST", controller.signal)
        .then(data => { if (!controller.signal.aborted) { setPreview(data); setColumns(data.metadata.sourceColumns); } })
        .catch(e => { if (!controller.signal.aborted) setError(message(e)); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 120);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [csv, optionKey]);
  async function chooseFile(file?: File) {
    if (!file) return;
    const version = ++fileVersion.current;
    setFilename(file.name); setName(file.name); setColumns([]); setCsv(""); setError(""); setTimeColumn("__auto"); setTimeKind("auto"); setTimeUnit("seconds"); setTimezone("UTC");
    try {
      const data = await file.arrayBuffer();
      if (version !== fileVersion.current) return;
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(data); }
      catch { text = new TextDecoder("gb18030").decode(data); }
      if (!text.trim()) throw new Error("Choose a nonempty CSV file.");
      setCsv(text);
    } catch (e) { if (version === fileVersion.current) setError(message(e)); }
  }
  async function save(e: FormEvent) {
    e.preventDefault(); setSaving(true); setError("");
    const route = window.location.hash;
    const analyze = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "analyze";
    try {
      const dataset = await api<Dataset>(`/workspaces/${workspaceId}/datasets`, { csv, filename, name, plantName, ...options });
      onImport(dataset, window.location.hash === route, analyze);
    }
    catch (e) { setError(message(e)); } finally { setSaving(false); }
  }
  return <form className="ws-import ws-panel" onSubmit={save}>
    <div className="ws-section-heading"><h2>Import measurements</h2>
      {csv && <div className="ws-inline">
        <button disabled={!preview || loading || saving || !name.trim()}>Import and save dataset</button>
        <button className="ws-primary" value="analyze" disabled={!preview || loading || saving || !name.trim()}>{saving ? "Saving…" : "Import and configure analysis"}</button>
      </div>}
    </div>
    <div className="ws-file" data-dragging={dragging}
      onDragOver={e => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); if (!saving) void chooseFile(e.dataTransfer.files[0]); }}><input ref={fileInput} aria-label={"Choose CSV file"} type="file" hidden accept=".csv,.tsv,.txt,text/csv" onChange={e => void chooseFile(e.target.files?.[0])} />
      <div className="ws-inline"><button type="button" disabled={saving} className="ws-file-button" onClick={() => fileInput.current?.click()} aria-describedby="csv-filename csv-help"><Icon name="import"/>Choose file</button><span id="csv-filename" className="ws-file-name" aria-live="polite">{filename || "No file selected"}</span></div>
      <span id="csv-help">Drop a CSV or TSV with named numeric columns here</span>
    </div>
    {csv && <>
      <div className="ws-form-grid ws-three"><label>Dataset name<input value={name} onChange={e => setName(e.target.value)} required maxLength={160} /></label><label>Recorded plant (optional)<input value={plantName} onChange={e => setPlantName(e.target.value)} maxLength={160} /></label><label>Time axis<select value={timeColumn} onChange={e => setTimeColumn(e.target.value)}><option value="__auto">Auto-detect time column</option><option value="__generated">Generate from sampling interval</option>{columns.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
        {timeColumn === "__generated" ? <label>Sampling interval (seconds)<input type="number" min="0.000001" step="any" value={interval} onChange={e => setInterval(e.target.value)} required /></label> : <><label>Time format<select value={timeKind} onChange={e => setTimeKind(e.target.value)}><option value="auto">Auto · numeric or date/time</option><option value="numeric">Relative numeric time</option><option value="datetime">ISO date / timestamp</option><option value="unix">Unix epoch time</option></select></label><label>Numeric time unit<select value={timeUnit} onChange={e => setTimeUnit(e.target.value)}>{["seconds", "milliseconds", "minutes", "hours"].map(v => <option key={v}>{v}</option>)}</select></label>{(timeKind === "auto" || timeKind === "datetime") && <label>Timezone for dates without timezone<input value={timezone} onChange={e => setTimezone(e.target.value)} placeholder={"UTC or Asia/Shanghai"} /></label>}</>}
      </div>
      {loading && <p role="status">Parsing and previewing CSV…</p>}
      {preview && <><Stats metadata={preview.metadata} /><p className="ws-muted">Time interpretation:{" "}{tr(preview.metadata.time.kind)} · {preview.metadata.time.sourceUnit || preview.metadata.time.naiveTimezone || "seconds"} · {preview.metadata.time.column || "generated"} · {timeLabel(preview.metadata.time, preview.metadata.time.start)} → {timeLabel(preview.metadata.time, preview.metadata.time.end)}</p><p className="ws-muted">Numeric time is relative unless you explicitly choose Unix epoch time. Relative sources are independent until a time relationship is saved.</p>
        {preview.metadata.notes.map(note => <p key={note} className="ws-notice">{note}</p>)}
        <details><summary>Inspect columns and sample rows</summary><div className="ws-table-scroll"><table><thead><tr><th>Signal</th><th>Minimum</th><th>Maximum</th><th>Missing</th></tr></thead><tbody>{preview.metadata.columns.map(c => <tr key={c.name}><td>{c.name}</td><td>{c.min == null ? "—" : number(c.min)}</td><td>{c.max == null ? "—" : number(c.max)}</td><td>{c.missing}</td></tr>)}</tbody></table><table><thead><tr><th>Time (s)</th>{Object.keys(preview.series.values).map(s => <th key={s}>{s}</th>)}</tr></thead><tbody>{preview.series.times.slice(0, 5).map((t, i) => <tr key={i}><td>{number(t)}</td>{Object.keys(preview.series.values).map(s => <td key={s}>{preview.series.values[s][i] == null ? "missing" : number(preview.series.values[s][i]!)}</td>)}</tr>)}</tbody></table></div>{preview.metadata.ignoredColumns.length > 0 && <p className="ws-muted">Non-numeric columns:{" "}{preview.metadata.ignoredColumns.join(", ")}</p>}</details>
        <Plot times={preview.series.times} values={Object.values(preview.series.values)[0]} title={preview.metadata.columns[0].name} axis={preview.metadata.time} />
      </>}
      <ErrorText error={error} />
    </>}
    {!csv && <ErrorText error={error} />}
  </form>;
}

function DatasetPage({ workspaceId, datasets, onImport, selected, setSelected, preferences, setPreferences, datasetId, range, search }: {
  workspaceId: string; datasets: Dataset[]; onImport: (dataset: Dataset, open: boolean, analyze: boolean) => void; selected: string; setSelected: (id: string) => void;
  preferences: Record<string, string[]>; setPreferences: (id: string, signals: string[]) => void; datasetId?: string; range?: [number, number]; search: string;
}) {
  const [importing, setImporting] = useState(false);
  const [viewport, setViewport] = useState<[number, number]>();
  const [signalOverride, setSignalOverride] = useState<string[]>();
  const dataset = datasets.find(d => d.id === (datasetId || selected)) || (datasetId ? undefined : datasets[0]);
  if (datasetId && !dataset) return <p role="alert">This dataset is unavailable in this workspace. <a className="ws-link" href={`#/workspaces/${workspaceId}/datasets`}>View saved datasets</a></p>;
  const incoming = new URLSearchParams(search);
  const routeSignals = incoming.getAll("signal");
  const chosen = dataset ? signalOverride ?? (routeSignals.length ? routeSignals.filter(signal => dataset.metadata.columns.some(column => column.name === signal)) :
    preferences[dataset.id] ?? dataset.metadata.columns.slice(0, 4).map(column => column.name)) : [];
  const query = new URLSearchParams(incoming);
  const window = viewport ?? range;
  if (dataset && window && window[0] > dataset.metadata.time.start) {
    query.set("start", String(window[0])); query.set("end", String(window[1]));
  }
  if (dataset) query.set("dataset", dataset.id);
  query.delete("signal");
  chosen.forEach(signal => query.append("signal", signal));
  return <>
    <div className="measurement-tools">
      {dataset ? <select aria-label="Saved dataset" value={dataset.id} onChange={e => setSelected(e.target.value)}>
        {datasets.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select> : <h1>Process measurements</h1>}
      {!!datasets.length && <button onClick={() => setImporting(!importing)}><Icon name="import"/>{importing ? "Close import" : "Import CSV or TSV"}</button>}
      <a className="ws-link" href={`#/workspaces/${workspaceId}/tep`}>TE histories</a>
      <a className="ws-link" href={`#/workspaces/${workspaceId}/plants`}>Plants and runs</a>
      {dataset && !importing && <>
        <a className="ws-outlined" href={`#/workspaces/${workspaceId}/explorer/${dataset.metadata.columns.filter(c => chosen.includes(c.name)).map(c => c.id).filter(Boolean).join(",")}?${query}`}>Open Signal Explorer</a>
        <button className="ws-primary" onClick={() => { setPreferences(dataset.id, chosen); go(`workspaces/${workspaceId}/analysis?${query}`); }} disabled={!chosen.length}>
          Configure analysis{window && window[0] > dataset.metadata.time.start ? " in view" : ""}</button>
      </>}
    </div>
    {(importing || datasets.length === 0) && <ImportDataset workspaceId={workspaceId} onImport={(d, open, analyze) => { onImport(d, open, analyze); setImporting(false); }} />}
    {dataset && !importing && <section className="ws-measurement">
      <Stats metadata={dataset.metadata} />
      <div className="ws-split">
        <div>
          <SignalPlots dataset={dataset} signals={chosen} range={range} onRangeChange={setViewport}/>
          <p className="ws-muted">{timeLabel(dataset.metadata.time, dataset.metadata.time.start)} → {timeLabel(dataset.metadata.time, dataset.metadata.time.end)}</p>
          {range && <p className="ws-muted">Plot window {timeLabel(dataset.metadata.time, range[0])} to {timeLabel(dataset.metadata.time, range[1])}</p>}
          {viewport && viewport[0] === dataset.metadata.time.start && viewport[1] < dataset.metadata.time.end &&
            <p className="ws-muted">Include an earlier normal baseline by zooming in to a later start time.</p>}
        </div>
        <aside className="ws-inspector">
          <SignalPicker columns={dataset.metadata.columns} selected={chosen} onChange={signals => { setSignalOverride(signals); setPreferences(dataset.id, signals); }} title="Signals to plot and analyze" />
          <div className="ws-inline">
            <a className="ws-link" href={`#/workspaces/${workspaceId}/quality?${query}`}>Data quality</a>
            <a className="ws-link" href={`#/workspaces/${workspaceId}/signals?${query}`}>Signal catalog</a>
            <a className="ws-link" href={`/api/datasets/${dataset.id}/series.csv`}>Download CSV</a>
            {dataset.metadata.processRun && <a className="ws-link" href={`/api/datasets/${dataset.id}/series.npz`}>Download numerical trace</a>}
          </div>
        </aside>
      </div>
        {dataset.metadata.processRun && <p>{dataset.metadata.processRun.plant} · {dataset.metadata.processRun.type} · {dataset.metadata.processRun.role} · <a className="ws-link" href={`#/workspaces/${workspaceId}/plants${dataset.metadata.processRun.operationId ? "/" + dataset.metadata.processRun.operationId : ""}`}>Open plant run ↗</a></p>}
        {dataset.metadata.processIdentity && <p>Recorded plant · {dataset.metadata.processIdentity.name}</p>}
        <TransformationLineage dataset={dataset} /><ExternalProvenance dataset={dataset} /><EstimationProvenance dataset={dataset} />
        {dataset.metadata.model?.control && <a className="ws-link" href={`#/workspaces/${workspaceId}/control/${dataset.metadata.model.control.experimentId}`}>Open saved control comparison ↗</a>}
        {dataset.metadata.acquisition && <p className="ws-notice">
          <code>{dataset.metadata.acquisition.endpoint}</code>{" · "}
          <a className="ws-link" href={`#/workspaces/${workspaceId}/live/${dataset.metadata.acquisition.sessionId}`}>Open raw OPC UA recording ↗</a>
        </p>}
        {dataset.metadata.recovery && <p className="ws-muted"><a className="ws-link" href={`#/workspaces/${workspaceId}/reachability/${dataset.metadata.recovery.studyId}`}>Open source recovery study</a>{" · "}{tr("reach." + dataset.metadata.recovery.strategy)}</p>}
        <div className="ws-dataset-actions"><a className="ws-link" href={`#/workspaces/${workspaceId}/experiments/new/${dataset.id}?${query}`}>Create a multi-algorithm experiment ↗</a>
        {!dataset.metadata.transformation && <a className="ws-link" href={`#/workspaces/${workspaceId}/monitoring/${dataset.id}?${query}`}>Replay and monitor ↗</a>}
        {!dataset.metadata.processRun && <a className="ws-link" href={`#/workspaces/${workspaceId}/maintenance?${query}`}>Forecast a degradation indicator ↗</a>}
        <a className="ws-link" href={`#/workspaces/${workspaceId}/safety?${query}`}>Assess operating limits ↗</a>
        {dataset.metadata.model && <a className="ws-primary" href={`#/workspaces/${workspaceId}/simulations/${dataset.metadata.model.simulationId}`}>Open process investigation &amp; interventions ↗</a>}</div>
      </section>}
  </>;
}

export function AnalysisPage({ workspaceId, datasets, selected, setSelected, preferences, jobId, refresh, intervalIndex, initialRange, initialDatasetId, initialSignals }: {
  workspaceId: string; datasets: Dataset[]; selected: string; setSelected: (id: string) => void; preferences: Record<string, string[]>; jobId?: string; refresh: () => void; intervalIndex?: number; initialRange?: [number, number]; initialDatasetId?: string; initialSignals?: string[];
}) {
  const [config, setConfig] = useState<Config | null>(null), [result, setResult] = useState<AnalysisResult | null>(null);
  const sourceId = jobId ? result?.datasetId : initialDatasetId;
  const dataset = datasets.find(d => d.id === (sourceId || selected)) || (sourceId ? undefined : datasets[0]);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const draftKey = JSON.stringify([initialDatasetId, initialSignals, initialRange]);
  const draftSource = useRef("");
  const [zoom, setZoom] = useState<[number, number]>();
  const context = useRef(0);
  useEffect(() => { context.current++; setBusy(false); return () => { context.current++; }; }, [dataset?.id, jobId, initialSignals, initialRange]);
  useEffect(() => {
    if (!dataset || jobId) return;
    if (!result && config?.datasetId === dataset.id && draftSource.current === draftKey) return;
    draftSource.current = draftKey;
    setZoom(undefined);
    const ranges = suggestedWindows(dataset);
    const { time, columns } = dataset.metadata;
    const signals = initialSignals?.length ? initialSignals.filter(name => columns.some(c => c.name === name)) :
      preferences[dataset.id] ?? columns.map(c => c.name);
    if (initialRange) {
      const before = initialRange[0] - (time.typicalInterval || time.sampleInterval || 1);
      ranges.analysisRange = initialRange;
      ranges.baselineRange = [time.start, Math.max(time.start, Math.min(ranges.baselineRange[1], before))];
    }
    setConfig({ datasetId: dataset.id, signals, algorithm: "robust-maxz", alpha: .01, variance: .9, ...ranges });
    setResult(null); setError("");
  }, [dataset?.id, jobId, initialRange, initialSignals]);
  useEffect(() => {
    if (!jobId || result?.id === jobId) { setLoading(false); return; }
    const controller = new AbortController(); setLoading(true); setError(""); setResult(null); setConfig(null);
    api<AnalysisResult>(`/analyses/${jobId}`, undefined, "GET", controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (data.workspaceId !== workspaceId) throw new Error("Analysis belongs to another workspace.");
      setResult(data); setConfig(data.config); setSelected(data.datasetId);
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [jobId]);
  useEffect(() => {
    if (result?.regimeRunId) window.location.replace(`#/workspaces/${workspaceId}/regimes/runs/${result.regimeRunId}${intervalIndex !== undefined ? `/${intervalIndex}` : ""}`);
  }, [workspaceId, result?.regimeRunId, intervalIndex]);
  async function run(e: FormEvent) {
    e.preventDefault(); if (!config || busy || !config.signals.length) return; const request = context.current; setBusy(true); setError("");
    try { const data = await api<AnalysisResult>(`/workspaces/${workspaceId}/analyses`, config); refresh(); if (request !== context.current) return; setResult(data); go(withPlantRun(`workspaces/${workspaceId}/analysis/${data.id}`)); }
    catch (e) { if (request === context.current) setError(message(e)); } finally { if (request === context.current) setBusy(false); }
  }
  function set<K extends keyof Config>(key: K, value: Config[K]) { setConfig(c => c ? { ...c, [key]: value } : c); }
  if (result?.regimeRunId) return <p role="status">Opening saved regime session…</p>;
  if (sourceId && !dataset) return <p role="alert">This analysis source is unavailable in this workspace. <a className="ws-link" href={`#/workspaces/${workspaceId}/datasets`}>Choose a dataset</a></p>;
  if (!dataset) return <Empty title={"Import data to start analyzing"}><a className="ws-link" href={`#/workspaces/${workspaceId}/datasets`}>Go to datasets →</a></Empty>;
  const resultDataset = result && datasets.find(d => d.id === result.datasetId);
  const step = dataset.metadata.time.typicalInterval;
  const baselineSamples = config && step && step > 0
    ? Math.round((config.baselineRange[1] - config.baselineRange[0]) / step) + 1 : undefined;
  const fraction = config?.fitFraction ?? .7;
  return <>
    {loading ? <p role="status">Opening saved analysis…</p> : config?.training ?
      <a className="ws-link" href={withPlantRun(`#/workspaces/${workspaceId}/experiments/${result?.experiment?.experimentId || "new"}`)}>Configure independent sources in Experiments</a> :
      config && <details key={result?.id ?? "draft"} open={!result} className="analysis-settings">
        <summary>{result ? "Edit parameters and run again" : "Detection setup"}</summary>
        <form className="ws-analysis-form" onSubmit={run} onKeyDown={e => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.currentTarget.requestSubmit(); }
        }}>
        <div className="analysis-inputs">
      <div className="ws-form-grid"><label>Dataset<select value={dataset.id} onChange={e => { const next = datasets.find(d => d.id === e.target.value)!; setSelected(next.id); go(analysisPath(workspaceId, next.id, preferences[next.id] ?? next.metadata.columns.map(c => c.name))); }}>{datasets.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label>Analysis name (optional)<input maxLength={160} value={config.name || ""} onChange={e => set("name", e.target.value)} placeholder={"e.g. Temperature excursion review"} /></label></div>
          <button className="ws-primary" title="Ctrl / ⌘ Enter" disabled={busy || loading || !config.signals.length}>
            {busy ? "Computing and saving…" : result ? "Run again with these parameters" : "Run analysis and save"}</button>
        </div>
        <ErrorText error={error} />
        <div className="ws-split">
          <div>
            <Timeline axis={dataset.metadata.time} start={dataset.metadata.time.start} end={dataset.metadata.time.end} storageKey={"setup." + dataset.id} onRangeChange={setZoom}>
              <SignalPlots dataset={dataset} signals={config.signals.slice(0, 6)} timeBands={[
                { start: config.baselineRange[0], end: config.baselineRange[1], label: "Baseline", color: "#00877d" },
                { start: config.analysisRange[0], end: config.analysisRange[1], label: "Analysis", color: "#3883db" },
              ]}/>
            </Timeline>
            {config.signals.length > 6 && <p className="ws-muted">Previewing 6 of {config.signals.length} selected signals. All selected signals enter the analysis.</p>}
            {zoom && (zoom[0] > dataset.metadata.time.start || zoom[1] < dataset.metadata.time.end) && <div className="ws-inline window-use">
              Set visible range as
              <button type="button" onClick={() => set("baselineRange", zoom)}>Baseline</button>
              <button type="button" onClick={() => set("analysisRange", zoom)}>Analysis window</button>
            </div>}
      <div className="ws-window-grid">{(["baselineRange", "analysisRange"] as const).map(key => <fieldset key={key}><legend>{key === "baselineRange" ? "Normal baseline" : "Analysis window"}</legend><div className="ws-form-grid"><label>{key === "baselineRange" ? "Baseline start (s)" : "Analysis start (s)"}<input type="number" step="any" min={dataset.metadata.time.start} max={dataset.metadata.time.end} value={config[key][0]} onChange={e => set(key, [Number(e.target.value), config[key][1]])} required /></label><label>{key === "baselineRange" ? "Baseline end (s)" : "Analysis end (s)"}<input type="number" step="any" min={dataset.metadata.time.start} max={dataset.metadata.time.end} value={config[key][1]} onChange={e => set(key, [config[key][0], Number(e.target.value)])} required /></label></div></fieldset>)}</div>
            <p className="ws-muted">Choose a healthy baseline before the analysis window. Fitting ({Math.round(fraction * 100)}%) and calibration each need 30 or more samples.
              {dataset.metadata.time.origin && tr(" Times are elapsed seconds from {0}.", {0: timeLabel(dataset.metadata.time, 0)})}</p>
            {config.baselineRange[1] >= config.analysisRange[0] ?
              <p className="ws-notice">Move the analysis start past the end of the baseline.</p> :
              baselineSamples != null && baselineSamples > 0 && (Math.floor(baselineSamples * fraction) < 30 || baselineSamples - Math.floor(baselineSamples * fraction) < 30) &&
              <p className="ws-notice">About {baselineSamples} samples fall in the baseline. Extend the baseline{baselineSamples >= 60 && " or adjust the normal fit fraction under Coverage"}.</p>}
          </div>
          <aside className="ws-inspector">
            <AlgorithmControls config={config} onChange={setConfig} />
      <SignalPicker columns={dataset.metadata.columns} selected={config.signals} onChange={signals => setConfig({ ...config, signals, requiredSignals:config.requiredSignals?.filter(s=>signals.includes(s)), stress:{ ...config.stress, missingSignals:config.stress?.missingSignals?.filter(s=>signals.includes(s)) } })} />
          </aside>
        </div>
        </form>
      </details>}
    {!config && <ErrorText error={error} />}
    {result && resultDataset && <div className="ws-result-anchor"><ResultView key={result.id} result={result} dataset={resultDataset} initialIntervalIndex={intervalIndex} signalPicker={(selected, onChange) => <SignalPicker title={"Raw signals in view"} columns={resultDataset.metadata.columns.filter(c => (result.config.signalMapping ? Object.values(result.config.signalMapping) : result.config.signals).includes(c.name))} selected={selected} onChange={onChange} />} /></div>}
  </>;
}

function HistoryPage({ jobs, datasets, workspaceId }: { jobs: Job[]; datasets: Dataset[]; workspaceId: string }) {
  return <><div className="ws-page-title"><div><h1>Saved analyses</h1><p>Reopen a result or use its saved parameters for another analysis.</p></div><span className="ws-badge">{jobs.length}{" "}runs</span></div>
    {jobs.length > 1 && <AnalysisComparison jobs={jobs} datasets={datasets} />}
    {jobs.length === 0 ? <Empty title={"Your analyses will appear here"}><a className="ws-link" href={`#/workspaces/${workspaceId}/analysis`}>Start an analysis →</a></Empty> : <div className="ws-history">{jobs.map(job => <a href={`#/workspaces/${workspaceId}/${job.config.regimeRunId ? `regimes/runs/${job.config.regimeRunId}` : `analysis/${job.id}`}`} className="ws-history-row" key={job.id}><div><span className="ws-kicker">{job.config.regimeRunId ? "Regime-aware monitoring" : job.config.algorithm} / {dateLabel(job.created_at)}</span><h2>{job.name}</h2><p>{datasets.find(d => d.id === job.dataset_id)?.name} · {job.config.signals.length}{" "}signals ·{" "}{number(job.config.analysisRange[0])}–{number(job.config.analysisRange[1])} s</p></div><div><strong className={job.summary.flaggedSamples ? "ws-coral" : "ws-accent"}>{job.summary.flaggedSamples.toLocaleString("en")}{" "}flagged</strong><span>Open result ↗</span></div></a>)}</div>}
  </>;
}

// Keep recent editing surfaces mounted. Hidden activities suspend effects and polling.
function RecentViews({ active, route, children }: { active: string; route: string; children: ReactNode }) {
  const [recent, setRecent] = useState<{ name: string; content: ReactNode }[]>([]);
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    setRecent(items => [{ name: active, content: children }, ...items.filter(item => item.name !== active)].slice(0, 5));
  }, [active, children]);
  useLayoutEffect(() => {
    const previous = positions.current.get(route) ?? 0;
    window.scrollTo(0, previous);
    let top = previous;
    const save = () => { top = window.scrollY; };
    window.addEventListener("scroll", save);
    return () => {
      window.removeEventListener("scroll", save);
      positions.current.set(route, top);
    };
  }, [route]);
  return [{ name: active, content: children }, ...recent.filter(item => item.name !== active)].slice(0, 5)
    .map(item => <Activity key={item.name} mode={item.name === active ? "visible" : "hidden"}>
      <main className="ws-main" data-view={item.name} onInvalidCapture={event => {
        if (!(event.target instanceof HTMLElement)) return;
        for (let field = event.target.closest("details"); field; field = field.parentElement?.closest("details") ?? null) {
          field.open = true;
        }
      }}>{item.content}</main>
    </Activity>);
}

export default function WorkspaceApp({ path, search = "" }: { path: string[]; search?: string }) {
  const workspaceId = path[0] === "workspaces" ? path[1] : undefined, tab = path[2] || "plants", jobId = path[3];
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]), [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [previous] = useState(() => recall<{ selected: string; preferences: Record<string, string[]> }>("selection." + workspaceId, { selected: "", preferences: {} }));
  const [datasets, setDatasets] = useState<Dataset[]>([]), [jobs, setJobs] = useState<Job[]>([]), [selected, setSelected] = useState(previous.selected);
  const routeContext = useMemo(() => {
    const query = new URLSearchParams(search), start = query.get("start"), end = query.get("end");
    const range = start !== null && end !== null && Number.isFinite(Number(start)) && Number.isFinite(Number(end)) && Number(start) <= Number(end) ? [Number(start), Number(end)] as [number, number] : undefined;
    const scenarioId = query.get("scenario"), scenarioVersion = Number(query.get("scenarioVersion"));
    const benchmarkScenario = scenarioId && Number.isSafeInteger(scenarioVersion) && scenarioVersion > 0 ? { id: scenarioId, version: scenarioVersion } : undefined;
    return { datasetId: query.get("dataset") || undefined, experimentId: query.get("experiment") || undefined, signals: query.getAll("signal"), range, benchmarkScenario };
  }, [search]);
  const [preferences, setPreferences] = useState<Record<string, string[]>>(previous.preferences), [error, setError] = useState(""), [loading, setLoading] = useState(true), [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(v => v + 1), []);
  const here = path.join("/") + (search ? "?" + search : "");
  const activeTab = tab === "simulations" ? "models" : tab;
  const views = useRef(new Map<string, { route: string; datasetId?: string }>());
  const sourceId = tab === "datasets" || tab === "monitoring" ? jobId :
    tab === "analysis" && jobId ? jobs.find(job => job.id === jobId)?.dataset_id :
    tab === "experiments" && jobId === "new" ? path[4] : undefined;
  const currentDataset = datasets.find(d => d.id === (sourceId || routeContext.datasetId || selected));
  useEffect(() => {
    views.current.set(activeTab, { route: here, datasetId: currentDataset?.id });
  }, [activeTab, here, currentDataset?.id]);
  useEffect(() => {
    if (workspaceId) remember("selection." + workspaceId, { selected, preferences });
  }, [workspaceId, selected, preferences]);
  useEffect(() => {
    if (workspaceId) return;
    const controller = new AbortController(); setError("");
    api<{ workspaces: Workspace[] }>("/workspaces", undefined, "GET", controller.signal).then(data => setWorkspaces(data.workspaces)).catch(e => { if (!controller.signal.aborted) setError(message(e)); }).finally(() => { if (!controller.signal.aborted && !workspaceId) setLoading(false); });
    return () => controller.abort();
  }, [revision, workspaceId]);
  useEffect(() => { if (tab === "datasets" && jobId) setSelected(jobId); }, [tab, jobId]);
  useEffect(() => {
    if (tab === "analysis" && !jobId && routeContext.datasetId) {
      setSelected(routeContext.datasetId);
      if (routeContext.signals.length) setPreferences(p => ({ ...p, [routeContext.datasetId!]: routeContext.signals }));
    }
  }, [tab, jobId, routeContext]);
  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController(); setError("");
    Promise.all([api<Workspace>(`/workspaces/${workspaceId}`, undefined, "GET", controller.signal), api<{ datasets: Dataset[] }>(`/workspaces/${workspaceId}/datasets`, undefined, "GET", controller.signal), api<{ jobs: Job[] }>(`/workspaces/${workspaceId}/analyses`, undefined, "GET", controller.signal)])
      .then(([w, d, j]) => { if (controller.signal.aborted) return; setWorkspace(w); setDatasets(d.datasets); setJobs(j.jobs); })
      .catch(e => { if (!controller.signal.aborted) setError(message(e)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, revision, tab === "history"]);
  const query = new URLSearchParams(search);
  const dataMode = tab === "signals" || tab === "quality" || tab === "explorer" ? tab : null;
  const content = loading ? <p role="status">Opening workspace…</p> : !workspace ? null :
    tab === "plants" ? <PlantWorkspace workspaceId={workspaceId!} runId={jobId} datasets={datasets} onChanged={refresh} /> :
    tab === "monitoring" ? <ReplayWorkspace key={`${workspaceId}/${jobId || ""}`} workspaceId={workspaceId!} datasets={datasets} initialDatasetId={jobId} initialSignals={routeContext.signals} initialRange={routeContext.range} /> :
    tab === "sensor-health" ? <SensorHealthWorkspace key={routeContext.datasetId || workspaceId} initialDatasetId={routeContext.datasetId} workspaceId={workspaceId!} datasets={datasets} diagnosticId={jobId} onChanged={refresh} /> :
    tab === "control" ? <Suspense fallback={<p>Loading tank model…</p>}><ControlWorkspace key={workspaceId} workspaceId={workspaceId!} experimentId={jobId} onSaved={d=>{setSelected(d.id);refresh();}}/></Suspense> :
    tab === "calibration" ? <Suspense fallback={<p>Loading calibration workspace…</p>}><CalibrationWorkspace key={workspaceId + "/" + (routeContext.datasetId || "")} workspaceId={workspaceId!} datasets={datasets.filter(dataset => !dataset.metadata.processRun)} runId={jobId} initialDatasetId={routeContext.datasetId} experimentId={query.has("plantRun") ? undefined : routeContext.experimentId} /></Suspense> :
    tab === "live" ? <LiveWorkspace key={workspaceId} workspaceId={workspaceId!} sessionId={jobId} onDataset={dataset => { setSelected(dataset.id); refresh(); }} /> :
    tab === "safety" ? <Suspense fallback={<p role="status">Loading safety workspace…</p>}><SafetyWorkspace key={`${workspaceId}/${routeContext.datasetId || ""}`} workspaceId={workspaceId!} datasets={datasets} initialDatasetId={routeContext.datasetId} assessmentId={jobId} onDataset={d => { setSelected(d.id); refresh(); }} /></Suspense> :
    tab === "sensor-placement" ? <Suspense fallback={<p role="status">Loading</p>}><SensorPlacementWorkspace key={workspaceId} workspaceId={workspaceId!} runId={jobId} onChanged={refresh} /></Suspense> :
    tab === "reachability" ? <Suspense fallback={<p>Opening recovery workspace…</p>}><ReachabilityWorkspace key={workspaceId + "/" + (jobId || "")} workspaceId={workspaceId!} studyId={jobId} onDataset={d => { setSelected(d.id); refresh(); }} /></Suspense> :
    tab === "experiments" ? <ExperimentWorkspace key={workspaceId} workspaceId={workspaceId!} datasets={datasets} experimentId={jobId} initialDatasetId={path[4]} initialSignals={routeContext.signals} onChanged={refresh} /> :
    tab === "regimes" ? <Suspense fallback={<p role="status">Opening regime monitoring…</p>}><RegimeWorkspace key={workspaceId} workspaceId={workspaceId!} datasets={datasets} section={jobId} itemId={path[4]} intervalIndex={path[5] === undefined ? undefined : Number(path[5])} /></Suspense> :
    tab === "alarms" ? <Suspense fallback={<p>Opening alarm session…</p>}><AlarmWorkspace key={workspaceId} workspaceId={workspaceId!} datasets={datasets} jobs={jobs} sessionId={jobId} /></Suspense> :
    tab === "maintenance" ? <Suspense fallback={<p role="status">Opening Predictive Maintenance…</p>}><PrognosticWorkspace key={`${workspaceId}/${jobId || ""}/${search}`} workspaceId={workspaceId!} datasets={datasets} sessionId={jobId} initialDatasetId={routeContext.datasetId} benchmarkScenario={routeContext.benchmarkScenario} onGenerated={dataset => { setSelected(dataset.id); refresh(); }} /></Suspense> :
    tab === "resilience" ? <Suspense fallback={<p role="status">Opening resilience workspace…</p>}><ResilienceWorkspace key={workspaceId} workspaceId={workspaceId!} section={jobId} recordId={path[4]} caseId={path[5]} onExport={d => { setSelected(d.id); refresh(); }} /></Suspense> :
    tab === "experiment-designs" ? <Suspense fallback={<p role="status">Opening input designs…</p>}><ExperimentDesign key={`${workspaceId}/${jobId || ""}`} workspaceId={workspaceId!} experimentId={jobId} onPublished={refresh} /></Suspense> :
    tab === "transformations" ? <TransformationWorkspace key={workspaceId} workspaceId={workspaceId!} datasets={datasets} definitionId={jobId} initialSignalIds={path[4]} onGenerated={dataset => { setSelected(dataset.id); refresh(); }} /> :
    dataMode ? <SignalWorkspace key={workspaceId} workspaceId={workspaceId!} datasets={datasets} jobs={jobs} mode={dataMode} initialSignalIds={jobId} initialDatasetId={routeContext.datasetId} initialRange={routeContext.range} onChanged={refresh} onAnalyze={(datasetId, signals, range) => {
      setSelected(datasetId); setPreferences(p => ({ ...p, [datasetId]: signals })); go(withPlantRun(analysisPath(workspaceId!, datasetId, signals, range)));
    }} /> : tab === "tep" ? <TEPWorkspace workspaceId={workspaceId!} search={search} onChanged={refresh} /> : tab === "incidents" ? <IncidentsPage workspaceId={workspaceId!} incidentId={jobId} datasets={datasets} jobs={jobs} /> :
    (tab === "simulations" || tab === "models") ? <Suspense fallback={<p>Opening process simulator…</p>}><ModelWorkspace key={workspaceId} workspaceId={workspaceId!} simulationId={tab === "simulations" ? jobId : undefined} runId={path[4] === "window" ? undefined : path[4]} initialWindow={path[4] === "window" ? { windowStart: Number(path[5]), asOf: Number(path[6]), hypothesis: path[7] } : undefined} onSaved={d => { setSelected(d.id); refresh(); }} /></Suspense> :
    tab === "estimations" ? <Suspense fallback={<p>Computing or opening estimation…</p>}><EstimationWorkspace key={workspaceId} workspaceId={workspaceId!} datasets={datasets.filter(dataset => !dataset.metadata.processRun)} runId={jobId} onSaved={d => { setSelected(d.id); refresh(); }} /></Suspense> :
    tab === "history" ? <HistoryPage jobs={jobs} datasets={datasets} workspaceId={workspaceId!} /> :
    tab === "analysis" ? <AnalysisPage key={workspaceId} workspaceId={workspaceId!} datasets={datasets} selected={selected} setSelected={setSelected} preferences={preferences} jobId={jobId} initialDatasetId={routeContext.datasetId} initialSignals={routeContext.signals} initialRange={routeContext.range} intervalIndex={path[4] === undefined ? undefined : Number(path[4])} refresh={refresh} /> :
    <DatasetPage key={`${jobId || selected}/${search}`} range={routeContext.range} search={search} workspaceId={workspaceId!} datasetId={jobId} datasets={datasets} onImport={(dataset, open, analyze) => {
      setDatasets(previous => [dataset, ...previous.filter(d => d.id !== dataset.id)]);
      if (open) {
        setSelected(dataset.id);
        go(analyze ? analysisPath(workspaceId!, dataset.id, dataset.metadata.columns.slice(0, 4).map(c => c.name)) : `workspaces/${workspaceId}/datasets/${dataset.id}`);
      }
      refresh();
    }} selected={selected} setSelected={id => { setSelected(id); go(`workspaces/${workspaceId}/datasets/${id}`); }} preferences={preferences} setPreferences={(id, signals) => setPreferences(p => ({ ...p, [id]: signals }))} />;
  const originRun = query.get("plantRun");
  const investigationLinks = originRun || (query.has("incident") && query.has("analysis") && query.has("experiment")) ? (
    <nav className="ws-inline ws-investigation-nav" aria-label="Plant investigation">
      <a className="ws-link" href={`#/workspaces/${workspaceId}/plants${originRun ? "/" + encodeURIComponent(originRun) : ""}`}>← Plant run</a>
      {([["datasets", "dataset", "Measurements"], ["analysis", "analysis", "Detection"],
        ["experiments", "experiment", "Experiment"], ["incidents", "incident", "Incident"]] as const)
        .filter(([section, key]) => section !== tab && query.get(key)).map(([section, key, label]) => <a key={key} className="ws-link"
          href={`#/workspaces/${workspaceId}/${section}/${encodeURIComponent(query.get(key)!)}?${query}`}>{label}</a>)}
    </nav>) : null;
  function workspaceRoute(key: string) {
    const base = `workspaces/${workspaceId}/${key}`;
    if (key === "plants" && originRun) return `${base}/${encodeURIComponent(originRun)}`;
    if (originRun && ["datasets", "analysis", "experiments", "incidents"].includes(key)) {
      const record = query.get(key === "analysis" ? key : key.slice(0, -1));
      if (record) return `${base}/${encodeURIComponent(record)}?${query}`;
    }
    const prior = views.current.get(key);
    if (prior && !originRun && !prior.route.includes("plantRun=")) {
      const sourceTool = ["datasets", "analysis", "monitoring", "signals", "quality", "explorer",
        "experiments", "sensor-health", "maintenance", "safety", "calibration"].includes(key);
      if (!sourceTool || !currentDataset || prior.datasetId === currentDataset.id) return prior.route;
    }
    if (!currentDataset) return base;
    if (["signals", "quality", "explorer", "sensor-health"].includes(key)) {
      return base + "?" + (originRun ? query : new URLSearchParams({ dataset: currentDataset.id }));
    }
    if (key === "analysis" && !originRun) return base + "?dataset=" + currentDataset.id;
    if (key === "datasets" || (key === "monitoring" && !currentDataset.metadata.transformation)) return `${base}/${currentDataset.id}${originRun ? `?${query}` : ""}`;
    if (key === "experiments") {
      const signals = preferences[currentDataset.id] || [];
      const query = new URLSearchParams(signals.map(signal => ["signal", signal]));
      return `${base}/new/${currentDataset.id}${signals.length ? `?${query}` : ""}`;
    }
    if (["maintenance", "safety"].includes(key)) return `${base}?${originRun ? query : new URLSearchParams({ dataset: currentDataset.id })}`;
    if (key === "calibration" && !currentDataset.metadata.processRun && !originRun) return `${base}?dataset=${currentDataset.id}`;
    return originRun ? `${base}?${query}` : base;
  }
  if (loading) return <main className="ws-main" role="status">Opening workspace…</main>;
  if (!workspaceId || !workspace) return <>
    {error && <div className="ws-shell ws-connection"><ErrorText error={error} /><button onClick={refresh}>Reconnect</button> <a className="ws-link" href="#/">All workspaces</a></div>}
    {!workspaceId && !error && <WorkspaceHome workspaces={workspaces} refresh={refresh} />}
  </>;
  return <Workbench workspace={workspace} active={activeTab} route={workspaceRoute} here={here} datasets={datasets} jobs={jobs} refresh={refresh}>
    <RecentViews active={dataMode ? "signal-workspace" : activeTab} route={here}>
      <ErrorText error={error} />{investigationLinks}{content}
    </RecentViews>
  </Workbench>;
}
