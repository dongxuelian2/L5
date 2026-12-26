import { useMemo, useState } from "react";
import { t as tr } from "../../lib/text";
import { errorMessage } from "../../lib/text";
import { downloadFile } from "../../lib/download";
import { api, message } from "../api";
import { Plot, Timeline } from "../Charts";
import { IncidentLinkDialog } from "../investigation/IncidentLinkDialog";
import { number, type Dataset } from "../types";
import { controllerName, type ControlBranch, type ControlExperiment, type ControllerKind } from "./controlTypes";

const colors:Record<ControllerKind,string>={"open-loop":"#c03f37",pi:"#00877d",mpc:"#0865ce"};
// Explicit zero-order holds prevent command/setpoint ramps being invented by SVG.
function held(rows:Record<string,number>[],key:string){const times:number[]=[],values:number[]=[];rows.forEach((r,i)=>{if(i){times.push(r.t);values.push(rows[i-1][key]);}times.push(r.t);values.push(r[key]);});return {times,values};}
function TankDiagram({branch,index,height}:{branch:ControlBranch;index:number;height:number}){
  const row=branch.rows[index];
  return <svg viewBox="0 0 500 175" className="control-tanks" role="img" aria-label={"Tank levels and current actuator commands"}>
    <defs>{[1,2].map(j=><clipPath key={j} id={`tank-${branch.controller}-${j}`}><rect x={j===1?95:310} y="20" width="90" height="115" rx="3"/></clipPath>)}</defs>
    <path d="M35 135V45H95 M185 112H310 M400 120H465" stroke="#586779" strokeWidth="4" fill="none"/>
    {[1,2].map(j=>{const x=j===1?95:310,level=row[`level${j}`];return <g key={j}><rect x={x} y="20" width="90" height="115" rx="3" fill="#ffffff" stroke="#586779"/><rect x={x} y={135-Math.min(1,Math.max(0,level/height))*115} width="90" height={Math.min(1,Math.max(0,level/height))*115} fill={j===1?"#c0e0f7":"#8ed9d0"} clipPath={`url(#tank-${branch.controller}-${j})`}/><text x={x+45} y="60" textAnchor="middle" fill="#26374b" fontSize="16">{number(level)} m</text><text x={x+45} y="155" textAnchor="middle" fill="#586779" fontSize="10">LT-10{j}</text></g>;})}
    <circle cx="35" cy="90" r="15" fill="#f4f6f9" stroke="#0865ce"/><path d="m29 98 15-8-15-8Z" fill="#0865ce"/><text x="3" y="162" fill="#0865ce" fontSize="10">{number(row.pump)} %</text><path d="m232 102 20 20v-20l-20 20Z" fill="#ffffff" stroke="#0865ce"/><text x="244" y="145" textAnchor="middle" fill="#0865ce" fontSize="10">CV {number(row.valve)}</text>
  </svg>;
}

