import { errorMessage, t as tr, type Message } from "../../lib/text";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, message } from "../api";
import { dateLabel } from "../types";
import type { ModelConfig, ModelDescriptor, ModelSession, Scenario } from "./modelTypes";

export function ScenarioEditor({ workspaceId, model, scenario, onSaved, onRun, onSelect }: {
  workspaceId: string; model: ModelDescriptor; scenario: Scenario | null;
  onSaved: (scenario: Scenario) => void; onRun: (session: ModelSession) => void; onSelect: (scenario: Scenario) => void;
}) {
  const [config,setConfig] = useState<ModelConfig>({ ...model.defaults,...scenario?.config });
  const [name,setName] = useState(scenario?.name || tr("{0} scenario", {0: model.name})), [description,setDescription] = useState(scenario?.description || "");
  const [saved,setSaved] = useState(scenario), [versions,setVersions] = useState<Scenario[]>([]);
  const [busy,setBusy] = useState(false), [error,setError] = useState(""), [notice,setNotice] = useState<Message | null>(null);
  const active = useRef(true);
  useEffect(() => {active.current=true;return () => {active.current=false;};},[]);
  const dirty = !saved || Object.keys(config).some(key => config[key] !== saved.config[key]) || name !== saved.name || description !== saved.description;
  const historical = Boolean(saved && versions[0] && saved.version < versions[0].version);
  useEffect(() => {
    if (!saved) return;
    const controller = new AbortController();
    api<{versions:Scenario[]}>(`/scenarios/${saved.id}/versions`,undefined,"GET",controller.signal)
      .then(data => { if (!controller.signal.aborted) setVersions(data.versions); })
      .catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  },[saved?.id,saved?.version]);
  async function persist() {
    if (!dirty && saved) return saved;
    const next = await api<Scenario>(saved ? `/scenarios/${saved.id}` : `/workspaces/${workspaceId}/scenarios`,
      { modelId:model.modelId,name,description,config,...(saved ? {expectedVersion:saved.version} : {}) },saved ? "PATCH" : "POST");
    if (active.current) {setSaved(next);onSaved(next);setNotice(["Saved scenario v{0}. Previous runs retain their original version.", {0: next.version}]);}
    return next;
  }
  async function save(e: FormEvent) {
    e.preventDefault();setBusy(true);setError("");
    try { await persist(); } catch(e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function run() {
    setBusy(true);setError("");
    try {
      const version = await persist();
      if (!active.current) return;
      const next = await api<ModelSession>(`/scenarios/${version.id}/run`,{ scenarioVersion:version.version,workspaceId });
      if (active.current) onRun(next);
    } catch(e) { setError(message(e)); } finally { setBusy(false); }
  }
  async function copy() {
    if (!saved) return;
    setBusy(true);setError("");
    try { const next = await api<Scenario>(`/scenarios/${saved.id}/copy`,{ version:saved.version });if (active.current) {onSaved(next);onSelect(next);} }
    catch(e) { setError(message(e)); } finally { setBusy(false); }
  }
  const primary = ["duration", "step", "start", "severity", "seed"];
  const advanced = model.configFields.filter(field => !primary.includes(field.key));
  const groups = [...new Set(advanced.map(field => field.group))];
  function input(field: ModelDescriptor["configFields"][number]) {
    return <label key={field.key} title={`${field.min}–${field.max}${field.nullable ? " · Optional" : ""}`}>
      {field.key === "seed" ? "Random seed" : tr(field.label)}{field.unit ? ` (${tr(field.unit)})` : ""}
      <input type="number" required={!field.nullable} min={field.min} max={field.max}
        step={field.type === "integer" ? 1 : "any"} value={config[field.key] ?? ""}
        placeholder={field.key === "seed" ? "Generate per run" : ""}
        onChange={e => setConfig({ ...config, [field.key]: e.target.value === "" ? null : Number(e.target.value) })} />
    </label>;
  }
  return <section className="scenario-editor" aria-label="Scenario editor">
    {historical && <p className="ws-notice">Run this historical version or copy it to edit independently.</p>}
    <form onSubmit={save} onInvalidCapture={event => {
      const group = (event.target as Element).closest("details");
      if (group) group.open = true;
    }}>
      <div className="scenario-main">
        <label>Scenario name<input required maxLength={160} value={name} disabled={busy || historical} onChange={e => setName(e.target.value)} /></label>
        <label>Fault scenario<select value={config.fault} disabled={busy || historical}
          onChange={e => setConfig({ ...config, fault: e.target.value })}>
          {Object.entries(model.faults).map(([id, label]) => <option key={id} value={id}>{tr(label)}</option>)}
        </select></label>
        {saved && <label>Version<select aria-label="Scenario version" value={saved.version} disabled={busy} onChange={e => {
          const chosen = versions.find(v => v.version === Number(e.target.value));
          if (chosen) onSelect(chosen);
        }}>{versions.map(v => <option key={v.version} value={v.version}>v{v.version} · {dateLabel(v.updatedAt)}</option>)}</select></label>}
        <button type="button" className="ws-primary" disabled={busy || historical && dirty}
          onClick={e => { if (e.currentTarget.form?.reportValidity()) void run(); }}>
          {busy ? "Working…" : dirty ? "Save & run scenario" : "Run saved version"}
        </button>
      </div>
      <fieldset disabled={busy || historical} className="scenario-fields">
        {primary.map(key => model.configFields.find(field => field.key === key)).filter(field => !!field).map(input)}
      </fieldset>
      <div className="ws-inline model-actions">
        <button disabled={busy || !dirty || historical}>{saved ? "Save new version" : "Save scenario"}</button>
        {saved && <button type="button" disabled={busy || dirty} onClick={() => void copy()}>Copy saved scenario</button>}
        <span className="ws-muted">Leave the seed blank to generate a new one per run.</span>
      </div>
      {error && <p role="alert" className="ws-error">{errorMessage(error)}</p>}
      {notice && <p role="status" className="ws-notice">{tr(...notice)}</p>}
      {groups.map(group => <details key={group}><summary>{tr(group)}</summary>
        <fieldset className="ws-form-grid ws-three" disabled={busy || historical}>
          {advanced.filter(field => field.group === group).map(input)}
        </fieldset>
      </details>)}
      <details><summary>Scenario description</summary>
        <label>Description<textarea maxLength={10000} value={description} disabled={busy || historical}
          onChange={e => setDescription(e.target.value)} rows={2} /></label>
        {saved && <p className="ws-muted">Scenario {saved.id} · model {saved.modelVersion}</p>}
      </details>
    </form>
  </section>;
}
