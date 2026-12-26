import type { TransformationLineage } from "./data/transformationTypes";
import type { ForecastStatus, MaintenanceEvent, PrognosticConfig } from "./reliability/prognosticTypes";
import { t } from "../lib/text";
export type Workspace = { id: string; name: string; created_at: string; updated_at: string; dataset_count?: number; analysis_count?: number };
export type TimeAxis = { kind: "numeric" | "datetime" | "generated" | "unix"; column: string | null; origin: string | null; start: number; end: number; sampleInterval?: number; sourceUnit?: string; naiveTimezone?: string; typicalInterval?: number | null; gapCount?: number; duplicateCount?: number; invalidTimeCount?: number; irregularCount?: number };
export type Signal = { name: string; missing: number; min: number | null; max: number | null; id?: string; displayName?: string; unit?: string; description?: string; category?: string; device?: string; tags?: string[]; logicalKey?: string };
export type TimeReference = { mode: "independent" | "reference" | "utc" | "native"; offsetSeconds?: number; referenceDatasetId?: string; utcOrigin?: string };
export type DatasetClock = { key: string; axisId: string; offset: number; label: string; reference: TimeReference };
export type QualitySpan = { start: number; end: number; count: number };
export type SignalQuality = { totalCount: number; validCount: number; finiteCount: number; missing: number; missingFraction: number; invalidTimeMeasurements: number; min: number | null; max: number | null; mean: number | null; std: number | null; missingSpans: QualitySpan[]; availableSpans: QualitySpan[] };
export type DataQuality = { totalCount: number; timedCount: number; invalidTimeCount: number; invalidTimes: { row: number; raw: string; nearbyTime?: number }[]; start: number; end: number; typicalInterval: number | null; gapThreshold: number | null; gaps: { start: number; end: number; duration: number }[]; gapCount: number; irregularCount: number; irregular: boolean; duplicateCount: number; duplicates: { time: number; count: number }[]; signals: Record<string, SignalQuality> };
export type CatalogSignal = Signal & { id: string; datasetId: string; workspaceId: string; datasetName: string; source: string; simulationId?: string; time: TimeAxis; clock: DatasetClock; quality: SignalQuality };
export type ExplorerWindow = { start: number; end: number; at: number };
export type ExplorerView = { id: string; workspaceId: string; name: string; signalIds: string[]; windows: Record<string, ExplorerWindow>; displayMode: "separate" | "overlay"; updatedAt: string };
export type ExplorerAxis = { id: string; label: string; origin: string | null; start: number; end: number; window: ExplorerWindow };
export type ExplorerSeries = { signal: CatalogSignal; times: number[]; nativeTimes: number[]; values: (number | null)[]; segmentIds: number[]; sourceRows: number; displayRows: number };
export type ExplorerData = { axes: ExplorerAxis[]; series: ExplorerSeries[] };
export type ExplorerSample = { signalId: string; status: "measured" | "processed" | "gap" | "outside" | "missing"; value: number | null; time: number; nativeTime: number; sourceIndex: number; deltaSeconds: number; duplicateCount: number; provenance?: string; observed?: boolean };
export type Ranges = { baselineRange: [number, number]; analysisRange: [number, number] };
export type ExternalRun = { kind: string; id: string; sourceDoi: string; sourceUrl: string; sourceFile: string; sourceObject: string; sha256: string; md5: string; extractedSha256: string; sequenceId: string; faultNumber: number; simulationRun: number; split: string; samples: number; features: number; sampleIntervalSeconds: number; faultOnsetSample: number | null; faultOnsetSeconds: number | null; timeConvention: string; originalColumns: string[]; processing: string[]; importedAt: string };
export type TrainingReference = { datasetId: string; range: [number, number]; signalMapping?: Record<string, string> };
export type TrainingConfig = { fit: TrainingReference; calibration: TrainingReference };
export type TestDatasetPlan = { datasetId: string; analysisRange: [number, number]; labelSetId?: string; signalMapping?: Record<string, string> };
export type Metadata = { processIdentity?: { name: string }; processRun?: { plant: string; role: string; type: string; studyId: string; operationId?: string; onsetSeconds?: number | null; interventionSeconds?: number | null }; estimation?: {runId:string; createdAt:string; source:Record<string,unknown>; request:Record<string,unknown>}; acquisition?: { sessionId: string; endpoint: string; start: string; end: string }; resilience?: ResilienceSource; recovery?: { studyId: string; strategy: string; modelId: string; modelVersion: string; status: string; disturbance: string; scope: string }; prognosticBenchmark?: { indicator: PrognosticConfig["indicator"]; load_signal: string; events: MaintenanceEvent[]; operating_periods?: [number, number][]; end_status: PrognosticConfig["endStatus"]; cutoff?: number; horizon?: number }; external?: ExternalRun; rowCount: number; columns: Signal[]; sourceColumns: string[]; ignoredColumns: string[]; missingCount: number; time: TimeAxis; notes: string[]; suggestedRanges?: Ranges; filename?: string; model?: { id: string; simulationId: string; capabilities: string[]; version?: string; name?: string; scenarioId?: string | null; scenarioVersion?: number | null; config?: Record<string, unknown>; groundTruth?: unknown; control?: {experimentId:string;controller:string;protocol:unknown;settings:unknown;solver:unknown;metrics:unknown} }; quality?: DataQuality; clock?: DatasetClock; transformation?: TransformationLineage };
export type Dataset = { id: string; workspace_id: string; name: string; metadata: Metadata; created_at: string };

