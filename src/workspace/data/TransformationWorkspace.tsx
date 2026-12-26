import { errorMessage, t as tr, type Message } from "../../lib/text";
import { useEffect, useRef, useState } from "react";
import { analysisPath, api, go, message } from "../api";
import { Plot, Timeline } from "../Charts";
import { dateLabel, number, signalLabel, type CatalogSignal, type Dataset } from "../types";
import type { DerivedSignal, EngineeringUnit, Transformation, TransformationConfig, TransformPreview, TransformSource } from "./transformationTypes";
import { recall } from "../Navigation";
import "./transformations.css";

const blank = (): TransformationConfig => ({ version: 1, sources: [], derived: [], grid: { mode: "intersection", intervalSeconds: 1 } });
const aliases: Record<string, string> = { C: "°C", degC: "°C", F: "°F", degF: "°F", "m3/s": "m³/s", "m3/h": "m³/h", "": "1" };
const provenanceLabels: Record<string, string> = { get missing() { return "missing"; }, measured: "measurement", interpolated: "interpolated", held: "held", aggregated: "aggregate", get "fixed-fill"() { return "fixed fill"; }, get "statistic-fill"() { return "statistic fill"; }, derived: "calculated", get nearest() { return "nearest sample"; }, get "processed-source"() { return "processed source"; } };
const shown = (value: number | null) => value == null ? "—" : number(value);

