import { errorMessage, t as tr, type Message } from "../../lib/text";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, go, message, withPlantRun } from "../api";
import { AlgorithmParameters, algorithmParameters, algorithms } from "../monitoring/AlgorithmControls";
import { ExperimentComparison } from "./ExperimentComparison";
import { ExperimentLabels } from "./ExperimentLabels";
import { ExperimentReport } from "./ExperimentReport";
import { TransformationLineage } from "../data/TransformationWorkspace";
import { dateLabel, number, signalLabel, suggestedWindows, type Config, type Dataset, type IncidentSummary } from "../types";
import { taskParameters, type AlgorithmPlan, type Experiment, type ExperimentComparisonData, type ExperimentConfig, type ExperimentRun, type ExperimentTask } from "./experimentTypes";
import { IndependentTraining } from "./IndependentTraining";
import { TEPBenchmark } from "./TEPBenchmark";
import { ExternalProvenance } from "./TEPWorkspace";
import { EstimationProvenance } from "../modeling/EstimationProvenance";
import "./experiments.css";

type Draft = Pick<Experiment, "name" | "description" | "config" | "notes" | "conclusion" | "conclusion_run_ids">;
function draftOf(experiment: Experiment): Draft {
  const { name, description, config, notes, conclusion, conclusion_run_ids } = experiment;
  return { name, description, config, notes, conclusion, conclusion_run_ids };
}
export function newExperimentConfig(dataset: Dataset, initialSignals?: string[]): ExperimentConfig {
  const signals = initialSignals?.length ? initialSignals.filter(name => dataset.metadata.columns.some(c => c.name === name)) : dataset.metadata.columns.slice(0,4).map(c => c.name);
  return { datasetId: dataset.id, signals, ...suggestedWindows(dataset),
    alpha: .01, minCoverage: .9, persistence: 1, requiredSignals: [], observationPolicy: "measured",
    algorithms: [{ algorithm: "robust-maxz", parameters: {}, study: {} }, ...(signals.length >= 2 ? [{ algorithm: "pca-q" as const, parameters: {}, study: {} }] : [])] };
}
const defaultName = (dataset: Dataset) => `${dataset.name} · detector comparison`.slice(0, 160);
function initialDraft(dataset: Dataset, signals?: string[]): Draft {
  return { name: defaultName(dataset), description: "", config: newExperimentConfig(dataset, signals), notes: "", conclusion: "", conclusion_run_ids: [] };
}

function CandidateValues({ name, values, onChange }: { name: string; values?: number[]; onChange: (values: number[]) => void }) {
  const [text, setText] = useState(values?.join(", ") || "");
  useEffect(() => { setText(values?.join(", ") || ""); }, [name]);
  return <label>{name}{" "}candidates<input aria-label={tr("{0} candidates", {0: name})} value={text} placeholder={"Single value above, or e.g. 0.7, 0.85, 0.95"} onChange={e => {
    const raw = e.target.value; setText(raw);
    const values = raw.trim() ? raw.split(",").filter(v => v.trim()).map(Number) : [];
    e.target.setCustomValidity(values.some(v => !Number.isFinite(v)) ? "Enter finite comma-separated numeric candidates." : values.length > 8 ? "At most eight candidates per parameter." : "");
    onChange(values);
  }} /></label>;
}