export function suggestedWindows({ metadata }: Dataset): Ranges & { fitFraction: number } {
  const { time, rowCount, processRun, suggestedRanges } = metadata;
  const span = time.end - time.start;
  const step = time.typicalInterval || time.sampleInterval || span / Math.max(1, rowCount - 1);
  const onset = processRun?.onsetSeconds;
  // Plant evaluation labels include the onset tick in normal operation. A matched
  // control action can change a command on the intervention tick itself.
  const lastNormal = onset == null ? undefined : Math.min(onset, (processRun?.interventionSeconds ?? Infinity) - step);
  const split = lastNormal !== undefined && lastNormal >= time.start && lastNormal + step <= time.end
    ? lastNormal : time.start + span * .3;
  const ranges: Ranges = suggestedRanges ?? {
    baselineRange: [time.start, split], analysisRange: [Math.min(split + step, time.end), time.end],
  };
  const [start, end] = ranges.baselineRange;
  const samples = step > 0 ? Math.round((end - start) / step) + 1 : 0;
  const simulated = processRun || metadata.model || metadata.resilience;
  // Both partitions require at least 30 observations.
  return { ...ranges, fitFraction: simulated && samples >= 60 && samples < 100 ? .5 : .7 };
}

export type Series = { times: number[]; values: Record<string, (number | null)[]>; segmentIds?: Record<string, number[]>; sourceRows: number; displayRows: number };
export type Config = Ranges & { regimeRunId?: string; training?: TrainingConfig; signalMapping?: Record<string, string>; datasetId: string; signals: string[]; algorithm: string; alpha: number; variance: number; name?: string; smoothing?: number; reference?: number; window?: number; lags?: number; rate?: number; guard?: number; maxShift?: number; fitFraction?: number; minCoverage?: number; persistence?: number; requiredSignals?: string[]; observationPolicy?: "measured" | "processed"; stress?: { missingFraction?: number; noise?: number; offset?: number; seed?: number; missingSignals?: string[] } };
export type Contribution = { signal: string; value: number };
export type ExperimentSource = { experimentId: string; runId: string; taskId: string };
export type ContributionMetric = "absolute-quadratic-term" | "absolute-robust-z" | "squared-residual" | "model-leverage" | "history-contribution" | "regime-detector-specific";
export type Interval = { start: number; end: number; samples: number; peakScore: number; peakTime: number; signals: string[]; contributions?: Contribution[]; rawPeakScore?: number; threshold?: number };
export type Summary = { analysisSamples: number; baselineSamples: number; fitSamples: number; calibrationSamples: number; flaggedSamples: number; peakScore: number; firstDetection: number | null; imputedValues: { baseline: number; analysis: number }; abstainedSamples?: number; coverageFraction?: number };
export type AnalysisResult = { regimeRunId?: string; training?: Record<string, unknown>; external?: ExternalRun | null; experiment?: ExperimentSource; id: string; workspaceId: string; datasetId: string; name: string; createdAt: string; completedAt: string; durationMs: number; config: Config; algorithmLabel: string; times: number[]; scores: number[]; threshold: number; intervals: Interval[]; relatedSignals: string[]; summary: Summary; model: Record<string, unknown>; signalContributions?: Contribution[]; peakTime?: number; contributionMetric?: ContributionMetric; states?: ("normal" | "alarm" | "abstain")[]; observedFraction?: number[] };
export type Job = { id: string; workspace_id: string; dataset_id: string; name: string; config: Config; summary: Summary; created_at: string };

