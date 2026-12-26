import { useCallback, useEffect, useId, useRef, useState } from "react";
import { downloadFile } from "../../lib/download";
import { api, go, message } from "../api";
import { number, type Dataset, type Series, type Signal } from "../types";
import { PlantDiagram } from "./PlantDiagram";
import { PlantMeasurements, PlantSample, unitLabel, type OperatingPlot } from "./PlantMeasurements";
import "./plant.css";

type Settings = Record<"durationSeconds" | "onsetSeconds" | "interventionSeconds" | "seed", number> & { gain?: number };
type Scenario = { id: string; title: string; mechanism: string; comparison: string; settings: Settings; operatingPlots: OperatingPlot[] };
type Plant = {
  id: string; name: string; equipment: string[]; connection: string; mode: string; version: string;
  sampleSeconds: number; scenarios: Scenario[];
};
type Report = {
  diagnosis: { hypothesis: string; start: number; cutoff: number } | null;
  signatureDistances: Record<string, number>;
  comparison: Record<string, Record<string, number>>; comparisonColumns: Record<string, string>;
  detection: { normal: { alarmSamples: number; observedSamples: number }; events: { delay: number | null }[] };
};
type Result = {
  signals: string[]; datasets: Record<string, string>; analysisId: string; experimentId: string;
  incidentId: string; report: Report;
};
type Run = {
  id: string; plantId: string; scenarioId: string; title: string; updatedAt: string; modelVersion: string;
  status: string; role?: string; latestSeconds?: number; sampleCount?: number; evaluationId?: string;
  settings: Settings; signalDefinitions: Signal[]; operatingPlots?: OperatingPlot[]; error?: string; result?: Result;
};

const active = new Set(["configured", "running", "measurements_available", "analysis_available"]);
const stateLabel: Record<string, string> = {
  configured: "Queued", running: "Running plant", measurements_available: "Measurements available",
  measurements_ready: "Measurements saved", analysis_available: "Analysis available", completed: "Investigation complete", interrupted: "Interrupted",
  cancelled: "Cancelled", failed: "Run failed",
};
const roleLabel: Record<string, string> = {
  evaluation: "Simulating the selected scenario", fit: "Running the independent normal fit",
  calibration: "Running the independent normal calibration", intervention: "Simulating the matched intervention",
  monitoring: "Scoring the measured channels",
};
const metric = (value: number) => value.toLocaleString("en", { maximumFractionDigits: 4 });
const hypothesis = (value: string) => value.replace(/-reference$/, "").replaceAll("-", " ");

function publishRun(workspaceId: string, { id, title, status }: Run) {
  window.dispatchEvent(new CustomEvent("l5:plant-run", { detail: { workspaceId, id, title, status } }));
}

function Plan({ plant, scenario, values }: { plant: Plant; scenario: Scenario; values: Settings }) {
  const time = (t: number) => Number.isFinite(t) ? `${metric(t)} s` : "—";
  return <>
    <section aria-label="Process flow">
      <div className="plant-heading"><h2>Process flow</h2><span>{plant.mode}</span></div>
      <PlantDiagram plant={plant.id} scenario={scenario.id} description={plant.connection} />
      <dl className="plant-schedule">
        <div><dt>Disturbance</dt><dd>{time(values.onsetSeconds)}</dd><dd>{scenario.mechanism}</dd></div>
        <div><dt>Intervention</dt><dd>{time(values.interventionSeconds)}</dd><dd>{scenario.comparison}
          {values.gain !== undefined && Number.isFinite(values.gain) && ` ×${metric(values.gain)}`}</dd></div>
      </dl>
    </section>
    <section>
      <div className="plant-heading"><h2>Operating measurements</h2><span>Every {plant.sampleSeconds} s</span></div>
      <div className="ws-table-scroll"><table>
        <thead><tr><th>Track</th><th>Channel</th><th>Equipment</th><th>Unit</th></tr></thead>
        <tbody>{scenario.operatingPlots.map(plot => <tr key={plot.title}>
          <th scope="row">{plot.title}</th>
          <td><code>{plot.signals.map(s => s.name).join(", ")}</code></td>
          <td>{plot.signals.map(s => s.device).join(", ")}</td>
          <td>{unitLabel(plot.signals[0].unit)}</td>
        </tr>)}</tbody>
      </table></div>
    </section>
  </>;
}