export function ExperimentWorkspace({ workspaceId, datasets, experimentId, initialDatasetId, initialSignals, onChanged }: { workspaceId: string; datasets: Dataset[]; experimentId?: string; initialDatasetId?: string; initialSignals?: string[]; onChanged: () => void }) {
  const [list, setList] = useState<Experiment[]>([]), [saved, setSaved] = useState<Experiment | null>(null), [draft, setDraft] = useState<Draft | null>(null);
  const [data, setData] = useState<ExperimentComparisonData | null>(null), [selected, setSelected] = useState<string[]>([]), [runFilter, setRunFilter] = useState("");
  const [algorithmFilter, setAlgorithmFilter] = useState(""), [statusFilter, setStatusFilter] = useState(""), [parameterFilter, setParameterFilter] = useState("");
  const [preview, setPreview] = useState<{ taskCount: number; tasks: Config[] } | null>(null), [snapshot, setSnapshot] = useState<ExperimentRun | null>(null);
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]), [incidentId, setIncidentId] = useState(""), [linked, setLinked] = useState<IncidentSummary | null>(null), [intervals, setIntervals] = useState<Record<string, number>>({});
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState(""), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [tick, setTick] = useState(0), [notice, setNotice] = useState<Message | null>(null);
  const form = useRef<HTMLFormElement>(null), previouslyRunning = useRef(false), context = useRef(0);
  const existingId = experimentId && experimentId !== "new" ? experimentId : undefined;
  const [section, setSection] = useState("definition");
  const opened = useRef(""), compareLatest = useRef(false);
  const identity = JSON.stringify([workspaceId, existingId, initialDatasetId, initialSignals]);
  const [editorOpen, setEditorOpen] = useState(false);
  useEffect(() => {
    if (existingId !== saved?.id) return;
    const controller = new AbortController();
    api<{ experiments: Experiment[] }>(`/workspaces/${workspaceId}/experiments`, undefined, "GET", controller.signal).then(result => { if (!controller.signal.aborted) setList(result.experiments); }).catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [workspaceId, existingId, saved?.id, saved?.revision, saved?.runs.length, saved?.runs[0]?.id]);
  useEffect(() => {
    if (!linking) return;
    const controller = new AbortController();
    api<{ incidents: IncidentSummary[] }>(`/workspaces/${workspaceId}/incidents`, undefined, "GET", controller.signal).then(result => { if (!controller.signal.aborted) setIncidents(result.incidents); }).catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [workspaceId, linking, linked?.id]);
  useEffect(() => {
    setBusy(false);
    // Activity resumes effects when a user returns to an open experiment.
    if (opened.current === identity) return () => { context.current++; };
    const controller = new AbortController();
    opened.current = "";
    setError(""); setNotice(null); setSaved(null); setData(null); setSelected([]); setRunFilter("");
    setParameterFilter(""); setAlgorithmFilter(""); setStatusFilter(""); setIncidentId("");
    setPreview(null); setSnapshot(null); setLinked(null); setIntervals({}); setLinking(false);
    setEditorOpen(false); setSection("definition"); compareLatest.current = Boolean(existingId);
    if (!existingId) {
      setLoading(false);
      setDraft(datasets.length ? initialDraft(datasets.find(d => d.id === initialDatasetId) || datasets[0], initialSignals) : null);
      if (datasets.length) opened.current = identity;
      return () => { context.current++; };
    }
    setLoading(true); setDraft(null);
    api<Experiment>(`/experiments/${existingId}`, undefined, "GET", controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.workspace_id !== workspaceId) throw new Error("Experiment belongs to another workspace.");
      opened.current = identity;
      setSaved(result); setDraft(draftOf(result));
      if (result.runs.length) setSection("execution");
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); context.current++; };
  }, [identity, Boolean(datasets.length)]);
  useEffect(() => {
    if (!saved || saved.id !== existingId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    api<ExperimentComparisonData>(`/experiments/${saved.id}/comparison`, { taskIds: selected }, "POST", controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setData(result); setSaved(result.experiment);
      const latest = result.experiment.runs[0];
      const running = result.experiment.runs.some(run => ["queued", "running"].includes(run.status));
      if (compareLatest.current && latest && !running) {
        compareLatest.current = false;
        const successful = result.tasks.filter(task => task.run_id === latest.id && task.status === "succeeded");
        setSelected(successful.filter(task => task.datasetId === successful[0].datasetId).slice(0, 3).map(task => task.id));
      }
      if (running) timer = setTimeout(() => setTick(value => value + 1), 800);
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => { clearTimeout(timer); controller.abort(); };
  }, [existingId, saved?.id, selected.join(","), tick]);
  const running = Boolean(saved?.runs.some(run => ["queued", "running"].includes(run.status)));
  useEffect(() => {
    if (!saved || existingId !== saved.id) return;
    if (previouslyRunning.current && !running) onChanged();
    previouslyRunning.current = running;
  }, [running, existingId, saved?.id]);
  const dataset = datasets.find(d => d.id === draft?.config.datasetId);
  const inputDataset = datasets.find(d => d.id === draft?.config.training?.fit.datasetId) || dataset;
  const dirty = Boolean(draft && (!saved || JSON.stringify(draft) !== JSON.stringify(draftOf(saved))));
  function configure(changes: Partial<ExperimentConfig>) {
    setDraft(value => {
      if (!value) return value;
      const config = { ...value.config, ...changes };
      if (changes.signals) {
        const trim = (mapping?: Record<string, string>) => mapping ? Object.fromEntries(changes.signals!.map(s => [s, mapping[s] || s])) : undefined;
        if (config.training) config.training = { fit: { ...config.training.fit, signalMapping: trim(config.training.fit.signalMapping) }, calibration: { ...config.training.calibration, signalMapping: trim(config.training.calibration.signalMapping) } };
        if (config.testDatasets) config.testDatasets = config.testDatasets.map(test => ({ ...test, signalMapping: trim(test.signalMapping) }));
        config.requiredSignals = config.requiredSignals?.filter(s => changes.signals!.includes(s));
      }
      return { ...value, config };
    }); setPreview(null);
  }
  function plan(index: number, changes: Partial<AlgorithmPlan>) { if (draft) configure({ algorithms: draft.config.algorithms.map((item, i) => i === index ? { ...item, ...changes } : item) }); }
  async function save(andRun = false) {
    if (!draft || !form.current?.reportValidity()) return;
    const request = context.current; setBusy(true); setError(""); setNotice(null);
    try {
      const result = await api<Experiment>(saved ? `/experiments/${saved.id}` : `/workspaces/${workspaceId}/experiments`, { ...draft, ...(saved ? { revision: saved.revision } : {}) }, saved ? "PATCH" : "POST");
      if (request !== context.current) return;
      setSaved(result); setDraft(draftOf(result));
      if (andRun) {
        const run = await api<ExperimentRun>(`/experiments/${result.id}/runs`, {});
        if (request !== context.current) return;
        showBatch(run.id); setSaved({ ...result, runs: [run, ...result.runs] });
      } else setNotice(["Experiment definition and research notes saved."]);
      setTick(v => v+1);
      if (!existingId) go(withPlantRun(`workspaces/${workspaceId}/experiments/${result.id}`));
    } catch (e) { if (request === context.current) setError(message(e)); } finally { if (request === context.current) setBusy(false); }
  }
  function showBatch(id: string) {
    setRunFilter(id); setAlgorithmFilter(""); setStatusFilter(""); setParameterFilter("");
    previouslyRunning.current = true;
    setSelected([]); compareLatest.current = true; setSection("execution");
  }
  function compare(ids: string[]) { compareLatest.current = false; setSelected(ids); setLinking(false); }
  async function previewTasks() {
    if (!draft || !form.current?.reportValidity()) return;
    const request = context.current; setError(""); setBusy(true);
    try { const result = await api<{ taskCount: number; tasks: Config[] }>(`/workspaces/${workspaceId}/experiments/preview`, { config: draft.config }); if (request === context.current) setPreview(result); }
    catch (e) { if (request === context.current) setError(message(e)); } finally { if (request === context.current) setBusy(false); }
  }
  async function copy() {
    if (!saved) return; const request = context.current; setBusy(true); setError("");
    try { const result = await api<Experiment>(`/experiments/${saved.id}/copy`, {}); if (request === context.current) go(withPlantRun(`workspaces/${workspaceId}/experiments/${result.id}`)); }
    catch (e) { if (request === context.current) setError(message(e)); } finally { if (request === context.current) setBusy(false); }
  }
  async function retry(runId: string) {
    if (!saved) return; const request = context.current; setBusy(true); setError("");
    try { const run = await api<ExperimentRun>(`/experiments/${saved.id}/runs`, { retryRunId: runId }); if (request !== context.current) return; setSaved(value => value ? { ...value, runs: [run, ...value.runs] } : value); showBatch(run.id); setTick(v => v+1); }
    catch (e) { if (request === context.current) setError(message(e)); } finally { if (request === context.current) setBusy(false); }
  }
  const tasks = data?.tasks || [];
  const visible = tasks.filter(task => (!runFilter || task.run_id === runFilter) && (!algorithmFilter || task.algorithm === algorithmFilter) && (!parameterFilter || taskParameters(task).toLowerCase().includes(parameterFilter.toLowerCase())) && (!statusFilter || (statusFilter === "alarm" ? Boolean(task.metrics?.behavior.alarmSamples) : statusFilter === "no-alarm" ? task.status === "succeeded" && !task.metrics?.behavior.alarmSamples : task.status === statusFilter)));
  const methodCount = draft?.config.algorithms.reduce((sum, item) => sum + Object.values(item.study).reduce((product, values) => product*Math.max(1, new Set(values).size), 1), 0) || 0;
  const count = methodCount * (draft?.config.testDatasets?.length || 1), taskLimit = draft?.config.training ? 256 : 64;
  const selectedTasks = tasks.filter(task => selected.includes(task.id) && task.status === "succeeded");
  const linkRun = selectedTasks[0]?.run_id;
  const sameRun = selectedTasks.length > 0 && selectedTasks.every(task => task.run_id === linkRun && task.datasetId === selectedTasks[0].datasetId);
  async function link() {
    if (!sameRun) return; const request = context.current; setBusy(true); setError("");
    try { const incident = await api<IncidentSummary>(`/experiment-runs/${linkRun}/incidents`, { taskIds: selectedTasks.map(t => t.id), intervals: Object.fromEntries(Object.entries(intervals).filter(([id]) => selectedTasks.some(t => t.id === id))), ...(incidentId ? { incidentId } : { title: saved?.name }) }); if (request === context.current) setLinked(incident); }
    catch (e) { if (request === context.current) setError(message(e)); } finally { if (request === context.current) setBusy(false); }
  }
  const completed = visible.filter(task => task.status === "succeeded").slice(0, 12);
  const comparisonReady = data && selected.length === data.analyses.length && data.analyses.every(a => selected.includes(a.id));
  const latest = saved?.runs[0];
  const signalQuery = new URLSearchParams(saved?.config.signals.map(name => ["signal", name]));
  const tabs = [["definition", "Configure"], ["execution", "Results"],
    ...(data?.benchmark?.cells.length ? [["benchmark", "TEP benchmark"]] : []), ["report", "Report"]];
  return <div className="experiment-workspace notranslate" translate="no">
    <div className="experiment-toolbar">
      <select aria-label="Open saved experiment" value={existingId || ""} disabled={busy}
        onChange={e => go(`workspaces/${workspaceId}/experiments/${e.target.value || "new"}`)}>
        <option value="">New experiment</option>
        {list.map(item => <option key={item.id} value={item.id}>{item.name} · {item.run_count || 0} {item.run_count === 1 ? "run" : "runs"} · {item.historical_task_count || 0} {item.historical_task_count === 1 ? "task" : "tasks"}</option>)}
      </select>
      {saved && <>
        <a className="ws-link" href={`#/workspaces/${workspaceId}/experiments/new/${saved.config.datasetId}?${signalQuery}`}>New experiment</a>
        <button disabled={busy || dirty} onClick={() => void copy()}>Duplicate experiment</button>
        <nav className="experiment-nav" aria-label="Experiment sections">
          {tabs.map(([id, title]) => <button type="button" key={id} aria-pressed={section === id} onClick={() => {
            if (id === "definition") setEditorOpen(true);
            setSection(id);
          }}>{title}{id === "definition" && dirty ? " •" : ""}</button>)}
        </nav>
      </>}
    </div>
    {error && <p className="ws-error" role="alert">{errorMessage(error)}
      {saved && <button onClick={() => { setError(""); setTick(v => v+1); }}>Refresh results</button>}</p>}
    {notice && <p className="ws-notice" role="status">{tr(...notice)}</p>}
    {loading ? <p role="status">Opening saved experiment…</p> : !draft || !dataset ?
      <a className="ws-link" href={`#/workspaces/${workspaceId}/datasets`}>Import data to configure an experiment ↗</a> : <>
      {(section === "definition" || editorOpen) && <div hidden={section !== "definition"}>
      <form id="experiment-definition" ref={form} className="ws-panel experiment-editor" inert={busy} aria-busy={busy} onSubmit={(e: FormEvent) => { e.preventDefault(); void save(); }} aria-label={"Experiment definition"}>
        <div className="ws-inline ws-between">
          <span className="ws-muted">{dirty ? "Unsaved changes" : `Revision ${saved?.revision} · ${dateLabel(saved!.updated_at)}`}</span>
    {saved && dataset && !dataset.metadata.processRun && (!dataset.metadata.model || dataset.metadata.model.id === "coupled-tanks") &&
      <a className="ws-link" href={`#/workspaces/${workspaceId}/calibration?${new URLSearchParams({dataset:saved.config.datasetId,experiment:saved.id})}`}>Calibrate a coupled-tank twin ↗</a>}
        </div>
        <div className="ws-form-grid">
          <label>Experiment name<input maxLength={160} required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
          <label>Experiment dataset<select aria-label="Experiment dataset" value={dataset.id} onChange={e => {
            const next = datasets.find(d => d.id === e.target.value)!;
            const name = !saved && draft.name === defaultName(dataset) ? defaultName(next) : draft.name;
            setDraft({ ...draft, name, config: newExperimentConfig(next) });
            setPreview(null);
          }}>
            {datasets.map(d => <option key={d.id} value={d.id}>{d.name}
              {d.metadata.external ? " · TEP external" : d.metadata.transformation ? " · derived" :
                d.metadata.model ? ` · ${d.metadata.model.name || d.metadata.model.id}` : d.metadata.processRun ? " · plant" : ""}
            </option>)}
          </select></label>
        </div>
        {dataset.metadata.model && <p><a className="ws-link" href={`#/workspaces/${workspaceId}/simulations/${dataset.metadata.model.simulationId}`}>Open source model investigation ↗</a> · {tr(dataset.metadata.model.name || dataset.metadata.model.id)} {dataset.metadata.model.version && `v${dataset.metadata.model.version}`} {dataset.metadata.model.scenarioVersion && tr("· scenario v{0}", {0: dataset.metadata.model.scenarioVersion})}</p>}
        {dataset.metadata.transformation && <TransformationLineage dataset={dataset} />}
        <EstimationProvenance dataset={dataset} />
        <IndependentTraining datasets={datasets} config={draft.config} onChange={configure} /><ExternalProvenance dataset={dataset} />
        <details className="experiment-channels">
          <summary>Input signals · {draft.config.signals.length} selected</summary>
        <div className="ws-inline"><button type="button" onClick={() => configure({ signals: inputDataset!.metadata.columns.map(c => c.name) })}>Select all signals</button><button type="button" onClick={() => configure({ signals: [], requiredSignals: [] })}>Clear signals</button></div><div className="ws-signal-list">{inputDataset!.metadata.columns.map(column => <label key={column.name}><input type="checkbox" checked={draft.config.signals.includes(column.name)} onChange={e => { const signals = e.target.checked ? [...draft.config.signals, column.name] : draft.config.signals.filter(s => s !== column.name); configure({ signals, requiredSignals: draft.config.requiredSignals?.filter(s => signals.includes(s)) }); }} />{signalLabel(column)}</label>)}</div>
        </details>
        {!draft.config.training && <div className="ws-window-grid">{(["baselineRange", "analysisRange"] as const).map(key => <fieldset key={key}><legend>{key === "baselineRange" ? "Assumed normal baseline" : "Analysis window"}</legend><div className="ws-form-grid">{([0,1] as const).map(i => <label key={i}>{key === "baselineRange" ? "Baseline" : "Analysis"} {i === 0 ? "start" : "end"} (s)<input type="number" step="any" required min={dataset.metadata.time.start} max={dataset.metadata.time.end} value={draft.config[key][i]} onChange={e => configure({ [key]: i === 0 ? [Number(e.target.value), draft.config[key][1]] : [draft.config[key][0], Number(e.target.value)] })} /></label>)}</div></fieldset>)}</div>}
        <p className="ws-muted">Use source seconds{dataset.metadata.time.origin ? tr(" from {0}", {0: dataset.metadata.time.origin}) : ""}.
          {" "}Fit and calibration each need 30 observations.{!draft.config.training && " End the baseline before analysis starts."}</p>
        <fieldset><legend>Detection methods</legend><div className="ws-inline"><button type="button" onClick={() => configure({ algorithms: Object.keys(algorithms).map(algorithm => draft.config.algorithms.find(item => item.algorithm === algorithm) || { algorithm, parameters: {}, study: {} }) })}>Select all methods</button><span className="ws-muted">{draft.config.algorithms.length}{" "}methods ·{" "}{count}{" "}tasks /{" "}{taskLimit}{" "}maximum</span></div><div className="ws-option-grid">{Object.entries(algorithms).map(([id, label]) => <label key={id}><input type="checkbox" checked={draft.config.algorithms.some(item => item.algorithm === id)} onChange={e => configure({ algorithms: e.target.checked ? [...draft.config.algorithms, { algorithm: id, parameters: {}, study: {} }] : draft.config.algorithms.filter(item => item.algorithm !== id) })} />{tr(label)}</label>)}</div></fieldset>
        <details>
          <summary>Calibration and coverage · α {draft.config.alpha} · Persistence {draft.config.persistence}</summary>
        <div className="ws-form-grid ws-three"><label>Shared calibration alpha<input type="number" step="any" min={.000001} max={.499999} required value={draft.config.alpha} onChange={e => configure({ alpha: Number(e.target.value) })} /></label>{!draft.config.training && <label>Fit fraction<input type="number" step="any" min={.5} max={.9} value={draft.config.fitFraction} onChange={e => configure({ fitFraction: Number(e.target.value) })} /></label>}<label>Minimum observed fraction<input type="number" step="any" min={.000001} max={1} value={draft.config.minCoverage} onChange={e => configure({ minCoverage: Number(e.target.value) })} /></label><label>Alarm persistence (samples)<input type="number" step={1} min={1} value={draft.config.persistence} onChange={e => configure({ persistence: Number(e.target.value) })} /></label><label>Observation policy<select value={draft.config.observationPolicy} onChange={e => configure({ observationPolicy: e.target.value as "measured" | "processed" })}><option value="measured">Original observations only</option><option value="processed">Include processed values explicitly</option></select></label></div>
        <details><summary>Required observed signals</summary><div className="ws-option-grid">{draft.config.signals.map(signal => <label key={signal}><input type="checkbox" checked={draft.config.requiredSignals?.includes(signal) || false} onChange={e => configure({ requiredSignals: e.target.checked ? [...(draft.config.requiredSignals || []), signal] : draft.config.requiredSignals?.filter(s => s !== signal) })} />{signal}</label>)}</div></details>
        </details>
        <details>
          <summary>Method parameters and candidate values</summary>
        <div className="experiment-plans">{draft.config.algorithms.map((item, index) => <fieldset key={item.algorithm}><legend>{algorithms[item.algorithm]}</legend><div className="ws-form-grid ws-three"><AlgorithmParameters config={{ ...draft.config, algorithm: item.algorithm, variance: .9, ...item.parameters } as Config} onChange={value => plan(index, { parameters: Object.fromEntries(algorithmParameters(item.algorithm).filter(([key]) => value[key] !== undefined).map(([key]) => [key, value[key] as number])) })} /></div>{item.algorithm === "adaptive-maxz" && <p className="ws-notice">Experimental adaptation can absorb a slow fault. Compare with a fixed reference detector.</p>}<details><summary>Parameter study ·{" "}{Object.values(item.study).reduce((n, values) => n*values.length, 1)}{" "}combinations</summary><p className="ws-muted">Finite candidate values form a Cartesian product. Leave blank for the single configured value. At most 8 values per parameter and the task budget shown above.</p><div className="ws-form-grid">{["alpha", ...algorithmParameters(item.algorithm).map(([key]) => key)].map(key => <CandidateValues key={`${existingId}-${item.algorithm}-${key}`} name={`${algorithms[item.algorithm]} ${key}`} values={item.study[key]} onChange={values => { const study = { ...item.study }; if (values.length) study[key] = values; else delete study[key]; plan(index, { study }); }} />)}</div></details></fieldset>)}</div>
        </details>
        {!draft.config.training && <details>
          <summary>Evaluation labels · {draft.config.labelSetId ? "labelled" : "unlabelled"}</summary>
          <ExperimentLabels key={dataset.id} dataset={dataset} value={draft.config.labelSetId} onChange={labelSetId => configure({ labelSetId })} />
        </details>}
        <details>
          <summary>Research notes and conclusions</summary>
        <label>Research question / description<textarea value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
        <label>Experiment notes<textarea value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} /></label><label>Experiment conclusion<textarea value={draft.conclusion} onChange={e => setDraft({ ...draft, conclusion: e.target.value })} /></label>
        {saved && <fieldset><legend>Runs supporting this conclusion</legend><div className="ws-option-grid">{saved.runs.map(run => <label key={run.id}><input type="checkbox" checked={draft.conclusion_run_ids.includes(run.id)} onChange={e => setDraft({ ...draft, conclusion_run_ids: e.target.checked ? [...draft.conclusion_run_ids, run.id] : draft.conclusion_run_ids.filter(id => id !== run.id) })} />{run.id.slice(0,8)} · {tr(run.status)} · {dateLabel(run.created_at)}</label>)}</div></fieldset>}
        </details>
        {preview && <details open><summary>Validated task preview ·{" "}{preview.taskCount}</summary><div className="ws-table-scroll"><table><thead><tr><th>Task</th><th>Algorithm</th><th>Parameters</th></tr></thead><tbody>{preview.tasks.map((task, i) => <tr key={i}><td>{i+1}</td><td>{algorithms[task.algorithm]}</td><td>{JSON.stringify(task)}</td></tr>)}</tbody></table></div></details>}
        <div className="ws-inline experiment-actions">
          <button type="button" disabled={busy || count > taskLimit || !count || !draft.config.signals.length} onClick={() => void previewTasks()}>Preview {count} {count === 1 ? "task" : "tasks"}</button>
          <button disabled={busy || count > taskLimit || !count || !draft.config.signals.length}>Save experiment</button>
          <button type="button" className="ws-primary" disabled={busy || running || count > taskLimit || !count || !draft.config.signals.length} onClick={() => void save(true)}>{busy ? "Saving…" : "Save & run all tasks"}</button>
        </div>
      </form>
      {saved?.records?.length ? <details className="ws-panel"><summary>Saved research record history ·{" "}{saved.records.length}{" "}revisions</summary>{saved.records.map(record => <article key={record.id}><h3>Revision{" "}{record.revision} · {dateLabel(record.created_at)}</h3><p className="incident-prose">{record.notes}</p><p className="incident-prose">{record.conclusion}</p><p className="ws-muted">Run references:{" "}{record.run_ids.join(", ") || "None recorded"}{" "}· record{" "}{record.id}</p></article>)}</details> : null}
      </div>}
      {saved && <>
      <section id="experiment-execution" hidden={section !== "execution"} aria-label="Experiment execution history">
        {running && latest && <p role="status">Running · {latest.completed} of {latest.task_count} tasks</p>}
        {!latest && <p>No executions yet. Open Configure to run the batch.</p>}
        <details className="experiment-history">
          <summary>Execution history and input snapshots · Revision {saved.revision} · {dateLabel(saved.updated_at)}</summary>
          <p className="ws-muted">Experiment {saved.id} · Each batch keeps its source hash, clock, labels and configuration.</p>
        <div className="experiment-runs">{saved.runs.map(run => <article key={run.id} className="experiment-run"><div><strong>{run.id.slice(0,8)} · {tr(run.status)}</strong><small>{dateLabel(run.created_at)} · {run.duration_ms == null ? "Awaiting completion" : `${number(run.duration_ms)} ms`}</small><progress aria-label={tr("Run {0} progress", {0: run.id.slice(0,8)})} max={run.task_count} value={run.completed} /><span>{run.completed} / {run.task_count}{" "}completed ·{" "}{run.succeeded || 0}{" "}succeeded ·{" "}{run.failed || 0}{" "}failed</span></div><div className="ws-inline"><button onClick={() => setRunFilter(run.id)}>View tasks</button><button onClick={() => { const request = context.current; void api<ExperimentRun>(`/experiment-runs/${run.id}`).then(result => { if (request === context.current) setSnapshot(result); }).catch(e => { if (request === context.current) setError(message(e)); }); }}>Input snapshot</button>{["partial", "failed", "interrupted"].includes(run.status) && <button disabled={busy} onClick={() => void retry(run.id)}>Retry unfinished tasks</button>}</div></article>)}</div>
        {snapshot && <details open><summary>Saved input snapshot ·{" "}{snapshot.id.slice(0,8)}</summary><pre className="experiment-json">{JSON.stringify(snapshot.snapshot, null, 2)}</pre></details>}
        </details>
        {tasks.length > 1 && <details className="experiment-filters">
          <summary>Filter tasks{[runFilter, algorithmFilter, statusFilter, parameterFilter].some(Boolean) && " · active"}</summary>
        <div className="ws-form-grid"><label>Filter run batch<select value={runFilter} onChange={e => setRunFilter(e.target.value)}><option value="">All batches</option>{saved.runs.map(run => <option key={run.id} value={run.id}>{run.id.slice(0,8)} · {tr(run.status)}</option>)}</select></label><label>Filter algorithm<select value={algorithmFilter} onChange={e => setAlgorithmFilter(e.target.value)}><option value="">All algorithms</option>{Object.entries(algorithms).map(([id,label]) => <option key={id} value={id}>{tr(label)}</option>)}</select></label><label>Filter task / detection status<select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">All statuses</option>{["queued", "running", "succeeded", "failed", "interrupted", "alarm", "no-alarm"].map(status => <option key={status}>{tr(status)}</option>)}</select></label><label>Filter parameter text<input value={parameterFilter} onChange={e => setParameterFilter(e.target.value)} placeholder={"e.g. variance=0.9"} /></label></div>
        </details>}
        {tasks.length > 1 && <div className="ws-inline experiment-tools">
          <button disabled={!completed.length} onClick={() => compare(completed.map(task => task.id))}>Compare completed tasks (up to 12)</button>
          <button disabled={!selected.length} onClick={() => compare([])}>Clear comparison</button>
          <span className="ws-muted">{selected.length} selected · {visible.length} visible</span>
        </div>}
        {!data && latest && <p role="status">Loading tasks…</p>}
        {data && !visible.length && latest && <p>No matching tasks.</p>}
        {visible.length > 0 && <div className="ws-table-scroll experiment-table">
          <table className="experiment-results">
            <thead><tr>
              <th>Compare / method</th><th>Dataset / window</th><th>Result</th><th>First alarm (s)</th>
              <th>Intervals</th><th>Coverage</th><th>Alarm fraction</th><th>Details</th>
            </tr></thead>
            <tbody>{visible.map(task => <TaskRow key={task.id} task={task} workspaceId={workspaceId}
              checked={selected.includes(task.id)} disabled={!selected.includes(task.id) && selected.length >= 12}
              onSelect={checked => compare(checked ? [...selected, task.id] : selected.filter(id => id !== task.id))} />)}</tbody>
          </table>
        </div>}
        {comparisonReady ? <ExperimentComparison data={data} /> : data && <p role="status">Updating comparison…</p>}
        {comparisonReady && selectedTasks.length > 0 && <details onToggle={event => setLinking(event.currentTarget.open)}>
          <summary>Link selected results to an incident</summary>
          {!sameRun && <p className="ws-notice">Select tasks from one test dataset and batch to create an incident.</p>}
          <div className="ws-form-grid">
        <label>Target incident<select value={incidentId} onChange={e => setIncidentId(e.target.value)}><option value="">Create a new incident from this batch</option>{incidents.map(incident => <option key={incident.id} value={incident.id}>{incident.title}</option>)}</select></label>
        {selectedTasks.map(task => <label key={task.id}>Source scope ·{" "}{algorithms[task.algorithm]} {task.id.slice(0,6)}<select value={intervals[task.id] ?? "all"} onChange={e => setIntervals(values => { const next = { ...values }; if (e.target.value === "all") delete next[task.id]; else next[task.id] = Number(e.target.value); return next; })}><option value="all">Entire analysis result</option>{data?.analyses.find(a => a.id === task.id)?.result.intervals.map((interval, index) => <option key={index} value={index}>Alarm interval{" "}{index+1}: {number(interval.start)}–{number(interval.end)} s</option>)}</select></label>)}
          </div>
        <button disabled={busy || !sameRun} onClick={() => void link()}>{incidentId ? "Link selected results to incident" : "Create incident from selected results"}</button>{linked && <p><a className="ws-link" href={`#/workspaces/${workspaceId}/incidents/${linked.id}`}>Open incident:{" "}{linked.title} ↗</a></p>}
        </details>}
      </section>
      {data && <div hidden={section !== "benchmark"}>
        <TEPBenchmark data={data} datasets={datasets} onSelect={ids => { compare(ids); setSection("execution"); }} />
      </div>}
      <div hidden={section !== "report"}><ExperimentReport experiment={saved} dirty={dirty} /></div>
      </>}
    </>}
  </div>;
}

