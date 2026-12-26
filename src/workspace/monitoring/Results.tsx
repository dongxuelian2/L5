import { t as tr } from "../../lib/text";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plot, SignalPlots, Timeline } from "../Charts";
import { intervalWindow, keyFindings } from "./findings";
import { dateLabel, namedSignal, number, timeLabel, type AnalysisResult, type Contribution, type ContributionMetric, type Dataset, type Interval } from "../types";
import { IncidentLinkDialog } from "../investigation/IncidentLinkDialog";
import { ExternalProvenance } from "../investigation/TEPWorkspace";
import { TransformationLineage } from "../data/TransformationWorkspace";

const metrics: Record<ContributionMetric, { label: string; description: string }> = {
  "absolute-quadratic-term": { label: "Absolute covariance score term", description: "Magnitude of each centered channel times its precision-weighted residual. Signed terms sum to the squared distance." },
  "history-contribution": { get label() { return "History-based channel contribution"; }, get description() { return "Causal channel statistics use the observed sequence through this timestamp. State resets after insufficient observation coverage."; } },
  "absolute-robust-z": { get label() { return "Absolute robust z-score"; }, get description() { return "Absolute distance from the normal center, divided by the fitted robust scale. The largest value is the Max-Z score."; } },
  "squared-residual": { get label() { return "PCA-Q squared residual"; }, get description() { return "Each signal’s squared standardized residual outside the PCA model. Contributions sum to the Q score."; } },
  "model-leverage": { get label() { return "PCA-T² model-space leverage"; }, get description() { return "Absolute back-projection of the variance-scaled PCA scores. These descriptive values rank signals and do not sum to T²."; } },
  "regime-detector-specific": { get label() { return "Regime detector contributions"; }, get description() { return "Signal contributions use the detector fitted for the scoring mode. The comparison score is log1p(score) − log1p(threshold), with a limit of zero."; } },
};
export function Contributions({ values, signals, metric, label = (name: string) => name }: { values?: Contribution[]; signals: string[]; metric?: ContributionMetric; label?: (name: string) => string }) {
  const entries = values ?? signals.map(signal => ({ signal, value: null }));
  const maximum = values?.[0]?.value || 1;
  function rows(items: typeof entries, offset = 0) {
    return items.map((item, index) => <li key={item.signal}>
      <span className="ws-contribution-rank">{offset + index + 1}</span><span className="ws-contribution-name">{label(item.signal)}</span>
      {item.value !== null && <><span className="ws-contribution-bar" aria-hidden="true"><i style={{ width: `${item.value / maximum * 100}%` }} /></span><strong>{number(item.value)}</strong></>}
    </li>);
  }
  return <div className="ws-contributions">
    {metric && values && <><details><summary>{metrics[metric].label}</summary><p className="ws-muted">{metrics[metric].description}</p></details></>}
    <ol>{rows(entries.slice(0, 3))}</ol>
    {entries.length > 3 && <details><summary>{tr("All {0} signal contributions", {0: entries.length})}</summary><ol start={4}>{rows(entries.slice(3), 3)}</ol></details>}
    {!values && <p className="ws-muted">This saved run retains signal rankings. Run again to save numerical contributions.</p>}
  </div>;
}

