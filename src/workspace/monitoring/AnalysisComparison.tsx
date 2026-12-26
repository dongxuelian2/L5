import { errorMessage, t as tr } from "../../lib/text";
import { useEffect, useState } from "react";
import { api, message } from "../api";
import { Plot, Timeline } from "../Charts";
import { number, type AnalysisResult, type Dataset, type Job } from "../types";

export function AnalysisComparison({jobs,datasets}:{jobs:Job[];datasets:Dataset[]}) {
  const [ids,setIds]=useState<string[]>([]),[results,setResults]=useState<AnalysisResult[]>([]),[error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController(); setError("");
    Promise.all(ids.map(id=>api<AnalysisResult>(`/analyses/${id}`,undefined,"GET",controller.signal))).then(data => { if (!controller.signal.aborted) setResults(data); }).catch(e=>{if(!controller.signal.aborted)setError(message(e));});
    return ()=>controller.abort();
  },[ids.join(",")]);
  return <details className="ws-panel"><summary>Compare saved algorithms and parameters</summary><div className="ws-option-grid">{jobs.map(j=><label key={j.id}><input type="checkbox" checked={ids.includes(j.id)} onChange={e=>setIds(e.target.checked?[...ids,j.id]:ids.filter(id=>id!==j.id))} />{j.name} · {j.id.slice(0,6)}</label>)}</div>{error&&<p className="ws-error" role="alert">{errorMessage(error)}</p>}
    {results.length>0&&<><div className="ws-table-scroll"><table><thead><tr><th>Run</th><th>Dataset / window</th><th>Threshold</th><th>Alarm samples</th><th>First alarm</th><th>Abstained</th><th>Peak score</th></tr></thead><tbody>{results.map(r=><tr key={r.id}><td><a className="ws-link" href={`#/workspaces/${r.workspaceId}/analysis/${r.id}`}>{r.name}</a></td><td>{datasets.find(d=>d.id===r.datasetId)?.name} · {r.config.analysisRange.join("–")}s</td><td>{number(r.threshold)}</td><td>{r.summary.flaggedSamples}</td><td>{r.summary.firstDetection??"None"}</td><td>{r.summary.abstainedSamples??0}</td><td>{number(r.summary.peakScore)}</td></tr>)}</tbody></table></div><p className="ws-muted">Each plot uses its own calibrated score scale. Compare runs on matching data windows for an algorithm comparison.</p>
      {[...new Set(results.map(r => r.datasetId))].map(id => {
        const dataset = datasets.find(d => d.id === id);
        if (!dataset) return null;
        const runs = results.filter(r => r.datasetId === id);
        const first = Math.min(...runs.map(r => r.config.analysisRange[0]));
        const last = Math.max(...runs.map(r => r.config.analysisRange[1]));
        return <section key={id}><h3>{dataset.name}</h3>
          <Timeline axis={dataset.metadata.time} start={first} end={last} storageKey={`compare.${id}.${first}.${last}`}>
            {runs.map(r => <Plot key={r.id} title={`${r.name} · ${tr(r.algorithmLabel)}`}
              times={r.times} values={r.scores.map((s,i) => r.states?.[i] === "abstain" ? null : s)}
              intervals={r.intervals} threshold={r.threshold} axis={dataset.metadata.time} />)}
          </Timeline>
        </section>;
      })}
    </>}
  </details>;
}