export type IncidentStatus = "open" | "investigating" | "resolved" | "archived";
export type IncidentSummary = { id: string; workspace_id: string; title: string; description: string; start_time: number | null; end_time: number | null; time_origin: string | null; time_axis_key?: string | null; status: IncidentStatus; conclusion: string; created_at: string; updated_at: string; analysis_count?: number; interval_count?: number };
export type IncidentSource = { kind: "dataset" | "analysis" | "interval" | "simulation" | "run" | "sensor-health" | "prognostic" | "safety-observed" | "safety-predicted"; diagnosticId?: string; episodeIndex?: number; sessionId?: string; datasetId?: string; analysisId?: string; intervalIndex?: number; simulationId?: string; runId?: string; hypothesis?: string; asOf?: number; windowStart?: number; assessmentId?: string; constraintId?: string; raw?: boolean };
export type ResilienceSource = { runId?: string; campaignId?: string; caseId?: string; modelId: string; modelVersion: string; timeAxis: "acquisition-seconds" };
export type RuntimeRun = { modelId?: string; modelVersion?: string; scenarioId?: string | null; scenarioVersion?: number | null; id: string; kind: string; request: Record<string, unknown>; result: unknown; createdAt: string };
export type SafetyIncidentEvidence = { kind: "observed" | "predicted"; raw: boolean; constraintId: string; constraintName: string; unit: string; interval: { start: number; end: number; maximumExceedance: number; peakTime: number }; asOf: number | null; forecastOrigin: number | null; timeToViolation: number | null };
export type IncidentLink = { id: string; incident_id: string; kind: IncidentSource["kind"]; reference_id: string; selector: string; created_at: string; details: { experiment?: ExperimentSource;
  resilience?: ResilienceSource; diagnosticId?: string; episodeIndex?: number;
  episode?: import("./monitoring/sensorHealthTypes").HealthEpisode; sessionId?: string; assetName?: string;
  cutoff?: number; status?: ForecastStatus; rulMedian?: number | null; title: string; datasetId?: string; analysisId?: string; algorithmLabel?: string; analysisRange?: [number, number]; signals?: string[]; contributionMetric?: ContributionMetric; intervalIndex?: number; interval?: Interval; simulationId?: string; modelId?: string; modelVersion?: string; modelName?: string; scenarioId?: string | null; scenarioVersion?: number | null; run?: RuntimeRun; observationWindow?: { asOf: number; windowStart: number; hypothesis?: string }; assessmentId?: string; safety?: SafetyIncidentEvidence; clock?: { axisId: string; offset: number } } };
export type IncidentEntry = { id: string; incident_id: string; kind: "note" | "evidence" | "hypothesis"; title: string; content: string; hypothesis_id: string | null; stance: "neutral" | "support" | "oppose"; source_link_id: string | null; observed_at: number | null; observed_axis_key?: string | null; created_at: string; updated_at: string };
export type Incident = IncidentSummary & { links: IncidentLink[]; entries: IncidentEntry[] };