function TaskRow({ task, workspaceId, checked, disabled, onSelect }: { task: ExperimentTask; workspaceId: string; checked: boolean; disabled: boolean; onSelect: (checked: boolean) => void }) {
  const behavior = task.metrics?.behavior, labelled = task.metrics?.labelled;
  const value = (v: number | null | undefined) => v == null ? "—" : number(v);
  const [expanded, setExpanded] = useState(false);
  return <>
    <tr aria-selected={checked}>
      <td><label><input type="checkbox" aria-label={tr("Compare task {0}", {0: task.id.slice(0,8)})} checked={checked}
        disabled={disabled || task.status !== "succeeded"} onChange={e => onSelect(e.target.checked)} />{algorithms[task.algorithm]}</label>
        <small>{taskParameters(task)}</small></td>
      <td>{task.datasetName}<small>{task.config.analysisRange.join("–")} s</small></td>
      <td><span className={`experiment-status ${task.status}`}>{tr(task.status)}</span>
        {task.result_id && <a className="ws-link" href={withPlantRun(`#/workspaces/${workspaceId}/analysis/${task.result_id}`)}>Analysis ↗</a>}
        {task.error && <p className="ws-error">{task.error}</p>}
      </td>
      <td>{behavior?.firstDetection?.toLocaleString("en") ?? "—"}</td>
      <td>{behavior ? `${behavior.alarmIntervalCount} · ${behavior.alarmDuration.toLocaleString("en")} s` : "—"}</td>
      <td>{value(behavior?.coverageFraction)}</td><td>{value(behavior?.alarmFraction)}</td>
      <td><button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
        {labelled ? `F1 ${value(labelled.sample.f1)}` : "Metrics"}</button></td>
    </tr>
    {expanded && <tr><td colSpan={8}>
      <p>Batch {task.run_id.slice(0,8)} · Revision {task.experimentRevision} · Task {task.id.slice(0,8)}</p>
      <p>Alarm / valid / abstained samples {behavior ? `${behavior.alarmSamples} / ${behavior.validSamples} / ${behavior.abstainedSamples}` : "—"}
        {" "}· Compute / wall time {value(behavior?.durationMs)} / {value(task.duration_ms)} ms
        {" "}· Main variables {behavior?.relatedSignals.slice(0, 3).join(", ") || "—"}</p>
      {labelled ? <div>
        <p>Labels v{labelled.version} · TP / FP / TN / FN {labelled.sample.TP} / {labelled.sample.FP} / {labelled.sample.TN} / {labelled.sample.FN}</p>
        <p>Precision {value(labelled.sample.precision)} · Recall {value(labelled.sample.recall)} · F1 {value(labelled.sample.f1)}
          {" "}· False alarm rate {value(labelled.sample.falseAlarmRate)}</p>
        <p>{labelled.sample.evaluatedSamples} evaluated · {labelled.sample.unlabelledSamples} unknown · {labelled.sample.labelledAbstainedSamples} labelled abstain</p>
        <p>Events · {labelled.event.detectedEvents} detected · {labelled.event.missedEvents} missed · {labelled.event.unobservedEvents} unobserved
          {" "}· {labelled.event.falseAlarmEvents} false alarms · First delay {value(labelled.event.firstDetectionDelay)} s</p>
        <small>{labelled.source}</small>
      </div> : behavior && <p>Unlabelled · behavior only</p>}
    </td></tr>}
  </>;
}
