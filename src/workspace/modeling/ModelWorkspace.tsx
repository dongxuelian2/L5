import { errorMessage, t as tr } from "../../lib/text";
import { lazy, Suspense, useEffect, useState } from "react";
import { api, go, message } from "../api";
import { dateLabel, type Dataset } from "../types";
import type { ModelDescriptor, ModelSession, Scenario } from "./modelTypes";
import { ScenarioEditor } from "./ScenarioEditor";
import { ModelSimulation } from "./ModelSimulation";
import { ModelResearch } from "./ModelResearch";
import "./models.css";

const TripLensWorkbench = lazy(() => import("./RuntimeWorkbench").then(m => ({default:m.RuntimeWorkbench})));

export function ModelWorkspace({ workspaceId, simulationId, runId, initialWindow, onSaved }: {
  workspaceId: string; simulationId?: string; runId?: string; initialWindow?: {windowStart:number;asOf:number;hypothesis?:string}; onSaved: (dataset: Dataset) => void;
}) {
  const [models,setModels] = useState<ModelDescriptor[]>([]), [scenarios,setScenarios] = useState<Scenario[]>([]), [sessions,setSessions] = useState<ModelSession[]>([]);
  const [modelId,setModelId] = useState(""), [scenario,setScenario] = useState<Scenario|null>(null), [session,setSession] = useState<ModelSession|null>(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(!!simulationId);
  const [editing, setEditing] = useState(!simulationId);
  const [editorKey, setEditorKey] = useState(0);
  const [research, setResearch] = useState(false);
  const model = models.find(m => m.modelId === modelId);
  const route = `workspaces/${workspaceId}`;
  useEffect(() => {
    const controller = new AbortController();
    const get = <T,>(path: string) => api<T>(path, undefined, "GET", controller.signal);
    Promise.all([
      get<{ models: ModelDescriptor[] }>("/models"),
      get<{ scenarios: Scenario[] }>(`/${route}/scenarios`),
      get<{ simulations: ModelSession[] }>(`/simulations?workspaceId=${workspaceId}`),
    ]).then(([catalog, saved, runs]) => {
      if (controller.signal.aborted) return;
      setModels(catalog.models);
      setScenarios(saved.scenarios);
      setSessions(runs.simulations);
      setModelId(id => id || catalog.models[0]?.modelId || "");
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [workspaceId]);

  useEffect(() => {
    if (!simulationId) {
      setSession(null);
      setOpening(false);
      setEditing(true);
      return;
    }
    if (session?.id === simulationId) return;
    const controller = new AbortController();
    setOpening(true);
    setEditing(false);
    setSession(null);
    setError("");
    api<ModelSession>(`/simulations/${simulationId}`, undefined, "GET", controller.signal).then(next => {
      if (controller.signal.aborted) return;
      setSession(next);
      setModelId(next.modelId);
      setScenario(next.scenarioSnapshot ?? null);
      setEditorKey(key => key + 1);
    }).catch(e => { if (!controller.signal.aborted) setError(message(e)); })
      .finally(() => { if (!controller.signal.aborted) setOpening(false); });
    return () => controller.abort();
  }, [simulationId, workspaceId]);

  function edit(id: string, next: Scenario | null) {
    setModelId(id);
    setScenario(next);
    setEditorKey(key => key + 1);
    setEditing(true);
    setError("");
    if (simulationId) go(`${route}/models`);
  }
  function savedScenario(next: Scenario) {
    setScenarios(previous => [next, ...previous.filter(s => s.id !== next.id)]);
    setScenario(next);
  }
  function run(next: ModelSession) {
    setSessions(previous => [next, ...previous]);
    setSession(next);
    setEditing(false);
    go(`${route}/simulations/${next.id}`);
  }
  return <div className="model-workspace">
    {error && <p className="ws-error" role="alert">{errorMessage(error)}</p>}
    {!models.length && !error && <p role="status">Loading model catalog…</p>}
    {!!models.length && <div className="model-navigation">
      <div className="model-switch" role="group" aria-label="Process model">
        {models.map(item => <button key={item.modelId} aria-pressed={item.modelId === modelId}
          title={tr(item.description)} onClick={() => { if (item.modelId !== modelId) edit(item.modelId, null); }}>
          {tr(item.name)}
        </button>)}
      </div>
      {editing && <select aria-label="Saved scenarios" value={scenario?.id ?? ""}
        onChange={e => edit(modelId, scenarios.find(s => s.id === e.target.value) ?? null)}>
        <option value="">New scenario</option>
        {scenarios.filter(s => s.modelId === modelId).map(s => <option key={s.id} value={s.id}>{s.name} · v{s.version}</option>)}
      </select>}
      <select aria-label="Saved model session" disabled={!sessions.length} value={session?.id ?? simulationId ?? ""}
        onChange={e => { if (e.target.value) go(`${route}/simulations/${e.target.value}`); }}>
        <option value="">Saved sessions ({sessions.length})</option>
        {models.map(m => <optgroup key={m.modelId} label={tr(m.name)}>
          {sessions.filter(s => s.modelId === m.modelId).map(s => <option key={s.id} value={s.id}>
            {s.title} · {s.scenarioVersion ? `v${s.scenarioVersion}` : "Direct"} · {dateLabel(s.createdAt)} · {s.id.slice(0, 6)}
          </option>)}
        </optgroup>)}
      </select>
      {session && <button onClick={() => setEditing(!editing)} aria-expanded={editing}>{editing ? "Hide scenario editor" : "Edit scenario"}</button>}
      {(session || scenario || error) && <button onClick={() => edit(modelId, null)}>New scenario</button>}
    </div>}
    {opening && <p role="status">Opening saved session…</p>}
    {model && !opening && <div hidden={!editing}>
      <p className="ws-muted">{tr(model.description)} · {model.signals.length} signals · {Object.keys(model.faults).length - 1} faults · {model.actions.length} actions</p>
      <ScenarioEditor key={editorKey} workspaceId={workspaceId} model={model} scenario={scenario}
        onSaved={savedScenario} onSelect={next => edit(next.modelId, next)} onRun={run} />
    </div>}
    {session && !opening && <>
      {session.modelId === "triplens-synthetic-18-v2" && session.modelDescriptor.capabilities.includes("diagnosis") ?
        <Suspense fallback={<p role="status">Opening investigation…</p>}>
          <TripLensWorkbench key={session.id} embedded workspaceId={workspaceId} simulationId={session.id}
            runId={runId} initialWindow={initialWindow} onSaved={onSaved} />
        </Suspense> :
        <ModelSimulation key={session.id} workspaceId={workspaceId} session={session} sessions={sessions}
          runId={runId} initialWindow={initialWindow} onSaved={onSaved} onDataset={d => setSession(s => s ? { ...s, datasetId: d.id } : s)} />}
      <details className="model-provenance"><summary>Run configuration &amp; fault truth</summary>
        <p>{session.title} · {tr(session.status)} · {tr(session.modelDescriptor.name)} v{session.modelVersion}
          {" "}· {session.rows.length} observations · seed {session.config.seed}</p>
        <p>Scenario {session.scenarioId || "Direct configuration"}{session.scenarioVersion ? ` v${session.scenarioVersion}` : ""}</p>
        <pre>{JSON.stringify({ config: session.config, groundTruth: session.groundTruth }, null, 2)}</pre>
      </details>
    </>}
    {model && <details className="model-descriptor">
      <summary>{tr(model.name)} · signals, parameters and capabilities</summary>
      <p>{tr(model.category)} · {model.modelId} · v{model.version} · {model.source.url ?
        <a className="ws-link" href={model.source.url} target="_blank" rel="noreferrer">{tr(model.source.name)} ↗</a> : tr(model.source.name)}</p>
      <p>{model.capabilities.map(c => tr(c)).join(" · ")}</p>
      <div className="ws-table-scroll"><table><thead><tr><th>Signal</th><th>Key</th><th>Unit</th></tr></thead>
        <tbody>{model.signals.map(s => <tr key={s.key}><td>{tr(s.label || s.tag)}</td><td>{s.key}</td><td>{tr(s.unit)}</td></tr>)}</tbody></table></div>
      <dl className="model-tool-values">
        <div><dt>Faults</dt><dd>{Object.values(model.faults).map(label => tr(label)).join(" · ")}</dd></div>
        <div><dt>Actions</dt><dd>{model.actions.map(a => tr(a.name)).join(" · ") || "None"}</dd></div>
        <div><dt>Investigation</dt><dd>{model.toolDefinitions.map(t => tr(t.name)).join(" · ") || "None"}</dd></div>
      </dl>
      <ul>{model.limitations.map(l => <li key={l}>{tr(l)}</li>)}</ul>
    </details>}
    <details onToggle={e => { if (e.currentTarget.open) setResearch(true); }}>
      <summary>Research across models</summary>
      {research && <ModelResearch workspaceId={workspaceId} />}
    </details>
    <div className="ws-inline model-actions">
      <a className="ws-link" href={`#/${route}/control`}>Compare controllers</a>
      <a className="ws-link" href={`#/${route}/calibration`}>Calibrate from observations</a>
      {modelId === "coupled-tanks" && <a className="ws-link" href={`#/${route}/maintenance${scenario?.modelId === modelId ?
        "?" + new URLSearchParams({ scenario: scenario.id, scenarioVersion: String(scenario.version) }) : ""}`}>Simulate progressive pump degradation</a>}
    </div>
  </div>;
}