export type IncidentAxis = { id: string; label: string; origin: string | null; start: number; end: number };
export type TimelineEvent = { diagnosticAssessment?: string; diagnosticSeverity?: number; rawPeakScore?: number; id: string; kind: string; title: string; axisId: string | null; start: number | null; end: number | null; peakTime?: number; peakScore?: number; analysisId?: string; intervalIndex?: number; linkId?: string | null; entryId?: string; recordedAt?: string; updatedAt?: string; content?: string; signals?: string[]; stance?: string; observationWindow?: [number, number]; actionAt?: number; changes?: Record<string, { before: unknown; after: unknown }>; target: string; assessmentId?: string; safety?: SafetyIncidentEvidence };
export type LinkedInterval = Interval & { index: number; linkId: string };
export type IncidentAnalysis = { id: string; result: AnalysisResult; datasetId: string; datasetName: string; axisId: string; offset: number; scope: string; linkId: string; intervals: LinkedInterval[]; observedSpans: [number, number][] };
export type ComparisonSegment = { start: number; end: number; kind: "common" | "unique" | "partial" | "uncompared"; analysisIds: string[] };
export type IncidentComparisonGroup = { axisId: string; analysisIds: string[]; segments: ComparisonSegment[]; common: ComparisonSegment[]; unique: ComparisonSegment[]; firstDetection: number | null; firstAlarmSpread: number | null };
export type IncidentView = { incident: Incident; workspace: Workspace; generatedAt: string; axes: IncidentAxis[]; primaryAxisId: string; events: TimelineEvent[]; analyses: IncidentAnalysis[]; comparisons: IncidentComparisonGroup[]; datasets: Dataset[] };
export type IncidentSelection = { axisId: string; start: number; end: number; at: number; eventId?: string; analysisId?: string; intervalIndex?: number; linkId?: string };
export function safetyEvidenceLabel(value: SafetyIncidentEvidence) {
  return t(value.raw ? "Raw threshold breach" : value.kind === "observed" ? "Observed constraint violation" : "Predicted constraint violation");
}
export function safetyEvidenceSummary(value: SafetyIncidentEvidence) {
  const { interval, unit, asOf, forecastOrigin, timeToViolation } = value;
  const parts = [safetyEvidenceLabel(value), `${number(interval.start)}–${number(interval.end)} s`, `${"Maximum exceedance"} ${number(interval.maximumExceedance)} ${unit}`];
  if (asOf != null) parts.push(`${"Forecast observation cutoff (s)"} ${number(asOf)}`);
  if (forecastOrigin != null && forecastOrigin !== asOf) parts.push(`${"Forecast origin (s)"} ${number(forecastOrigin)}`);
  if (timeToViolation != null) parts.push(`${"Time to violation (s)"} ${number(timeToViolation)}`);
  return parts.join(" · ");
}
export function safetyAssessmentHref(workspaceId: string, assessmentId: string) {
  return `#/workspaces/${workspaceId}/safety/${assessmentId}`;
}
export function axisLabel(axis: { id: string; label: string; origin: string | null }, datasets: Dataset[] = []) {
  if (axis.origin || axis.id === "utc") return "UTC absolute time";
  if (axis.label === "Transformation source clock" && datasets.some(d => d.metadata.transformation && d.metadata.clock?.axisId === axis.id)) return "Transformation source clock";
  return axis.id.startsWith("incident:") ? "Independent incident time axis" : axis.label;
}
export function timelineTitle(event: TimelineEvent, view: IncidentView) {
  if (event.kind === "alarm") {
    const analysis = view.analyses.find(a => a.id === event.analysisId);
    if (analysis) return t("{0} · Anomaly interval", {0: t(analysis.result.algorithmLabel)});
  }
  if (event.id.startsWith("truth:")) {
    const source = view.datasets.find(d => d.id === event.id.slice(6))?.metadata.external;
    if (source) return t("Published dataset fault {0} · sample {1}", {0: source.faultNumber, 1: source.faultOnsetSample});
  }
  return ["status", "conclusion", "experiment", "investigation"].includes(event.kind) ? t(event.title) : event.title;
}
export function incidentAxis(axis: IncidentAxis): TimeAxis { return { ...axis, kind: axis.origin ? "datetime" : "numeric", column: null }; }
export function datasetClock(dataset: Dataset) {
  if (dataset.metadata.clock) return dataset.metadata.clock;
  const origin = dataset.metadata.time.origin;
  return { axisId: origin ? "utc" : dataset.metadata.model ? `simulation:${dataset.metadata.model.simulationId}` : `dataset:${dataset.id}`, offset: origin ? new Date(origin).getTime() / 1000 : 0 };
}

export function signalLabel(signal: Signal) { return `${signal.displayName || signal.name}${signal.unit ? ` (${signal.unit})` : ""}`; }
export function namedSignal(dataset: Dataset, name: string) { const signal = dataset.metadata.columns.find(c => c.name === name); return signal ? signalLabel(signal) : name; }
export function datasetTimeLabel(dataset: Dataset, value: number) {
  const clock = datasetClock(dataset);
  return clock.axisId === "utc" ? timeLabel({ ...dataset.metadata.time, origin: "1970-01-01T00:00:00Z" }, value+clock.offset) : timeLabel(dataset.metadata.time, value);
}

export function number(value: number) {
  return value === 0 ? "0" : Math.abs(value) >= 10000 || Math.abs(value) < .001 ? value.toExponential(2) : Number(value.toPrecision(5)).toLocaleString("en");
}
export function timeLabel(axis: TimeAxis, value: number) {
  if (axis.origin) return new Date(new Date(axis.origin).getTime() + value * 1000).toISOString().replace("T", " ").replace(".000Z", " UTC");
  return `${number(value)} s`;
}
export function dateLabel(value: string) { return new Date(value).toLocaleString("en"); }