export function TransformationWorkspace({ workspaceId, datasets, definitionId, initialSignalIds, onGenerated }: {
  workspaceId: string; datasets: Dataset[]; definitionId?: string; initialSignalIds?: string; onGenerated: (dataset: Dataset) => void;
}) {
  const [catalog, setCatalog] = useState<CatalogSignal[]>([]), [units, setUnits] = useState<EngineeringUnit[]>([]), [definitions, setDefinitions] = useState<Transformation[]>([]);
  const [config, setConfig] = useState<TransformationConfig>(blank), [name, setName] = useState("Aligned process data"), [saved, setSaved] = useState<Transformation | null>(null);
  const [preview, setPreview] = useState<TransformPreview | null>(null), [generated, setGenerated] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true), [previewing, setPreviewing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [previewError, setPreviewError] = useState(""), [status, setStatus] = useState<Message | null>(null);
  const [search, setSearch] = useState(""), [nonce, setNonce] = useState(0);
  const restored = useRef("");
  const [picker, setPicker] = useState(!initialSignalIds);
  const prefix = `/workspaces/${workspaceId}`;
  function sourceFor(signal: CatalogSignal, index: number): TransformSource {
    return { signalId: signal.id, key: `s_${index + 1}`, displayName: signal.displayName || signal.name, unit: signal.unit || "",
      resampling: "linear", maxGapSeconds: Math.max((signal.time.typicalInterval || 1) * 5, .000001), duplicatePolicy: "error", missing: { method: "keep" } };
  }
  function restore(definition: Transformation) {
    setPicker(false); setConfig(definition.config); setName(definition.name); setSaved(definition); setGenerated(null); setStatus(["Opened revision {0}", {0: definition.revision}]); setError("");
  }
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([api<{ signals: CatalogSignal[] }>(`${prefix}/signals`, undefined, "GET", controller.signal), api<{ transformations: Transformation[] }>(`${prefix}/transformations`, undefined, "GET", controller.signal), api<{ units: EngineeringUnit[] }>("/units", undefined, "GET", controller.signal)])
      .then(([c, t, u]) => { if (!controller.signal.aborted) { setCatalog(c.signals); setDefinitions(t.transformations); setUnits(u.units); } })
      .catch(e => { if (!controller.signal.aborted) setError(message(e)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, datasets]);
  useEffect(() => {
    if (loading) return;
    const key = `${definitionId || "new"}:${initialSignalIds || ""}`;
    if (restored.current === key) return;
    restored.current = key;
    if (definitionId && definitionId !== "new") {
      const definition = definitions.find(d => d.id === definitionId);
      if (definition) restore(definition); else setError("Saved transformation was not found in this workspace.");
    } else {
      const previous = recall<{ selection?: { signalIds: string[] } }>(`signals.${workspaceId}`, {});
      const ids = initialSignalIds?.split(",") ?? previous.selection?.signalIds ?? [];
      const chosen = ids.map(id => catalog.find(s => s.id === id)).filter((s): s is CatalogSignal => !!s);
      const defaults = catalog.filter(s => s.datasetId === datasets[0]?.id && s.quality.validCount).slice(0, 2);
      const selected = chosen.length || definitionId ? chosen : defaults;
      const next = blank();
      next.sources = selected.map(sourceFor);
      if (next.sources.length) next.grid.intervalSeconds = Math.max(.000001, Math.min(...selected.map(s => s.time.typicalInterval || 1)));
      setConfig(next); setSaved(null); setGenerated(null); setName("Aligned process data"); setStatus(null);
      setPicker(!initialSignalIds);
    }
  }, [loading, definitionId, initialSignalIds, definitions, catalog]);
  const configKey = JSON.stringify(config);
  useEffect(() => {
    setPreviewError("");
    if (!config.sources.length) { setPreview(null); setPreviewing(false); return; }
    const controller = new AbortController(); setPreviewing(true);
    const timer = setTimeout(() => {
      api<TransformPreview>(`${prefix}/transformations/preview`, { config: JSON.parse(configKey) }, "POST", controller.signal)
        .then(data => { if (!controller.signal.aborted) setPreview(data); })
        .catch(e => { if (!controller.signal.aborted) setPreviewError(message(e)); })
        .finally(() => { if (!controller.signal.aborted) setPreviewing(false); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [workspaceId, configKey, nonce, catalog]);
  function edit(next: TransformationConfig) { setConfig(next); setStatus(null); setGenerated(null); }
  function changeSource(index: number, change: Partial<TransformSource>) { edit({ ...config, sources: config.sources.map((source, i) => i === index ? { ...source, ...change } : source) }); }
  function changeDerived(index: number, change: Partial<DerivedSignal>) { edit({ ...config, derived: config.derived.map((output, i) => i === index ? { ...output, ...change } : output) }); }
  function toggle(signal: CatalogSignal) {
    if (config.sources.some(s => s.signalId === signal.id)) edit({ ...config, sources: config.sources.filter(s => s.signalId !== signal.id) });
    else {
      let index = config.sources.length;
      while ([...config.sources, ...config.derived].some(s => s.key === `s_${index + 1}`)) index++;
      edit({ ...config, sources: [...config.sources, sourceFor(signal, index)] });
    }
  }
  async function persist(): Promise<Transformation> {
    if (saved && name === saved.name && configKey === JSON.stringify(saved.config)) return saved;
    const definition = await api<Transformation>(saved ? `/transformations/${saved.id}` : `${prefix}/transformations`, { name, config }, saved ? "PATCH" : "POST");
    setSaved(definition); setConfig(definition.config); setDefinitions(previous => [definition, ...previous.filter(d => d.id !== definition.id)]);
    return definition;
  }
  async function save(execute: boolean) {
    setBusy(true); setError("");
    try {
      const definition = await persist();
      if (execute) {
        const dataset = await api<Dataset>(`/transformations/${definition.id}/execute`, { name: tr("{0} · revision {1}", {0: name, 1: definition.revision}) });
        setGenerated(dataset); onGenerated(dataset); setStatus(["Generated {0} samples", {0: number(dataset.metadata.rowCount)}]);
      } else setStatus(["Configuration saved · revision {0}", {0: definition.revision}]);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  const selectedSignals = config.sources.map(source => catalog.find(s => s.id === source.signalId));
  const axisIds = [...new Set(config.sources.map((s, i) => (s.clock || selectedSignals[i]?.clock)?.axisId).filter(Boolean))];
  const starts = config.sources.map((source, i) => { const signal = selectedSignals[i]; return signal ? signal.time.start + (source.clock || signal.clock).offset : 0; });
  const ends = config.sources.map((source, i) => { const signal = selectedSignals[i]; return signal ? signal.time.end + (source.clock || signal.clock).offset : 0; });
  const base = starts.length ? Math.min(...starts) : 0;
  const currentExecutions = datasets.filter(d => d.metadata.transformation?.definitionId === saved?.id && d.metadata.transformation);
  const blocked = busy || !preview || previewing || !!previewError || !name.trim() || axisIds.length !== 1;
  const clocks = `#${prefix}/explorer/${config.sources.map(s => s.signalId).join(",")}?clocks=1`;
  const candidates = catalog.filter(s => `${s.datasetName} ${s.name} ${s.displayName} ${s.unit}`.toLowerCase().includes(search.toLowerCase()));
  if (loading) return <p role="status">Opening transformations…</p>;
  if (!catalog.length) return <>{error && <p className="ws-error" role="alert">{errorMessage(error)}</p>}
    <p className="ws-notice"><a className="ws-link" href={`#${prefix}/datasets`}>Import a CSV or TSV</a> or{" "}
      <a className="ws-link" href={`#${prefix}/simulations`}>save a simulation</a> to align measurements and calculate signals.</p></>;
  return <div className="transform-editor">
    <div className="transform-actions">
      <select aria-label="Saved transformation" disabled={busy} value={saved?.id || ""} onChange={e => {
        const d = definitions.find(t => t.id === e.target.value);
        if (d) restore(d); else { edit(blank()); setSaved(null); setName("Aligned process data"); setPicker(true); }
        go(`workspaces/${workspaceId}/transformations/${d?.id || "new"}`);
      }}><option value="">New configuration</option>{definitions.map(d => <option key={d.id} value={d.id}>{d.name} · revision {d.revision}</option>)}</select>
      <input aria-label="Transformation name" disabled={busy} value={name} maxLength={160} onChange={e => { setName(e.target.value); setStatus(null); }} />
      <button disabled={blocked} onClick={() => void save(false)}>Save configuration</button>
      <button className="ws-primary" disabled={blocked} onClick={() => void save(true)}>{busy ? "Saving…" : "Generate new dataset"}</button>
    </div>
    {error && <p className="ws-error" role="alert">{errorMessage(error)}</p>}
    {status && !generated && <p className="ws-muted" role="status">{tr(...status)}</p>}
    {generated && <section className="transform-output">
      <div className="ws-inline">
        <strong>{generated.name}</strong>
        <span role="status">{status && tr(...status)}</span>
        <a className="ws-link" href={`#${prefix}/datasets/${generated.id}`}>Open dataset and provenance</a>
        <a className="ws-link" href={`#${prefix}/explorer/${generated.metadata.columns.map(c => c.id).join(",")}?dataset=${generated.id}`}>Explore signals</a>
        <a className="ws-link" href={`#${prefix}/experiments/new/${generated.id}`}>Create experiment</a>
        <a className="ws-primary" href={`#/${analysisPath(workspaceId, generated.id, generated.metadata.columns.map(c => c.name))}`}>Analyze generated dataset</a>
      </div>
      <TransformationLineage dataset={generated} />
    </section>}
    <div className="transform-layout">
      <fieldset className="transform-inspector" disabled={busy} aria-label="Transformation settings">
        <div className="ws-section-heading">
          <h2>Source signals · {config.sources.length}</h2>
          <button aria-expanded={picker} onClick={() => setPicker(!picker)}>{picker ? "Done" : "Choose signals"}</button>
        </div>
        {(picker || !config.sources.length) && <>
          <input type="search" aria-label="Find signals" value={search} onChange={e => setSearch(e.target.value)} placeholder="Find a signal, dataset or unit" />
          <div className="transform-catalog">{candidates.map(signal =>
            <label key={signal.id} className="transform-source-choice">
              <input type="checkbox" checked={config.sources.some(s => s.signalId === signal.id)} onChange={() => toggle(signal)} />
              <span><strong>{signalLabel(signal)}</strong><small>{signal.datasetName} · {signal.clock.axisId === "utc" ? "UTC" : signal.clock.label}</small></span>
            </label>)}
            {!candidates.length && <p className="ws-muted">No matching signals.</p>}
          </div>
        </>}
        {!!config.sources.length && <>
          <div className="ws-section-heading"><h2>Time grid</h2><a className="ws-link" href={clocks}>Source clocks</a></div>
          <div className="ws-form-grid"><label>Coverage<select value={config.grid.mode} onChange={e => edit({ ...config, grid: { ...config.grid, mode: e.target.value as TransformationConfig["grid"]["mode"], start: Math.max(...starts), end: Math.min(...ends) } })}><option value="intersection">Common coverage</option><option value="union">All source coverage · preserve holes</option><option value="custom">Custom interval</option></select></label>
            <label>Sampling interval (s)<input type="number" min="0.000001" step="any" value={config.grid.intervalSeconds} onChange={e => edit({ ...config, grid: { ...config.grid, intervalSeconds: Number(e.target.value) } })} /></label>
            {config.grid.mode === "custom" && <><label>Grid start (s from reference)<input type="number" step="any" value={(config.grid.start ?? base) - base} onChange={e => edit({ ...config, grid: { ...config.grid, start: base + Number(e.target.value) } })} /></label><label>Grid end (s from reference)<input type="number" step="any" value={(config.grid.end ?? base) - base} onChange={e => edit({ ...config, grid: { ...config.grid, end: base + Number(e.target.value) } })} /></label></>}

          </div>
          {config.grid.mode === "custom" && <p className="ws-muted">Seconds from {axisIds[0] === "utc" ? new Date(base * 1000).toISOString() : `${number(base)} s`}.</p>}
          <h3>Resampling and units</h3>
          {config.sources.map((source, index) => {
          const signal = selectedSignals[index], sourceUnit = source.sourceUnit ?? signal?.unit ?? "";
          const group = units.find(u => u.name === (aliases[sourceUnit] ?? sourceUnit));
          const options = group && (!group.requiresRotationalMeaning || source.rotational) ? units.filter(u => u.dimension === group.dimension).map(u => u.name) : [sourceUnit];
          return <details key={source.signalId} className="transform-signal">
            <summary><code>{source.key}</code> · {source.displayName} <span className="ws-muted">{source.unit} · {source.resampling}</span></summary>
            <p className="ws-muted">{signal?.datasetName} · {signal ? signalLabel(signal) : source.signalId}</p>
            <div className="ws-form-grid"><label>Signal key{" "}{index + 1}<input value={source.key} maxLength={64} onChange={e => changeSource(index, { key: e.target.value })} /></label><label>Output name{" "}{index + 1}<input value={source.displayName} maxLength={160} onChange={e => changeSource(index, { displayName: e.target.value })} /></label>
              <label>Output unit{" "}{index + 1}<select value={source.unit} onChange={e => changeSource(index, { unit: e.target.value })}>{[...new Set([source.unit, ...options])].map(unit => <option key={unit} value={unit}>{unit || "Unspecified · preserved"}</option>)}</select></label>
              <label>Resampling{" "}{index + 1}<select value={source.resampling} onChange={e => changeSource(index, { resampling: e.target.value as TransformSource["resampling"] })}>{[["nearest", "Nearest sample"], ["linear", "Linear interpolation"], ["previous", "Previous value"], ["mean", "Window mean"], ["min", "Window minimum"], ["max", "Window maximum"]].map(([v, label]) => <option key={v} value={v}>{tr(label)}</option>)}</select></label>
              <label>Maximum gap (s){" "}{index + 1}<input type="number" min="0.000001" step="any" value={source.maxGapSeconds} onChange={e => changeSource(index, { maxGapSeconds: Number(e.target.value) })} /></label>
              <label>Duplicate timestamps{" "}{index + 1}<select value={source.duplicatePolicy} onChange={e => changeSource(index, { duplicatePolicy: e.target.value as TransformSource["duplicatePolicy"] })}>{[["error", "Report conflict"], ["first", "First row"], ["last", "Last row"], ["mean", "Mean of finite values"]].map(([v, label]) => <option key={v} value={v}>{tr(label)}</option>)}</select></label>
              <label>Missing values{" "}{index + 1}<select value={source.missing.method} onChange={e => changeSource(index, { missing: { method: e.target.value as TransformSource["missing"]["method"], value: 0, statistic: "median" } })}>{[["keep", "Keep missing"], ["linear", "Linear interpolation"], ["previous", "Previous value"], ["fixed", "Fixed value"], ["statistic", "Known valid source statistic"]].map(([v, label]) => <option key={v} value={v}>{tr(label)}</option>)}</select></label>
              {source.missing.method === "fixed" && <label>Fill value{" "}{index + 1}<input type="number" step="any" value={source.missing.value ?? 0} onChange={e => changeSource(index, { missing: { ...source.missing, value: Number(e.target.value) } })} /></label>}
              {source.missing.method === "statistic" && <label>Statistic{" "}{index + 1}<select value={source.missing.statistic || "median"} onChange={e => changeSource(index, { missing: { ...source.missing, statistic: e.target.value as "mean" | "median" | "min" | "max" } })}>{["mean", "median", "min", "max"].map(v => <option key={v}>{v}</option>)}</select></label>}
            </div>{group?.requiresRotationalMeaning && <label className="ws-inline"><input type="checkbox" checked={source.rotational || false} onChange={e => changeSource(index, { rotational: e.target.checked })} />This signal represents rotational speed (rpm / Hz)</label>}

            <small>Source ID <code>{source.signalId}</code></small>
          </details>;
        })}
          <details className="transform-methods"><summary>Coverage and source settings</summary>
            <p>Coverage stops at each source boundary. Aggregates use [time, time + interval). Maximum gap limits the interpolation bracket or the age of a previous sample.</p>
            <p>Statistics use valid source measurements in the output window. Each execution retains its clock and unit settings.</p>
            <button type="button" className="ws-outlined" onClick={() => edit({ ...config, sources: config.sources.map((source, i) => ({ ...source, clock: selectedSignals[i]?.clock, sourceUnit: selectedSignals[i]?.unit || "" })) })}>Use current source clocks and units</button>
          </details>
          <h3>Derived signals</h3>
          {!!config.derived.length && <p className="ws-muted">{config.sources.map(s => `${s.key} [${s.unit || "unspecified"}]`).join(" · ")}</p>}
          {config.derived.map((output, index) => <fieldset className="transform-signal" key={index}><legend>Derived signal{" "}{index + 1}</legend><div className="ws-form-grid"><label>Derived key{" "}{index + 1}<input value={output.key} maxLength={64} onChange={e => changeDerived(index, { key: e.target.value })} /></label><label>Derived name{" "}{index + 1}<input value={output.displayName} onChange={e => changeDerived(index, { displayName: e.target.value })} /></label><label>Derived unit{" "}{index + 1}<input value={output.unit} onChange={e => changeDerived(index, { unit: e.target.value })} placeholder={"Infer when possible"} /></label></div><label>Expression{" "}{index + 1}<input className="transform-expression" value={output.expression} onChange={e => changeDerived(index, { expression: e.target.value })} placeholder={"s_1 - s_2 or rate(s_1)"} /></label><label>Description{" "}{index + 1}<input value={output.description || ""} onChange={e => changeDerived(index, { description: e.target.value })} /></label><button className="ws-danger" onClick={() => edit({ ...config, derived: config.derived.filter((_, i) => i !== index) })}>Remove derived signal{" "}{index + 1}</button></fieldset>)}
          <button className="ws-outlined" onClick={() => { let i = config.derived.length + 1; while ([...config.sources, ...config.derived].some(s => s.key === `derived_${i}`)) i++; edit({ ...config, derived: [...config.derived, { key: `derived_${i}`, displayName: tr("Derived signal {0}", {0: i}), expression: config.sources[0].key, unit: "" }] }); }}>+ Add derived signal</button>

          <details className="transform-methods"><summary>Expression reference</summary>
            <p>Use signal keys and earlier derived results with +, −, *, /, abs, sqrt, log, exp, sin, cos, minimum, maximum, clip, diff or rate. The first rate sample is missing. Elapsed time uses seconds.</p>
            <p>Compatible additions and subtractions convert units automatically. Subtracting absolute temperatures yields a difference. Scalar bounds use the first input’s unit. Complex products need an output unit.</p>
          </details>
        </>}
      </fieldset>
      <div className="transform-data">
        <div className="ws-section-heading">
          <h2>Output preview</h2>
          <span className="ws-muted" role="status">{previewing ? "Computing…" : previewError && preview ? "Previous preview" :
            preview && `${preview.metadata.rowCount.toLocaleString("en")} samples · ${preview.metadata.columns.length} signals · ${number(preview.metadata.time.sampleInterval || config.grid.intervalSeconds)} s interval`}</span>
          <button disabled={busy || previewing || !config.sources.length} onClick={() => setNonce(v => v + 1)}>Recompute preview</button>
        </div>
        {!config.sources.length && <p className="ws-notice">Choose source signals to preview the aligned data.</p>}
        {axisIds.length > 1 ? <p className="ws-error" role="alert">Sources use independent clocks. <a className="ws-link" href={clocks}>Align sources</a></p>
          : previewError && <p className="ws-error" role="alert">{previewError}</p>}
        {preview && <section aria-label="Transformation preview" aria-busy={previewing} className={previewing || previewError ? "transform-stale" : ""}>
          <Timeline start={preview.metadata.time.start} end={preview.metadata.time.end} axis={preview.metadata.time}
            storageKey={`transform.${workspaceId}.${config.sources[0]?.signalId}.${preview.metadata.time.origin ?? ""}`}>
            {preview.metadata.columns.map((column, i) => <Plot key={column.name} times={preview.series.times}
              values={preview.series.values[column.name]} segmentIds={preview.series.segmentIds?.[column.name]}
              color={["#0865ce", "#00877d", "#8452c8", "#c46313"][i % 4]} title={`${column.name} · ${signalLabel(column)}`} axis={preview.metadata.time} showIsolatedPoints />)}
          </Timeline>
          <h3>Coverage before and after filling</h3>
          <div className="ws-table-scroll"><table>
            <thead><tr><th>Key</th><th>Valid</th><th>Missing</th><th>Range</th><th>Original</th><th>Sample origin</th></tr></thead>
            <tbody>{preview.metadata.transformation?.quality.map(q => <tr key={q.key}>
              <td>{q.key}</td><td>{q.before.validCount} → {q.after.validCount}</td>
              <td>{(q.before.missingFraction * 100).toFixed(1)}% → {(q.after.missingFraction * 100).toFixed(1)}%</td>
              <td>{shown(q.before.min)} – {shown(q.before.max)} → {shown(q.after.min)} – {shown(q.after.max)}</td>
              <td>{q.observedCount}</td><td>{Object.entries(q.provenance).filter(([key, value]) => value > 0 && key !== "missing")
                .map(([key, value]) => `${tr(provenanceLabels[key] || key)} · ${value}`).join(", ") || "—"}</td>
            </tr>)}</tbody>
          </table></div>
      <details><summary>Inspect sample values and provenance</summary><div className="ws-table-scroll"><table><thead><tr><th>Time (s)</th>{preview.metadata.columns.map(c => <th key={c.name}>{signalLabel(c)}</th>)}</tr></thead><tbody>{preview.samples.map((sample, i) => <tr key={i}><td>{number(sample.time)}</td>{preview.metadata.columns.map(c => <td key={c.name}>{shown(sample.values[c.name])}<small className="transform-cell-note">{tr(provenanceLabels[sample.provenance[c.name]])} · {sample.observed[c.name] ? "original coverage" : "processed / missing"}</small></td>)}</tr>)}</tbody></table></div></details>

        </section>}
        {saved && <p className="ws-muted">Revision {saved.revision} · saved {dateLabel(saved.updated_at)}</p>}
        {currentExecutions.length > 0 && <details><summary>Saved executions · {currentExecutions.length}</summary>
          {currentExecutions.map(dataset => <p key={dataset.id}><a className="ws-link" href={`#${prefix}/datasets/${dataset.id}`}>{dataset.name}</a> · {dateLabel(dataset.created_at)} · {dataset.metadata.rowCount} samples</p>)}
        </details>}
      </div>
    </div>
  </div>;
}

export function TransformationLineage({ dataset }: { dataset: Dataset }) {
  const lineage = dataset.metadata.transformation;
  if (!lineage) return null;
  return <details className="transform-lineage"><summary>Transformation provenance ·{" "}{lineage.definitionName}{" "}· revision{" "}{lineage.revision}</summary>
    <p>{lineage.createdAt && dateLabel(lineage.createdAt)} · {lineage.grid.samples}{" "}samples ·{" "}{number(lineage.grid.intervalSeconds)}{" "}s interval · execution{" "}<code>{lineage.executionId}</code></p>
    <p><a className="ws-link" href={`#/workspaces/${dataset.workspace_id}/transformations/${lineage.definitionId}`}>Open editable configuration ↗</a></p>
    <p>Sources:{" "}{lineage.sources.map((source, index) => <span key={source.datasetId}>{index > 0 && " · "}<a className="ws-link" href={`#/workspaces/${dataset.workspace_id}/datasets/${source.datasetId}`}>{source.datasetName}</a></span>)}</p>
    <p>Signals:{" "}{lineage.config.sources.map((source, index) => <span key={source.key}>{index > 0 && " · "}<a className="ws-link" href={`#/workspaces/${dataset.workspace_id}/explorer/${source.signalId}`}>{source.displayName} [{source.sourceUnit || "unspecified"}] → {source.unit || "unspecified"}</a> / {source.resampling}{" "}/ max gap{" "}{source.maxGapSeconds}{" "}s / missing:{" "}{source.missing.method}{" "}/ duplicates:{" "}{source.duplicatePolicy}</span>)}</p>
    {lineage.config.derived.map(output => <p key={output.key}><code>{output.key} = {output.expression}</code> · {dataset.metadata.columns.find(c => c.name === output.key)?.unit || "unspecified"}</p>)}
    {lineage.sourceSimulations.map(id => <p key={id}><a className="ws-link" href={`#/workspaces/${dataset.workspace_id}/simulations/${id}`}>Open source process simulation ↗</a></p>)}
    <p className="ws-notice">This dataset keeps the values, source clocks and definition from its execution. Editing the saved configuration affects future executions.</p>
    <details><summary>Execution parameters, source hashes and quality</summary><pre className="transform-json">{JSON.stringify(lineage, null, 2)}</pre></details>
  </details>;
}