export function ControlResults({experiment:r,onSaved}:{experiment:ControlExperiment;onSaved:(dataset:Dataset,controller:ControllerKind)=>void}){
  const [kind,setKind]=useState<ControllerKind>(r.results.find(b=>b.controller==="mpc")?.controller||r.results[0].controller),[cursor,setCursor]=useState(0);
  const [start,setStart]=useState(0),[end,setEnd]=useState(r.config.duration),[physical,setPhysical]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[dataset,setDataset]=useState<Dataset|null>(null),[link,setLink]=useState(false);
  const branch=r.results.find(b=>b.controller===kind)!,rows=branch.rows,times=rows.map(v=>v.t);
  const [hover, setHover] = useState<number | null>(null);
  const inspection = hover ?? cursor;
  let index = times.findIndex(t => t >= inspection);
  if (index < 0) index = times.length - 1;
  else if (index && inspection - times[index - 1] < times[index] - inspection) index--;
  const decision=[...branch.decisions].reverse().find(d=>d.time<=times[index])||branch.decisions[0];
  const selected=rows[index],c=r.protocol.constraints;
  const exportBase=`/api/workspaces/${r.workspaceId}/control/${r.id}`;
  async function saveDataset(){setBusy(true);setError("");try{const d=await api<Dataset>(`/workspaces/${r.workspaceId}/control/${r.id}/dataset`,{controller:kind});setDataset(d);onSaved(d,kind);}catch(e){setError(message(e));}finally{setBusy(false);}}
  const datasetId=dataset?.id||r.datasets[kind];
  const axis={kind:"numeric" as const,column:"t",origin:null,start:0,end:r.config.duration};
  const markers=[...(r.config.fault!=="healthy"?[{time:r.config.start,label:"Fault onset"}]:[]),...r.protocol.disturbances.flatMap(d=>[{time:d.start,label:"Disturbance start"},{time:d.end,label:"Disturbance end"}])];
  const tracks = useMemo(() => {
    return ([["level2", "Tank 2 measured level", "m"], ["level1", "Tank 1 measured level", "m"],
      ["pump", "Pump command", "%"], ["valve", "Connection valve opening", "fraction"],
      ["error", "Tank 2 tracking error", "m"]] as const).map(([key, label, unit], i) => {
      const level = key.startsWith("level");
      const actuator = key === "pump" || key === "valve";
      const [base, ...overlays] = r.results.map(b => ({
        times, values: (physical && level ? b.physical : b.rows).map(row => row[key]),
        title: tr(controllerName(b.controller)), color: colors[b.controller],
      }));
      if (key === "level2") overlays.push({ ...held(rows, "reference"), title: "Tank 2 reference", color: "#b3540e" });
      if (level || actuator) for (const bound of ["Min", "Max"]) {
        const constraint = level ? `level${bound}${key.at(-1)}` : `${key}${bound}`;
        const name = level ? "Operational level bounds" : "Actuator bounds";
        overlays.push({ times, values: times.map(() => c[constraint]!), color: level ? "#a34934" : "#586779",
          title: `${name} · ${tr(bound === "Min" ? "Lower bound" : "Upper bound")}` });
      }
      return <Plot key={key} title={`${tr(physical && level ? label.replace("measured", "physical") : label)} (${unit})`}
        axis={axis} times={times} values={base.values} color={base.color} overlays={overlays} stepAfter={actuator}
        markers={i ? markers.map(marker => ({ ...marker, label: "" })) : markers} />;
    });
  }, [r, kind, physical]);
  return <section className="control-results">
    <div className="ws-section-heading"><div><span className="ws-kicker">SAVED CONTROL EXPERIMENT</span><h2>{r.name}</h2></div><div className="ws-inline"><a className="ws-link" href={`${exportBase}/results.csv?download=1`}>Export CSV</a><button type="button" onClick={()=>downloadFile(`l5-control-${r.id}.json`,JSON.stringify(r,null,2))}>Export numerical evidence (JSON)</button><a className="ws-primary" href={`${exportBase}/report.html`} target="_blank" rel="noreferrer">Open comparison report ↗</a></div></div>
    <p className="ws-notice">Measured tracking and physical safety are evaluated separately. Null settling times mean the specified band and dwell were not achieved.</p>
    <div className="control-summary-cards">{r.results.map(b=><button key={b.controller} type="button" aria-pressed={kind===b.controller} style={{borderColor:kind===b.controller?colors[b.controller]:undefined}} onClick={()=>{setKind(b.controller);setDataset(null);}}><span style={{color:colors[b.controller]}}>{tr(controllerName(b.controller))}</span><strong>{number(b.metrics.iae as number)} <small>m·s</small></strong><span>Measured tracking IAE</span><small>Solver failures / PI fallback: {b.metrics.solverFailures as number} · Maximum physical limit violation: {number(b.metrics.maxLevelViolation as number)} m</small></button>)}</div>
    <section className="ws-panel control-inspector"><div><div className="ws-inline ws-between"><h3>{tr(controllerName(kind))}</h3><span className="ws-kicker">{number(times[index])} s / {r.config.duration} s</span></div><TankDiagram branch={branch} index={index} height={Number(r.config.tankHeight)}/><div className="control-readout"><span>Reference <b>{number(selected.reference)} m</b></span><span>Tracking error <b>{number(selected.error)} m</b></span><span>Decision status <b className={decision.solver.fallback?"ws-coral":"ws-accent"}>{tr(decision.solver.status)}</b></span></div></div><div><h3>Shared timeline cursor</h3><input aria-label={"Shared timeline cursor"} type="range" min="0" max={times.length-1} value={index} onChange={e=>setCursor(times[Number(e.target.value)])}/><div className="ws-form-grid"><label>Plot start (s)<input type="number" min="0" max={end-.001} step="any" value={start} onChange={e=>setStart(Math.max(0,Math.min(end-.001,Number(e.target.value))))}/></label><label>Plot end (s)<input type="number" min={start+.001} max={r.config.duration} step="any" value={end} onChange={e=>setEnd(Math.max(start+.001,Math.min(r.config.duration,Number(e.target.value))))}/></label></div><label className="control-check"><input type="checkbox" checked={physical} onChange={e=>setPhysical(e.target.checked)}/>Show physical levels for evaluation</label><p className="ws-muted">Controllers use measured levels. Physical levels are available only for evaluation; sensor bias can make good measured tracking physically unsafe.</p><div className="ws-inline"><button disabled={busy} type="button" onClick={()=>void saveDataset()}>{busy?"Saving dataset…":datasetId?"Open saved Dataset evidence":"Save selected controller as Dataset"}</button>{datasetId&&<><a className="ws-link" href={`#/workspaces/${r.workspaceId}/datasets/${datasetId}`}>Open Dataset ↗</a><a className="ws-link" href={`#/workspaces/${r.workspaceId}/experiments/new/${datasetId}`}>Create analysis Experiment ↗</a><button type="button" onClick={()=>setLink(true)}>Link Dataset to Incident</button></>}</div>{error&&<p role="alert" className="ws-error">{errorMessage(error)}</p>}</div></section>
    <Timeline axis={axis} start={axis.start} end={axis.end} storageKey={`control.${r.id}`}
      range={[start, end]} onRangeChange={([a, b]) => { setStart(a); setEnd(b); }}
      selectedTime={cursor} onSelectTime={setCursor} onHoverTime={setHover}>
      {tracks}
    </Timeline>
    <p className="control-legend">{r.results.map(b=><span style={{color:colors[b.controller]}} key={b.controller}>● {tr(controllerName(b.controller))}</span>)}<span style={{color:"#b3540e"}}>● Tank 2 reference</span><span>Operational level bounds</span></p>
    <details className="ws-panel" open><summary>Tracking, safety and computational metrics</summary><div className="ws-table-scroll"><table><thead><tr><th>Metric</th>{r.results.map(b=><th key={b.controller}>{tr(controllerName(b.controller))}</th>)}</tr></thead><tbody>{r.metricDefinitions.map(m=><tr key={m.key}><th>{tr(m.label)} <small>({m.unit})</small></th>{r.results.map(b=><td key={b.controller}>{b.metrics[m.key]===null?"—":number(b.metrics[m.key] as number)}</td>)}</tr>)}</tbody></table></div><p className="ws-muted">Computational times vary by machine. Iteration limits count as solver failures; this solver does not certify infeasibility. Tracking error uses left-rectangle integration on the saved observation grid.</p><h3>Disturbance recovery</h3>{r.results.map(b=><p key={b.controller}>{tr(controllerName(b.controller))}: {(b.metrics.recovery as {time:number;through:number;settlingSeconds:number|null}[]).map(v=>`${v.time}s → ${v.through}s: ${v.settlingSeconds===null?"—":number(v.settlingSeconds)+"s"}`).join(" · ")||"—"}</p>)}</details>
    <details className="ws-panel"><summary>Decision evidence at shared cursor</summary><p>Measurement time {decision.measurement.t}s · Applied command {number(decision.command.pump)}% / {number(decision.command.valve)} · Decision time (ms) {number(decision.durationMs)}</p>{decision.solver.prediction?.length? <Plot title={"Current MPC prediction (Tank 2)"} axis={axis} times={decision.solver.prediction.map((_,i)=>decision.time+(i+1)*r.protocol.sampleInterval)} values={decision.solver.prediction.map(p=>p[1])} overlays={[{times:decision.solver.targets!.map((_,i)=>decision.time+(i+1)*r.protocol.sampleInterval),values:decision.solver.targets!,title:"Reference",color:"#b3540e"}]}/>:null}<pre>{JSON.stringify(decision,null,2)}</pre><div className="ws-table-scroll"><table><thead><tr><th>Time (s)</th><th>Solver status</th><th>Iterations</th><th>Primal residual</th><th>Stationarity residual</th></tr></thead><tbody>{branch.decisions.filter(d=>d.time>=start&&d.time<=end).map(d=><tr key={d.time}><td><button type="button" onClick={()=>setCursor(d.time)}>{d.time}</button></td><td>{tr(d.solver.status)}</td><td>{d.solver.iterations??"—"}</td><td>{d.solver.primalResidual==null?"—":d.solver.primalResidual.toExponential(2)}</td><td>{d.solver.stationarityResidual==null?"—":d.solver.stationarityResidual.toExponential(2)}</td></tr>)}</tbody></table></div></details>
    <details className="ws-panel"><summary>Model, protocol and numerical evidence</summary><p>The simulation applies hard actuator limits and soft predicted level bounds.</p><pre>{JSON.stringify({format:r.format,modelVersion:r.modelVersion,config:r.config,protocol:r.protocol,solver:r.solver,scenario:r.scenarioSnapshot},null,2)}</pre></details>
    {link&&datasetId&&<IncidentLinkDialog workspaceId={r.workspaceId} source={{kind:"dataset",datasetId}} draft={{title:r.name,start:0,end:r.config.duration,description:"Closed-loop control comparison"}} onClose={()=>setLink(false)}/>}
  </section>;
}
