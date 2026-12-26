import { useEffect, useRef, useState, type FormEvent } from "react";
import { t as tr } from "../../lib/text";
import { errorMessage } from "../../lib/text";
import { api, go, message } from "../api";
import { dateLabel, type Dataset } from "../types";
import { CalibrationResults } from "./CalibrationResults";
import type { CalibratedTwin, CalibrationCatalog, CalibrationConfig, CalibrationRun, ObservationReference, ParameterChoice } from "./calibrationTypes";
import "./calibration.css";

export function observationReference(dataset: Dataset): ObservationReference {
  const names=dataset.metadata.columns.map(c=>c.name);
  return {datasetId:dataset.id,range:[dataset.metadata.time.start,dataset.metadata.time.end],unitsConfirmed:false,
    mapping:Object.fromEntries(["level1","level2","pump","valve"].filter(k=>names.includes(k)).map(k=>[k,k]))};
}

function ObservationEditor({ title, datasets, value, onChange, noise, onNoise }: { title: string; datasets: Dataset[]; value: ObservationReference; onChange: (v: ObservationReference)=>void; noise?: Record<string,number>; onNoise?: (v:Record<string,number>)=>void }) {
  const dataset=datasets.find(d=>d.id===value.datasetId);
  return <fieldset className="twin-observations"><legend>{title}</legend><div className="twin-window"><label>Dataset<select aria-label={`${title} ${"Dataset"}`} required value={value.datasetId} onChange={e=>{const chosen=datasets.find(d=>d.id===e.target.value);if(chosen) onChange(observationReference(chosen));}}><option value="">Choose a dataset</option>{datasets.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
    {dataset && <div className="ws-form-grid">{[0,1].map(i=><label key={i}>{tr(i===0 ? "Interval start (s)" : "Interval end (s)")}<input aria-label={`${title} ${tr(i===0 ? "Interval start (s)" : "Interval end (s)")}`} type="number" step="any" required min={dataset.metadata.time.start} max={dataset.metadata.time.end} value={value.range[i]} onChange={e=>onChange({...value,range:i===0 ? [Number(e.target.value),value.range[1]] : [value.range[0],Number(e.target.value)]})} /></label>)}</div>}</div>
    {dataset && <><div className="ws-table-scroll"><table><thead><tr><th>Model signal / SI unit</th><th>Observed column</th>{noise && <th>Noise σ</th>}</tr></thead><tbody>{["pump","valve","level1","level2","inlet","transfer","outlet"].map(key=><tr key={key}><th>{tr(key)} <small>{key==="pump" ? "%" : key==="valve" ? "fraction" : key.startsWith("level") ? "m" : "m³/s"}</small></th><td><select aria-label={`${title} ${key}`} value={value.mapping[key] || ""} onChange={e=>{const mapping={...value.mapping};if(e.target.value) mapping[key]=e.target.value;else delete mapping[key];onChange({...value,mapping,unitsConfirmed:false});}}><option value="">{tr(key==="pump" || key==="valve" ? "Use fixed command" : "Not observed")}</option>{dataset.metadata.columns.map(c=><option key={c.name} value={c.name}>{c.displayName || c.name}{c.unit ? ` · ${c.unit}` : ""}</option>)}</select></td>{noise && <td>{key!=="pump" && key!=="valve" && <input aria-label={`${key} ${"Noise σ"}`} type="number" step="any" min={1e-8} max={10} value={noise[key] ?? (key.startsWith("level") ? .002 : .0002)} onChange={e=>onNoise?.({...noise,[key]:Number(e.target.value)})} />}</td>}</tr>)}</tbody></table></div>
      <label className="twin-check"><input type="checkbox" checked={value.unitsConfirmed} onChange={e=>onChange({...value,unitsConfirmed:e.target.checked})} required />I confirm the mapped signals use the SI units shown above.</label><p className="ws-muted">Commands hold until the next observation. Use measured inputs without gaps or interpolation. Fitting skips missing outputs.</p><a className="ws-link" href={`#/workspaces/${dataset.workspace_id}/datasets/${dataset.id}`}>Open original dataset ↗</a></>}
  </fieldset>;
}

export function CalibrationWorkspace({ workspaceId, datasets, runId, initialDatasetId, experimentId }: { workspaceId: string; datasets: Dataset[]; runId?: string; initialDatasetId?: string; experimentId?: string }) {
  const empty={datasetId:"",range:[0,1] as [number,number],mapping:{},unitsConfirmed:false};
  const [setupOpen,setSetupOpen]=useState(!runId);
  const [catalog,setCatalog]=useState<CalibrationCatalog|null>(null),[runs,setRuns]=useState<CalibrationRun[]>([]),[twins,setTwins]=useState<CalibratedTwin[]>([]);
  const firstDataset=datasets.find(d=>d.id===initialDatasetId) || datasets.find(d=>d.metadata.model?.id==="coupled-tanks") || datasets[0];
  const [calibration,setCalibration]=useState<ObservationReference>(firstDataset ? observationReference(firstDataset) : empty),[validation,setValidation]=useState<ObservationReference|null>(null);
  const [parameters,setParameters]=useState<Record<string,ParameterChoice>>({}),[nominal,setNominal]=useState<Record<string,number>>({}),[noise,setNoise]=useState<Record<string,number>>({});
  const [step,setStep]=useState(.05),[budget,setBudget]=useState(80),[name,setName]=useState(""),[run,setRun]=useState<CalibrationRun|null>(null);
  const [error,setError]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0),[twinId,setTwinId]=useState("");
  const [revisions,setRevisions]=useState<CalibratedTwin[]>([]),[exported,setExported]=useState("");
  const mounted=useRef(true), initialized=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    const controller=new AbortController();
    Promise.all([api<CalibrationCatalog>(`/workspaces/${workspaceId}/calibrations/catalog`,undefined,"GET",controller.signal),api<{runs:CalibrationRun[]}>(`/workspaces/${workspaceId}/calibrations`,undefined,"GET",controller.signal),api<{twins:CalibratedTwin[]}>(`/workspaces/${workspaceId}/twins`,undefined,"GET",controller.signal)])
      .then(([c,r,t])=>{if(controller.signal.aborted)return;setCatalog(c);setRuns(r.runs);setTwins(t.twins);if(!initialized.current){setNominal(c.nominal);setParameters(Object.fromEntries(["pumpRate","connection","outlet"].map(k=>[k,{initial:c.nominal[k],lower:.01,upper:.08}])));initialized.current=true;}})
      .catch(e=>{if(!controller.signal.aborted)setError(message(e));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[workspaceId,refresh]);
  useEffect(()=>{
    if(!runId){setRun(null);return;}
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>;
    setRun(null);setError("");setSetupOpen(false);
    async function poll(){try{const next=await api<CalibrationRun>(`/workspaces/${workspaceId}/calibrations/${runId}`,undefined,"GET",controller.signal);if(controller.signal.aborted)return;setRun(next);if(["queued","running"].includes(next.status))timer=setTimeout(()=>void poll(),700);else setRefresh(v=>v+1);}catch(e){if(!controller.signal.aborted)setError(message(e));}}
    void poll();return ()=>{controller.abort();clearTimeout(timer);};
  },[workspaceId,runId]);
  useEffect(()=>{
    setRevisions([]);if(!twinId)return;
    const controller=new AbortController();api<{revisions:CalibratedTwin[]}>(`/workspaces/${workspaceId}/twins/${twinId}/revisions`,undefined,"GET",controller.signal).then(r=>{if(!controller.signal.aborted)setRevisions(r.revisions);}).catch(e=>{if(!controller.signal.aborted)setError(message(e));});return ()=>controller.abort();
  },[workspaceId,twinId,refresh]);
  const active=!!run && ["queued","running"].includes(run.status);
  async function execute(event:FormEvent){event.preventDefault();if(busy || active || !catalog)return;setBusy(true);setError("");try{
    const config:CalibrationConfig={calibration,validation,parameters,nominal,noise,integrationStep:step,maxEvaluations:budget};
    const next=await api<CalibrationRun>(`/workspaces/${workspaceId}/calibrations`,{name:name || "Coupled-tank identification",config,...(experimentId ? {experimentId} : {})});
    if(!mounted.current)return;setRuns(previous=>[next,...previous]);go(`workspaces/${workspaceId}/calibration/${next.id}`);
  }catch(e){if(mounted.current)setError(message(e));}finally{setBusy(false);}}
  function reuse(next:CalibrationRun){setSetupOpen(true);const c=next.config;setCalibration(c.calibration);setValidation(c.validation);setParameters(c.parameters);setNominal(c.nominal);setNoise(c.noise);setStep(c.integrationStep);setBudget(c.maxEvaluations);setName(next.name);}
  async function saveTwin(){if(!run)return;setBusy(true);setError("");try{const selected=twins.find(t=>t.id===twinId);const next=await api<CalibratedTwin>(`/workspaces/${workspaceId}/twins${selected ? `/${selected.id}` : ""}`,{runId:run.id,name:selected?.name || run.name,...(selected ? {expectedRevision:selected.revision} : {})},selected ? "PATCH" : "POST");if(!mounted.current)return;setTwinId(next.id);setRefresh(v=>v+1);}catch(e){if(mounted.current)setError(message(e));}finally{setBusy(false);}}
  async function exportScenario(twin:CalibratedTwin){setBusy(true);setError("");try{const scenario=await api<{id:string}>(`/workspaces/${workspaceId}/twins/${twin.id}/scenario`,{revision:twin.revision});if(mounted.current)setExported(scenario.id);}catch(e){if(mounted.current)setError(message(e));}finally{setBusy(false);}}
  return <div className="twin-workspace">
    {error && <p className="ws-error" role="alert">{errorMessage(error)}</p>}{loading && <p role="status">Loading calibration workspace…</p>}
    {!datasets.length && <div className="ws-empty"><h2>Start with observed data</h2><p>Import a tank CSV or save a coupled-tank simulation as a Dataset, then return here.</p><a href={`#/workspaces/${workspaceId}/datasets`}>Open datasets ↗</a> · <a href={`#/workspaces/${workspaceId}/models`}>Open simulations ↗</a></div>}
    <div className="twin-layout"><div className="twin-main">{catalog && !!datasets.length && <section className="ws-panel twin-setup"><div className="ws-section-heading"><h2>Identification setup</h2><button type="button" aria-expanded={setupOpen} onClick={()=>setSetupOpen(v=>!v)}>{tr(setupOpen ? "Hide setup" : "Edit setup")}</button></div>{setupOpen && <form onSubmit={e=>void execute(e)}>
      <fieldset disabled={busy || active}>
      <div className="twin-actions"><label>Calibration name<input maxLength={160} value={name} placeholder={"Coupled-tank identification"} onChange={e=>setName(e.target.value)} /></label>
        <button className="ws-primary" disabled={!Object.keys(parameters).length}>
          {busy ? "Starting identification…" : "Run numerical identification"}
        </button>
      </div>
      <ObservationEditor title={"Calibration observations"} datasets={datasets} value={calibration} onChange={setCalibration} noise={noise} onNoise={setNoise} />
      <label className="twin-check"><input type="checkbox" checked={validation!==null} onChange={e=>setValidation(e.target.checked ? empty : null)} />Add independent validation</label>
      {validation && <ObservationEditor title={"Validation observations"} datasets={datasets} value={validation} onChange={setValidation} />}
      {validation && <p className="ws-muted">Use a separate time interval with every calibrated output and both initial measured levels.</p>}
      <details><summary>Physical parameters to estimate · {Object.keys(parameters).length} selected</summary><div className="ws-table-scroll"><table><thead><tr>{["Estimate","Physical parameter","Initial guess","Lower bound","Upper bound"].map(k=><th key={k}>{tr(k)}</th>)}</tr></thead><tbody>{Object.entries(catalog.parameters).map(([key,spec])=>{const selected=parameters[key];return <tr key={key}><td><input type="checkbox" aria-label={`${"Estimate"} ${key}`} checked={!!selected} onChange={e=>setParameters(p=>{const next={...p};if(e.target.checked)next[key]={initial:nominal[key],lower:spec.min,upper:spec.max};else delete next[key];return next;})} /></td><th>{tr(spec.label)}<small> {spec.unit}</small></th>{(["initial","lower","upper"] as const).map(field=><td key={field}><input type="number" aria-label={`${key} ${tr(field)}`} disabled={!selected} required={!!selected} min={spec.min} max={spec.max} step="any" value={selected?.[field] ?? nominal[key]} onChange={e=>setParameters(p=>({...p,[key]:{...p[key],[field]:Number(e.target.value)}}))} /></td>)}</tr>;})}</tbody></table></div>
      <p className="ws-notice">Pump capacity × efficiency is a single identifiable product in this model. Estimate one factor while fixing the other. Selecting both demonstrates the ambiguity.</p></details>
      <details><summary>Original model and fixed physics</summary><p>Original predictions use these nominal coefficients. Unselected initial levels use the first mapped measurement, otherwise these fixed values. Selected initial levels are fitted only on calibration.</p><div className="ws-form-grid">{Object.entries(nominal).map(([key,value])=><label key={key}>{tr(key)}<input aria-label={`${"Nominal"} ${key}`} type="number" step="any" value={value} onChange={e=>setNominal(p=>({...p,[key]:Number(e.target.value)}))} /></label>)}</div></details>
      <details><summary>Numerical settings and noise assumptions</summary><p>Bounded nonlinear least squares assumes independent Gaussian output noise and exact actuator inputs. Noise σ sets the weight of each output during fitting.</p><div className="ws-form-grid"><label>Maximum integration step (s)<input type="number" min={.005} max={.25} step={.005} value={step} onChange={e=>setStep(Number(e.target.value))} /></label><label>Optimizer evaluation budget<input type="number" min={1} max={200} value={budget} onChange={e=>setBudget(Number(e.target.value))} /></label></div></details>
      </fieldset></form>}</section>}
      {run && <section className="ws-panel" aria-live="polite"><div className="ws-section-heading"><h2>{run.name}</h2><span className="ws-badge">{tr(`twin.job.${run.status}`)}</span></div>{!run.result && <p>{tr(`twin.stage.${run.progress.stage}`)} · {run.progress.evaluations} optimizer evaluations</p>}{active && <progress aria-label={"Identification progress"} />}{run.error && <p className="ws-error" role="alert">{errorMessage(run.error)}</p>}<div className="ws-inline"><button disabled={active || busy} onClick={()=>reuse(run)}>Reuse this setup</button>{run.result && <><select aria-label={"Save twin target"} value={twinId} onChange={e=>setTwinId(e.target.value)}><option value="">New calibrated twin</option>{twins.map(t=><option key={t.id} value={t.id}>{t.name} · r{t.revision}</option>)}</select><button className="ws-primary" disabled={busy || !run.result.optimizer.converged} onClick={()=>void saveTwin()}>{tr(twinId ? "Save next twin revision" : "Save calibrated twin")}</button></>}</div><div className="twin-source-links">{[run.config.calibration,run.config.validation].filter((r): r is ObservationReference=>!!r).map((ref,i)=><span key={i}><a href={`#/workspaces/${workspaceId}/datasets/${ref.datasetId}`}>{ref.datasetName || ref.datasetId}</a>{ref.model?.simulationId && <> · <a href={`#/workspaces/${workspaceId}/simulations/${ref.model.simulationId}`}>Source simulation ↗</a></>}</span>)}<a href={`#/workspaces/${workspaceId}/experiments${run.experimentId ? `/${run.experimentId}` : `/new/${run.config.calibration.datasetId}`}`}>{tr(run.experimentId ? "Linked experiment ↗" : "Model experiments ↗")}</a></div></section>}
      {run?.result && <CalibrationResults run={run} />}
    </div><aside className="twin-library"><section className="ws-panel"><h2>Calibration history</h2>{!runs.length && <p className="ws-muted">Completed requests and numerical results are saved locally.</p>}{runs.map(r=><a className={`twin-history ${r.id===runId ? "selected" : ""}`} href={`#/workspaces/${workspaceId}/calibration/${r.id}`} key={r.id}><strong>{r.name}</strong><span>{tr(`twin.job.${r.status}`)} · {dateLabel(r.createdAt)}</span></a>)}</section><section className="ws-panel"><h2>Digital twin library</h2><select aria-label={"Saved digital twin"} value={twinId} onChange={e=>setTwinId(e.target.value)}><option value="">Choose a saved twin</option>{twins.map(t=><option key={t.id} value={t.id}>{t.name} · r{t.revision}</option>)}</select>{revisions.map(twin=><article className="twin-revision" key={twin.revision}><h3>{twin.name} · r{twin.revision}</h3><p>{tr(`twin.status.${twin.identifiability.status}`)} · {tr(twin.validated ? "Independently evaluated" : "Not independently validated")}</p><small>{dateLabel(twin.createdAt)}</small><a href={`#/workspaces/${workspaceId}/calibration/${twin.runId}`}>Open calibration evidence ↗</a><button disabled={busy} onClick={()=>void exportScenario(twin)}>Create reusable model scenario</button></article>)}{exported && <p role="status">Calibrated scenario saved. Select it in Simulations to simulate or export observations for experiments. <a href={`#/workspaces/${workspaceId}/models`}>Open simulations ↗</a></p>}</section></aside></div>
  </div>;
}
