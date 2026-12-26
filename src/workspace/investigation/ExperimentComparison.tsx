import { errorMessage, t as tr } from "../../lib/text";
import { useEffect, useMemo, useState } from "react";
import { api, message } from "../api";
import { Plot, SignalPlots, Timeline } from "../Charts";
import { Contributions } from "../monitoring/Results";
import { number, timeLabel, type Dataset, type TimeAxis } from "../types";
import { taskParameters, type ComparedAnalysis, type ExperimentComparisonData } from "./experimentTypes";

const kinds = { common: "Common alarm", unique: "Unique alarm", partial: "Partial agreement", uncompared: "Outside joint observation" };
type ClockGroup = ExperimentComparisonData["groups"][number];

export function ExperimentComparison({ data }: { data: ExperimentComparisonData }) {
  if (!data.analyses.length) return <p className="ws-muted">Select completed tasks to compare scores, alarms and measurements.</p>;
  return <section id="experiment-comparison" aria-label="Detailed experiment comparison">
    {data.groups.map(group => <ComparisonGroup key={group.taskIds.join(",")} group={group} analyses={data.analyses} />)}
  </section>;
}

function ComparisonGroup({ group, analyses }: { group: ClockGroup; analyses: ComparedAnalysis[] }) {
  const members = useMemo(() => analyses.filter(a => group.taskIds.includes(a.id)), [analyses, group]);
  const axis: TimeAxis = { ...members[0].dataset.metadata.time, origin: group.axisId === "utc" ? "1970-01-01T00:00:00Z" : null };
  const first = Math.min(...members.map(a => a.result.times[0] + a.offset));
  const last = Math.max(...members.map(a => a.result.times.at(-1)! + a.offset));
  const firstAlarm = Math.min(...members.map(a => a.intervals[0]?.start ?? Infinity));
  const initial = Number.isFinite(firstAlarm) ? firstAlarm : first;
  const clockLabel = (time: number) => axis.origin ? timeLabel(axis, time) : `${time.toLocaleString("en", { maximumFractionDigits: 6 })} s`;
  const [cursor, choose] = useState<number>();
  const at = cursor ?? initial;
  const x = (t: number) => 195 + (t - first) / (last - first || 1) * 730;
  const scores = useMemo(() => members.map(a => ({
    title: `${a.result.algorithmLabel} · ${a.id.slice(0, 6)}`,
    times: a.result.times.map(t => t + a.offset),
    values: a.result.scores.map((score, i) => a.result.states?.[i] === "abstain" ? null : score),
    threshold: a.result.threshold, intervals: a.intervals,
    gaps: a.dataset.metadata.quality?.gaps.map(g => ({ start: g.start + a.offset, end: g.end + a.offset })),
    markers: a.dataset.metadata.external?.faultOnsetSeconds == null ? [] :
      [{ time: a.dataset.metadata.external.faultOnsetSeconds + a.offset, label: "Published onset" }],
  })), [members]);
  useEffect(() => choose(value => value ?? initial), [initial]);
  return <section className="experiment-comparison">
    <div className="ws-section-heading">
      <h3>{group.axisId === "utc" ? "UTC timeline" : "Source timeline"}</h3>
      <span className="ws-muted">Each score uses its own scale. Alarm duration spans the first and last alarm samples.</span>
    </div>
    {(!group.matchingWindows || !group.matchingCoverage) && <p className="ws-notice">
      {group.matchingWindows ? "Observation coverage differs." : "Analysis windows differ."}
      {" "}Common and unique alarms use jointly evaluated time.
    </p>}
    {group.matchingInputs === false && <p className="ws-notice">Dataset content, input signals, baselines or observation policies differ between tasks.</p>}
    {group.matchingLabelSets === false && <p className="ws-notice">Tasks use different label versions for accuracy metrics.</p>}
    {members.length < analyses.length && <p className="ws-muted">This group has an independent clock.</p>}
    <Timeline axis={axis} start={first} end={last} storageKey={`experiment.${group.taskIds.join(".")}`}
      selectedTime={cursor} onSelectTime={choose} formatTime={clockLabel}>
      {scores.map((score, i) => <Plot key={members[i].id} {...score} axis={axis} height={104}
        color={["#0865ce", "#00877d", "#8452c8", "#c46313"][i % 4]} />)}
      {[...new Map(members.map(a => [a.dataset.id, a])).values()].map(a => {
        const signals = a.result.config.signalMapping ? Object.values(a.result.config.signalMapping) : a.result.config.signals;
        return <details key={a.dataset.id} open={members.length <= 3}>
          <summary>Original measurements · {a.dataset.name}</summary>
          <SignalPlots dataset={a.dataset} signals={signals.slice(0, 5)} timeOffset={a.offset} range={a.result.config.analysisRange} />
          <ExperimentSample dataset={a.dataset} signals={signals} at={at - a.offset} />
        </details>;
      })}
    </Timeline>
    <details>
      <summary>Alarm timeline and observation cursor · {timeLabel(axis, at)}</summary>
      <div className="ws-inline">
        <label>Shared observation time (clock seconds)
          <input type="number" step="any" min={first} max={last} value={at}
            onChange={e => { const v = e.target.valueAsNumber; if (v >= first && v <= last) choose(v); }} />
        </label>
        <input type="range" aria-label="Shared experiment cursor" min={first} max={last} step="any" value={at}
          onChange={e => choose(Number(e.target.value))} />
      </div>
      <div className="ws-table-scroll">
        <svg className="experiment-lanes" viewBox={`0 0 960 ${members.length*38+40}`} role="group" aria-label={"Multi-algorithm alarm timeline"}>{members.map((a, row) => <g key={a.id}><text x="0" y={row*38+26}>{a.result.algorithmLabel.slice(0,20)} · {a.id.slice(0,4)}</text><line x1="195" x2="925" y1={row*38+20} y2={row*38+20} stroke="#d8dee5" />{a.intervals.map((interval, i) => <rect key={i} role="button" tabIndex={0} aria-label={tr("{0} alarm {1} to {2}", {0: a.result.algorithmLabel, 1: interval.start, 2: interval.end})} x={x(interval.start)} y={row*38+10} width={Math.max(4, x(interval.end)-x(interval.start))} height={20} fill="#0865ce" opacity=".8" onClick={() => choose(interval.start)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(interval.start); } }} />)}</g>)}{members[0]?.dataset.metadata.external?.faultOnsetSeconds != null && <g><line x1={x(members[0].dataset.metadata.external.faultOnsetSeconds+members[0].offset)} x2={x(members[0].dataset.metadata.external.faultOnsetSeconds+members[0].offset)} y1={0} y2={members.length*38} stroke="#00877d" strokeDasharray="3 3" /><text x={x(members[0].dataset.metadata.external.faultOnsetSeconds+members[0].offset)+4} y="12">Published onset</text></g>}<line x1={x(at)} x2={x(at)} y1={0} y2={members.length*38} stroke="#b3540e" strokeDasharray="4 3" /><text x="195" y={members.length*38+25}>{timeLabel(axis, first)}</text><text x="925" textAnchor="end" y={members.length*38+25}>{timeLabel(axis, last)}</text></svg>
      </div>
    </details>
    <details><summary>Common and unique alarm intervals ·{" "}{group.segments.length}</summary><div className="ws-table-scroll"><table><thead><tr><th>Classification</th><th>Start / end</th><th>Detected by task</th></tr></thead><tbody>{group.segments.map((segment, i) => <tr key={i}><td>{kinds[segment.kind]}</td><td><button onClick={() => choose(segment.start)}>{timeLabel(axis, segment.start)} → {timeLabel(axis, segment.end)}</button></td><td>{segment.analysisIds.map(id => `${members.find(a => a.id === id)?.result.algorithmLabel} ${id.slice(0,6)}`).join(" · ")}</td></tr>)}</tbody></table></div></details>
    {group.agreement.length > 0 && <details><summary>Alarm agreement on exact shared observations</summary><div className="ws-table-scroll"><table><thead><tr><th>Task pair</th><th>Joint observations</th><th>State agreement</th><th>Alarm Jaccard</th></tr></thead><tbody>{group.agreement.map(pair => <tr key={`${pair.left}-${pair.right}`}><td>{pair.left.slice(0,6)} / {pair.right.slice(0,6)}</td><td>{pair.jointSamples}</td><td>{pair.agreement == null ? "Undefined" : number(pair.agreement)}</td><td>{pair.alarmJaccard == null ? "Undefined · no alarm union" : number(pair.alarmJaccard)}</td></tr>)}</tbody></table></div></details>}
    {members.map(a => <details key={a.id}>
      <summary>{a.result.algorithmLabel} · {a.id.slice(0, 6)} · {taskParameters(a.task)} · Contributions</summary>
      <Contributions values={a.result.signalContributions} signals={a.result.relatedSignals} metric={a.result.contributionMetric} />
    </details>)}
  </section>;
}

