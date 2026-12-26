import { t as tr } from "../../lib/text";
import { Plot, Timeline } from "../Charts";
import { number, type RuntimeRun } from "../types";
import type { ModelForecast } from "./modelTypes";

export function isModelForecast(value: unknown): value is ModelForecast {
  return Boolean(value && typeof value === "object" && "format" in value && value.format === "model-forecast-v1");
}

export function ModelForecastView({ forecast, runId }: { forecast: ModelForecast; runId: string }) {
  const paths = [forecast.baseline, ...forecast.branches];
  const colors = ["#c03f37", "#0865ce", "#00877d", "#b3540e", "#8452c8"];
  const axis = { kind: "numeric" as const, column: "t", origin: null, start: paths[0].times[0], end: forecast.horizon };
  return <div className="model-forecast"><p className="ws-notice">{tr(forecast.mode)}{" "}model · observed through{" "}{forecast.observedThrough}s · action at{" "}{forecast.at}s · horizon{" "}{forecast.horizon}s</p>
    <div className="ws-table-scroll"><table><thead><tr><th>Branch</th>{forecast.metricDefinitions.map(m => <th key={m.key}>{tr(m.label)} ({tr(m.unit)})</th>)}</tr></thead><tbody>{paths.map((p,i) => <tr key={i}><th>{tr(p.action) || "No intervention"}</th>{forecast.metricDefinitions.map(m => <td key={m.key}>{number(p.metrics[m.key])}</td>)}</tr>)}</tbody></table></div>
    <p className="ws-muted">{paths.map((p,i) => <span key={i} style={{ color: colors[i] }}>{i ? " · " : ""}{tr(p.action) || "Baseline"}</span>)}</p>
    <Timeline axis={axis} start={axis.start} end={axis.end} storageKey={`forecast.${runId}`}>
      {forecast.signalDefinitions.map(s => <Plot key={s.key} title={`${tr(s.label || s.tag)} (${s.unit})`}
        times={paths[0].times} values={paths[0].values[s.key]} color={colors[0]} axis={axis}
        markers={[{ time: forecast.at, label: "Action", annotation: true }]}
        overlays={paths.slice(1).map((p, i) => ({ times: p.times, values: p.values[s.key], title: tr(p.action) || "Branch", color: colors[i + 1] }))} />)}
    </Timeline>
    <p className="ws-muted">{tr(forecast.uncertainty)}</p></div>;
}

export function ModelToolResult({ run }: { run: RuntimeRun }) {
  const result = run.result as { trace?: { tool: string; result: Record<string, unknown> }[] };
  return <div>{result.trace?.map((trace,i) => <div key={i}><h3>{tr(trace.tool)}</h3><dl className="model-tool-values">{Object.entries(trace.result).map(([key,value]) => <div key={key}><dt>{tr(key)}</dt><dd>{typeof value === "number" ? number(value) : typeof value === "string" ? tr(value) : JSON.stringify(value)}</dd></div>)}</dl></div>)}</div>;
}