function Comparison({ report, intervention }: { report: Report; intervention: string }) {
  const { evaluation, intervention: matched } = report.comparison;
  return <section className="plant-comparison">
    <div className="plant-heading"><h2>Matched intervention</h2><span>{intervention}</span></div>
    <div className="ws-table-scroll"><table>
      <thead><tr><th>Metric</th><th>Baseline</th><th>Intervention</th><th>Change</th></tr></thead>
      <tbody>{Object.entries(report.comparisonColumns).map(([key, title]) => {
        const delta = matched[key] - evaluation[key];
        return <tr key={key}><th scope="row">{title}</th><td>{metric(evaluation[key])}</td>
          <td>{metric(matched[key])}</td><td>{delta > 0 && "+"}{metric(delta)}</td></tr>;
      })}</tbody>
    </table></div>
  </section>;
}

export function PlantWorkspace({ workspaceId, runId, datasets, onChanged }: {
  workspaceId: string; runId?: string; datasets: Dataset[]; onChanged: () => void;
}) {
  const path = `/workspaces/${workspaceId}/plants`;
  const route = `workspaces/${workspaceId}/plants`;
  const [plants, setPlants] = useState<Plant[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [plantId, setPlantId] = useState("");
  const [scenarioId, setScenarioId] = useState("");
  const [edit, setEdit] = useState<{ key: string; values: Settings }>();
  const [view, setView] = useState<{ runId?: string; cursor?: number; range?: [number, number] }>({});
  const setCursor = useCallback((cursor?: number) => setView(current =>
    ({ runId, cursor, range: current.runId === runId ? current.range : undefined })), [runId]);
  const setRange = useCallback((range: [number, number]) => setView(current =>
    ({ runId, range, cursor: current.runId === runId ? current.cursor : undefined })), [runId]);
  const [run, setRun] = useState<Run>();
  const [series, setSeries] = useState<{ runId: string; data: Series }>();
  const [intervention, setIntervention] = useState<{ datasetId: string; data: Series }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [pollRevision, setPollRevision] = useState(0);
  const formId = useId();
  const submit = useRef<HTMLButtonElement>(null);
  const settingsPanel = useRef<HTMLDetailsElement>(null);
  const findings = useRef<HTMLElement>(null);
  const selectedRun = run?.id === runId ? run : undefined;
  const plant = plants.find(item => item.id === (selectedRun?.plantId ?? plantId)) ?? plants[0];
  const scenario = plant?.scenarios.find(item => item.id === (selectedRun?.scenarioId ?? scenarioId)) ?? plant?.scenarios[0];
  const plots = selectedRun?.operatingPlots ?? scenario?.operatingPlots ?? [];
  const operatingSignals = [...new Set(plots.flatMap(plot => plot.signals.map(signal => signal.name)))];
  const comparisonDataset = selectedRun?.result?.datasets.intervention;
  const comparisonSignals = new URLSearchParams(operatingSignals.map(signal => ["signal", signal])).toString();

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.repeat || event.defaultPrevented) return;
      if (submit.current && !submit.current.disabled) {
        event.preventDefault();
        submit.current.click();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    if (!comparisonDataset || !comparisonSignals) return;
    const controller = new AbortController();
    void api<Series>(`/datasets/${comparisonDataset}/series?${comparisonSignals}`, undefined, "GET", controller.signal)
      .then(data => { if (!controller.signal.aborted) setIntervention({ datasetId: comparisonDataset, data }); })
      .catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [comparisonDataset, comparisonSignals, pollRevision]);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ plants: Plant[]; runs: Run[] }>(path, undefined, "GET", controller.signal)
      .then(data => { if (!controller.signal.aborted) { setPlants(data.plants); setRuns(data.runs); } })
      .catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [path, revision]);

  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let previousKey = "";
    let previousStatus = "";
    setError("");
    let readyDataset: string | undefined;
    async function poll() {
      try {
        const endpoint = `${path}/runs/${runId}`;
        const saved = await api<Run>(endpoint, undefined, "GET", controller.signal);
        if (controller.signal.aborted) return;
        setRun(saved);
        if (previousStatus !== saved.status) {
          if (previousStatus || active.has(saved.status)) publishRun(workspaceId, saved);
          setRuns(items => items.map(item => item.id === saved.id ? saved : item));
        }
        const key = `${saved.evaluationId || ""}/${saved.sampleCount || 0}`;
        if (key !== previousKey && (saved.evaluationId || saved.sampleCount || saved.status === "interrupted" || saved.status === "cancelled")) {
          const response = await api<{ series: Series | null }>(`${endpoint}/observations?view=operating`, undefined, "GET", controller.signal);
          if (controller.signal.aborted) return;
          setSeries(response.series ? { runId: saved.id, data: response.series } : undefined);
          previousKey = key;
        }
        if (saved.evaluationId && saved.evaluationId !== readyDataset) {
          readyDataset = saved.evaluationId;
          if (active.has(saved.status) || !datasets.some(d => d.id === readyDataset)) onChanged();
        }
        if (active.has(saved.status)) {
          timer = setTimeout(() => void poll(), 500);
        } else if (previousStatus) {
          onChanged();
          setRevision(value => value + 1);
        }
        previousStatus = saved.status;
      } catch (e) {
        if (!controller.signal.aborted) setError(message(e));
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, runId, pollRevision]);

  function select(item: Plant, selected = item.scenarios[0]) {
    setPlantId(item.id);
    setScenarioId(selected.id);
    setEdit(undefined);
    setSeries(undefined);
    setError("");
    if (runId) go(route);
  }

  async function start(stage = "investigation") {
    if (!scenario || busy || isRunning || !sameVersion || (unchanged && report)) return;
    const origin = window.location.hash;
    setError("");
    setBusy(true);
    try {
      const next = await api<Run>(`${path}/runs`, { scenarioId: scenario.id, settings: values, stage });
      publishRun(workspaceId, next);
      setRuns(items => [next, ...items.filter(item => item.id !== next.id)]);
      if (origin !== window.location.hash) return;
      setEdit(undefined);
      setRun(next);
      if (next.id !== runId) go(`${route}/${next.id}`);
      else setPollRevision(value => value + 1);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (!selectedRun) return;
    setBusy(true);
    try { await api(`${path}/runs/${selectedRun.id}/cancel`, {}); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }

  if (!plant || !scenario) return <p role={error ? "alert" : "status"}>{error || "Opening plant workspace…"}
    {error && <button onClick={() => setRevision(value => value + 1)}>Retry</button>}</p>;
  if (runId && !selectedRun) return <>
    <p role={error ? "alert" : "status"}>{error || "Opening saved run…"}</p>
    {error && <div className="ws-inline"><button onClick={() => setPollRevision(value => value + 1)}>Retry</button><a className="ws-link" href={`#/${route}`}>Open plants and runs</a></div>}
  </>;
  const editKey = runId ?? scenario.id;
  const values = edit?.key === editKey ? edit.values : selectedRun?.settings ?? scenario.settings;
  const isRunning = !!selectedRun && active.has(selectedRun.status);
  const unchanged = selectedRun && Object.entries(selectedRun.settings).every(([key, value]) => values[key as keyof Settings] === value);
  const result = selectedRun?.result;
  const report = result?.report;
  const delay = report?.detection.events[0]?.delay;
  const observations = series?.runId === runId ? series?.data : undefined;
  const matched = intervention?.datasetId === comparisonDataset ? intervention?.data : undefined;
  const gain = selectedRun?.settings.gain;
  const interventionName = `${scenario.comparison}${gain === undefined ? "" : ` ×${metric(gain)}`}`;
  const evaluationId = result?.datasets.evaluation ?? selectedRun?.evaluationId;
  const dataset = datasets.find(item => item.id === evaluationId);
  const signalIds = dataset?.metadata.columns.filter(column => operatingSignals.includes(column.name)).map(column => column.id).filter(Boolean);
  const context = new URLSearchParams();
  if (selectedRun) {
    context.set("plantRun", selectedRun.id);
    context.set("plant", selectedRun.plantId);
    context.set("modelVersion", selectedRun.modelVersion);
    if (evaluationId) context.set("dataset", evaluationId);
    (result?.signals ?? selectedRun.signalDefinitions.map(signal => signal.name)).forEach(signal => context.append("signal", signal));
    if (report && result) Object.entries({ analysis: result.analysisId, experiment: result.experimentId, incident: result.incidentId })
      .forEach(([key, value]) => context.set(key, value));
    if (report?.diagnosis) {
      context.set("start", String(report.diagnosis.start));
      context.set("end", String(report.diagnosis.cutoff));
    }
  }
  const interventionContext = new URLSearchParams(context);
  if (comparisonDataset) interventionContext.set("dataset", comparisonDataset);
  const explorerContext = new URLSearchParams(context);
  explorerContext.delete("signal");
  operatingSignals.forEach(signal => explorerContext.append("signal", signal));
  const cursor = view.runId === runId ? view.cursor : undefined;
  if (observations?.times.length && view.runId === runId) {
    const [start, end] = view.range ?? [observations.times[0], observations.times.at(-1)!];
    if (view.range || cursor !== undefined) {
      explorerContext.set("start", String(start));
      explorerContext.set("end", String(end));
    }
    if (cursor !== undefined && cursor >= start && cursor <= end) explorerContext.set("at", String(cursor));
  }
  const workspace = `#/workspaces/${workspaceId}`;
  const sameVersion = !selectedRun || selectedRun.modelVersion === plant.version;
  const hasSeries = observations && observations.times.length > 0;
  const configured = !selectedRun || !unchanged;
  const actionLabel = busy ? "Submitting…" : configured ? "Run investigation" :
    selectedRun.status === "measurements_ready" ? "Complete investigation" : "Resume investigation";
  const reportLink = report && result && <a className={unchanged ? "ws-primary" : "ws-link"} aria-label="Export investigation report"
    download href={`/api/incidents/${result.incidentId}/report.html?download=1`}>
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 1v9 M4 6l4 4 4-4 M2 10v4h12v-4" />
    </svg>Export report
  </a>;
  return <section className="plant-workbench" aria-label="Plant operation">
    <form id={formId} className="plant-toolbar" onSubmit={event => { event.preventDefault(); void start(); }}>
      <label>Plant<select aria-label="Plant" value={plant.id} disabled={busy}
        onChange={e => select(plants.find(item => item.id === e.target.value)!)}>
        {plants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Operating scenario<select aria-label="Operating scenario" value={scenario.id} disabled={busy}
        onChange={e => select(plant, plant.scenarios.find(item => item.id === e.target.value)!)}>
        {plant.scenarios.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      <div className="plant-actions">
        {selectedRun && <span className="plant-status" role="status" data-status={selectedRun.status}>
          {isRunning && selectedRun.role ? roleLabel[selectedRun.role] ?? "Simulating a reference" : stateLabel[selectedRun.status]}
          {isRunning && selectedRun.latestSeconds !== undefined && ` · ${metric(selectedRun.latestSeconds)} s`}
        </span>}
        <button type="button" className="ws-link plant-jump" onClick={() => {
          if (findings.current) findings.current.focus();
          else if (settingsPanel.current) {
            settingsPanel.current.open = true;
            settingsPanel.current.querySelector("summary")?.focus();
          }
        }}>{report ? "Findings" : "Settings"}</button>
        {isRunning ? <button type="button" disabled={busy} onClick={() => void cancel()}>Cancel run</button> :
          unchanged && report ? reportLink : <button ref={submit} className="ws-primary" disabled={busy || !sameVersion}
            title="Run investigation (Ctrl or ⌘ + Enter)" aria-keyshortcuts="Control+Enter Meta+Enter">
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M2 1L11 6 2 11Z" fill="currentColor" /></svg>
            {actionLabel}
          </button>}
      </div>
    </form>
    {error && <p className="ws-error" role="alert">{error}
      {selectedRun && <button type="button" onClick={() => setPollRevision(value => value + 1)}>Reload run data</button>}</p>}
    {selectedRun?.error && <p className="ws-error" role="alert">{selectedRun.error}</p>}
    <div className="plant-split">
      <div className="plant-view">
        {hasSeries && selectedRun ? <PlantMeasurements key={selectedRun.id} runId={selectedRun.id} plots={plots}
          measured={observations} matched={matched} onset={selectedRun.settings.onsetSeconds}
          action={selectedRun.settings.interventionSeconds} onCursor={setCursor} onRange={setRange}>
          {signalIds?.length ? <a className="ws-link" href={`${workspace}/explorer/${signalIds.join(",")}?${explorerContext}`}>Explore signals ↗</a> : null}
          {evaluationId && <a className="ws-link" href={`${workspace}/datasets/${evaluationId}?${context}`}>Inspect measurements ↗</a>}
          {comparisonDataset && !matched && !error && <span role="status">Loading matched intervention…</span>}
        </PlantMeasurements> : evaluationId && !error ? <p role="status">Loading operating measurements…</p> :
          <Plan plant={plant} scenario={scenario} values={values} />}
        {report && <Comparison report={report} intervention={interventionName} />}
      </div>
      <aside className="plant-inspector" aria-label="Run inspector">
        {hasSeries && selectedRun && <PlantSample plots={plots} measured={observations} matched={matched} cursor={cursor} />}
        {report && result && <section aria-label="Investigation results" ref={findings} tabIndex={-1}>
          <div className="plant-heading"><h2>Investigation findings</h2></div>
          <div className="plant-findings">
            <strong>{delay == null ? "No confirmed event alarm" : `Alarm confirmed after ${number(delay)} s`}</strong>
            <p>{report.detection.normal.alarmSamples} alarm samples in {report.detection.normal.observedSamples} normal observations.</p>
            {report.diagnosis && <p>Closest reference <strong>{hypothesis(report.diagnosis.hypothesis)}</strong>
              {" "}from {metric(report.diagnosis.start)} to {metric(report.diagnosis.cutoff)} s.</p>}
            <div className="plant-links">
              <a className="ws-link" href={`${workspace}/incidents/${result.incidentId}?${context}`}>Open incident ↗</a>
              <a className="ws-link" href={`${workspace}/analysis/${result.analysisId}?${context}`}>Open detection analysis ↗</a>
              <a className="ws-link" href={`${workspace}/experiments/${result.experimentId}?${context}`}>Open experiment ↗</a>
              <a className="ws-link" href={`${workspace}/safety?${context}`}>Assess operating limits ↗</a>
              {!unchanged && reportLink}
            </div>
          </div>
          <details><summary>Diagnostic residuals and exports</summary>
            <div className="plant-findings">
              {Object.entries(report.signatureDistances).map(([key, value]) =>
                <div className="plant-row" key={key}>{hypothesis(key)} <strong>{metric(value)}</strong></div>)}
              <a className="ws-link" href={`${workspace}/datasets/${result.datasets.intervention}?${interventionContext}`}>Intervention measurements ↗</a>
              <button onClick={() => downloadFile(`${selectedRun.scenarioId}-evidence.json`, JSON.stringify(report, null, 2))}>Export evidence JSON</button>
            </div>
          </details>
        </section>}
        <details key={editKey} open={!selectedRun} ref={settingsPanel} className="plant-settings">
          <summary>Run settings and plant equipment</summary>
          <div className="plant-fields">
            {selectedRun && !unchanged && <p>Changes apply to a new run. The displayed measurements belong to the saved run.</p>}
            {([["durationSeconds", "Duration (s)"], ["onsetSeconds", "Disturbance onset (s)"],
              ["interventionSeconds", "Intervention time (s)"], ["seed", "Evaluation seed"],
              ...(values.gain === undefined ? [] : [["gain", "Cooling-loop gain multiplier"]])] as [keyof Settings, string][])
              .map(([key, label]) => <label className="plant-row" key={key}>{label}
                <input type="number" form={formId} required disabled={isRunning || !sameVersion || busy}
                  step={key === "gain" ? "any" : key === "seed" ? 1 : plant.sampleSeconds}
                  min={key === "gain" ? 0.1 : key === "seed" ? 1 : 0} max={key === "gain" ? 1.5 : undefined}
                  value={Number.isFinite(values[key]) ? values[key] : ""} onInvalid={event => { event.currentTarget.closest("details")!.open = true; }}
                  onChange={event => setEdit({ key: editKey, values: { ...values, [key]: event.target.valueAsNumber } })} />
              </label>)}
            {edit?.key === editKey && <button type="button" onClick={() => setEdit(undefined)}>Reset changes</button>}
            {!isRunning && !(unchanged && (report || selectedRun.status === "measurements_ready")) &&
              <button type="button" form={formId} disabled={busy || !sameVersion} onClick={event => {
                if (event.currentTarget.form?.reportValidity()) void start("measurements");
              }}>Run measurements only</button>}
            {!sameVersion && <a className="ws-link" href={`#/${route}`}>Use the current model ↗</a>}
          </div>
          <div className="plant-findings">
            <strong>{plant.equipment.join(" · ")}</strong>
            {selectedRun && <p>{plant.mode} · {scenario.mechanism}</p>}
            <p>{plant.connection}</p>
            <p>{plant.sampleSeconds} s interval · Model <code title={selectedRun?.modelVersion || plant.version}>{(selectedRun?.modelVersion || plant.version).slice(0, 12)}</code></p>
            {plant.id === "tep" && <a className="ws-link" href={`${workspace}/tep`}>Published Tennessee Eastman histories ↗</a>}
          </div>
        </details>
        {!!runs.length && <section>
          <div className="plant-heading"><h2>Saved runs</h2><span>{runs.length}</span></div>
          <ul className="plant-runs">{runs.map(item => <li key={item.id}>
            <a aria-current={item.id === runId ? "page" : undefined} href={`#/${route}/${item.id}`}>
              <strong>{item.title}</strong>
              <span>{stateLabel[item.status]} · {new Date(item.updatedAt).toLocaleString("en")}</span>
            </a>
          </li>)}</ul>
        </section>}
      </aside>
    </div>
  </section>;
}