function ExperimentSample({ dataset, signals, at }: { dataset: Dataset; signals: string[]; at: number }) {
  type Sample = { time: number; values: Record<string, number | null>; provenance?: Record<string, string>; observed?: Record<string, boolean> };
  const [sample, setSample] = useState<Sample | null>(null), [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController(); setSample(null); setError("");
    if (at < dataset.metadata.time.start || at > dataset.metadata.time.end) return;
    const query = new URLSearchParams({ at: String(at) }); signals.forEach(signal => query.append("signal", signal));
    const timer = setTimeout(() => { void api<Sample>(`/datasets/${dataset.id}/sample?${query}`, undefined, "GET", controller.signal).then(value => { if (!controller.signal.aborted) setSample(value); }).catch(e => { if (!controller.signal.aborted) setError(message(e)); }); }, 100);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [dataset.id, at, signals.join(",")]);
  return <div aria-label={"Original measurement at shared cursor"}>{error && <p role="alert">{errorMessage(error)}</p>}{sample && <p>{dataset.metadata.transformation ? "Nearest derived dataset sample" : "Nearest original measurement"}{" "}at{" "}{timeLabel(dataset.metadata.time, sample.time)}: {Object.entries(sample.values).map(([signal, value]) => `${signal}: ${value == null ? "missing" : number(value)}${sample.provenance?.[signal] ? ` (${sample.provenance[signal]}, ${sample.observed?.[signal] ? "observed" : "processed"})` : ""}`).join(" · ")}</p>}</div>;
}