export function ResultView({ result, dataset, signalPicker, initialIntervalIndex }: { result: AnalysisResult; dataset: Dataset; signalPicker: (selected: string[], onChange: (signals: string[]) => void) => ReactNode; initialIntervalIndex?: number }) {
  const [plotted, setPlotted] = useState(result.relatedSignals.slice(0, 3));
  const [allIntervals, setAllIntervals] = useState(false), [focused, setFocused] = useState<Interval | null>(null);
  const [linking, setLinking] = useState<{ interval: Interval; mode: "new" | "existing" } | null>(null);
  const detail = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<number>();
  const { summary } = result, axis = dataset.metadata.time;
  const findings = keyFindings(result.intervals);
  const range = focused ? intervalWindow(focused, result.config.analysisRange) : result.config.analysisRange;
  const sample = cursor === undefined ? -1 : result.times.indexOf(cursor);
  const contributions = focused ? focused.contributions : result.signalContributions;
  const related = focused ? focused.signals : result.relatedSignals;
  const peakTime = focused?.peakTime ?? result.peakTime ?? result.times[result.scores.indexOf(summary.peakScore)];
  useEffect(() => {
    if (initialIntervalIndex !== undefined && result.intervals[initialIntervalIndex]) focus(result.intervals[initialIntervalIndex]);
  }, [initialIntervalIndex]);

  function focus(interval: Interval) {
    setCursor(interval.peakTime);
    setFocused(interval);
    setPlotted((interval.contributions?.map(c => c.signal) ?? interval.signals).slice(0, 3));
    detail.current?.focus({ preventScroll: true });
    const top = detail.current?.getBoundingClientRect().top;
    if (top !== undefined && (top < 60 || top > innerHeight - 120)) detail.current?.scrollIntoView({ block: "start" });
  }

  function exportResult() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = `l5-analysis-${result.id}.json`; a.click(); URL.revokeObjectURL(url);
  }

  return <section className="ws-results" aria-label={"Analysis result"}>
    <div className="ws-section-heading">
      <div><h2>{result.name}</h2><p role="status" className="ws-muted">{!result.name.includes(dataset.name) && dataset.name + " · "}Saved {dateLabel(result.completedAt)} · {number(result.durationMs)} ms</p></div>
      <button onClick={exportResult}>Export result JSON</button>
    </div>
    <div className="ws-stats ws-result-stats"><div><strong className={result.intervals.length ? "ws-coral" : "ws-accent"}>{result.intervals.length}</strong><span>detected {result.intervals.length === 1 ? "interval" : "intervals"}</span></div><div><strong>{summary.flaggedSamples.toLocaleString("en")} / {summary.analysisSamples.toLocaleString("en")}</strong><span>samples above threshold</span></div><div><strong>{number(result.threshold)}</strong><span>fixed threshold</span></div><div><strong>{summary.firstDetection === null ? "None" : timeLabel(axis, summary.firstDetection)}</strong><span>first detected sample</span></div></div>

    <div ref={detail} className="ws-split ws-interval-detail" tabIndex={-1} role="region" aria-label="Interval details and raw signals">
      <div>
        <Timeline storageKey={`analysis.${result.id}.${focused?.start ?? "all"}`} axis={axis} start={range[0]} end={range[1]}
          selectedTime={cursor} onSelectTime={setCursor} onClearTime={() => setCursor(undefined)}>
          <Plot title={tr("{0} anomaly score", {0: tr(result.algorithmLabel)})} times={result.times} values={result.scores.map((s,i) => result.states?.[i] === "abstain" ? null : s)} axis={axis} markers={dataset.metadata.external?.faultOnsetSeconds == null ? [] : [{ time: dataset.metadata.external.faultOnsetSeconds, label: "Published fault onset" }]} gaps={dataset.metadata.quality?.gaps} threshold={result.threshold} intervals={result.intervals} color="#c03f37" />
          {summary.abstainedSamples !== summary.analysisSamples &&
            <SignalPlots dataset={dataset} signals={plotted} range={range} intervals={result.intervals}/>}
          {result.observedFraction && <Plot title={dataset.metadata.transformation && result.config.observationPolicy === "processed" ? "Available processed value fraction" : "Original sensor observation fraction"} times={result.times} values={result.observedFraction} axis={axis} threshold={result.config.minCoverage ?? .9} color="#8452c8" />}
        </Timeline>
        {result.observedFraction && <p className="ws-muted">{number((summary.coverageFraction ?? 1)*100)}% eligible · {summary.abstainedSamples ?? 0} {summary.abstainedSamples === 1 ? "abstention" : "abstentions"}. Shading marks confirmed alarms.</p>}
        {result.config.stress && ((result.config.stress.noise ?? 0) !== 0 || (result.config.stress.offset ?? 0) !== 0 || (result.config.stress.missingFraction ?? 0) > 0 || (result.config.stress.missingSignals?.length ?? 0) > 0) && <p className="ws-notice">Scores and coverage include the saved artificial perturbations. Raw curves show the original dataset.</p>}
      </div>
      <aside className="ws-inspector">
        {cursor !== undefined && <div className="ws-readout">
          <strong>{timeLabel(axis, cursor)}</strong>
          <p>{sample < 0 ? "No score at this sample" : result.states?.[sample] === "abstain" ? "Abstained" :
            "Score " + number(result.scores[sample]) + " · " + (result.states?.[sample] ?? "scored")}</p>
        </div>}
        {findings.length > 0 && <section aria-label="Key findings">
          <div className="ws-section-heading"><h3>Key findings</h3><span className="ws-muted">{findings.length} of {result.intervals.length}</span></div>
          {findings.length > 1 && <p className="ws-muted">Ranked by sample count, then peak score.</p>}
          {findings.map(interval => <button key={interval.start} className="ws-finding" onClick={() => focus(interval)}
            aria-pressed={focused === interval} aria-label={tr("Inspect interval {0} to {1} seconds", {0: number(interval.start), 1: number(interval.end)})}>
            <span><strong>{number(interval.start)} – {number(interval.end)} s</strong><span className="ws-coral">Peak {number(interval.peakScore)}</span></span>
            <small>{interval.samples} samples · {interval.signals.slice(0, 2).map(s => namedSignal(dataset, s)).join(" · ")}</small>
          </button>)}
          {focused && <button className="ws-link" onClick={() => { setFocused(null); setCursor(undefined); }}>Show full analysis window</button>}
          <div className="ws-inline incident-actions">
            <button onClick={() => setLinking({ interval: focused ?? findings[0], mode: "new" })}>Create incident</button>
            <button onClick={() => setLinking({ interval: focused ?? findings[0], mode: "existing" })}>Add to existing incident</button>
          </div>
          {!focused && findings.length > 1 && <p className="ws-muted">Uses the top interval by default.</p>}
        </section>}
        {summary.abstainedSamples !== summary.analysisSamples && <>
          <h3>{focused ? "Selected interval" : "Peak signal contributions"}</h3>
          {peakTime !== undefined && <p className="ws-muted">Peak at {timeLabel(axis, peakTime)}</p>}
          <Contributions values={contributions} signals={related} metric={result.contributionMetric} label={s => namedSignal(dataset, s)} />
          {signalPicker(plotted, setPlotted)}
        </>}
      </aside>
    </div>
    <div className="ws-section-heading"><h3>Complete anomaly record</h3><span className="ws-muted">{result.intervals.length} {result.intervals.length === 1 ? "interval" : "intervals"} · chronological order</span></div>
    {result.intervals.length ? <div className="ws-table-scroll"><table><thead><tr><th>Start</th><th>End</th><th>Samples</th><th>Peak score</th><th>Related signals at peak</th><th>Curves / incidents</th></tr></thead><tbody>{(allIntervals ? result.intervals : result.intervals.slice(0, 30)).map((interval, i) => <tr key={i}><td>{timeLabel(axis, interval.start)}</td><td>{timeLabel(axis, interval.end)}</td><td>{interval.samples}</td><td className="ws-coral">{number(interval.peakScore)}</td><td>{interval.signals.map(s => namedSignal(dataset, s)).join(" · ")}</td><td><div className="ws-inline incident-actions"><button type="button" onClick={() => focus(interval)}>Inspect</button><button type="button" onClick={() => setLinking({ interval, mode: "new" })}>Create incident</button><button type="button" onClick={() => setLinking({ interval, mode: "existing" })}>Add to existing incident</button></div></td></tr>)}</tbody></table>{result.intervals.length > 30 && <button type="button" onClick={() => setAllIntervals(!allIntervals)}>{allIntervals ? "Show first 30" : tr("Show all {0} intervals", {0: result.intervals.length})}</button>}</div> : <p className="ws-notice">No confirmed alarm intervals.{" "}{summary.abstainedSamples ? tr("{0} samples lack sufficient coverage and are excluded from normal/alarm decisions.", {0: summary.abstainedSamples}) : "Observed scores did not meet the configured alarm rule."}</p>}
    <details><summary>Training, calibration and source data</summary>
      <p>{summary.fitSamples} samples fitted the model. {summary.calibrationSamples} subsequent normal samples calibrated the threshold at α={result.config.alpha}. Alarm persistence is {result.config.persistence ?? 1} samples.</p>
      <p>{summary.imputedValues.analysis} missing measurements used normal-fit medians.</p>
    {result.experiment && <p className="ws-notice"><a className="ws-link" href={`#/workspaces/${result.workspaceId}/experiments/${result.experiment.experimentId}`}>Return to source experiment ↗</a>{" "}· run{" "}{result.experiment.runId}{" "}· task{" "}{result.experiment.taskId}</p>}
    {dataset.metadata.transformation && <><p className="ws-notice">Transformation data · observation policy:{" "}{result.config.observationPolicy === "processed" ? "processed values included in coverage" : "original observations only"}. Interpolation and fill provenance is retained.</p><TransformationLineage dataset={dataset} /></>}
    <ExternalProvenance dataset={dataset} />{result.training && <details className="ws-panel"><summary>Independent normal training / calibration / test provenance</summary><pre>{JSON.stringify(result.training, null, 2)}</pre></details>}
    </details>
    <details><summary>Saved model and parameters</summary><pre>{JSON.stringify({ config: result.config, model: result.model, summary: result.summary }, null, 2)}</pre></details>
    {linking && <IncidentLinkDialog workspaceId={result.workspaceId || dataset.workspace_id} mode={linking.mode} onClose={() => setLinking(null)} source={{ kind: "interval", analysisId: result.id, datasetId: dataset.id, intervalIndex: result.intervals.indexOf(linking.interval) }} draft={{ title: tr("{0} · {1}–{2}s anomaly investigation", {0: dataset.name, 1: number(linking.interval.start), 2: number(linking.interval.end)}), start: linking.interval.start, end: linking.interval.end, origin: axis.origin, description: tr("{0} detected anomalies; peak time {1}, related variables: {2}.", {0: tr(result.algorithmLabel), 1: timeLabel(axis, linking.interval.peakTime), 2: linking.interval.signals.map(s => namedSignal(dataset, s)).join(", ")}) }} />}
  </section>;
}
