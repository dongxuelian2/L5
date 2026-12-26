import { useState, type FormEvent } from "react";
import { t as tr } from "../../lib/text";
import { objectives, profiles, type Options, type SensorMode, type Setup } from "./sensorPlacementTypes";

export function Numeric({ label, value, onChange, min, max, step = "any", optional = false, placeholder }: {
  label: string; value: number | null; onChange: (n: number | null) => void; min?: number;
  max?: number; step?: number | "any"; optional?: boolean; placeholder?: string;
}) {
  return <label>{label}<input type="number" value={value ?? ""} onChange={event => onChange(
    Number.isFinite(event.target.valueAsNumber) ? event.target.valueAsNumber : null
  )} min={min} max={max} step={step} placeholder={placeholder} required={!optional} /></label>;
}

export function SensorPlacementForm({ options, config, setConfig, name, setName, onRun, busy, formId }: {
  formId: string; options: Options; config: Setup; setConfig: (config: Setup) => void; name: string;
  setName: (name: string) => void; onRun: (event: FormEvent) => void; busy: boolean;
}) {
  const [conditionId, setConditionId] = useState<string | null>(null);
  const inspected = config.conditions.find(c => c.id === conditionId) ?? config.conditions[0];
  const set = <K extends keyof Setup>(key: K, value: Setup[K]) => setConfig({ ...config, [key]: value });
  const changeSensor = (index: number, update: Partial<Setup["sensors"][number]>) =>
    set("sensors", config.sensors.map((sensor, i) => i === index ? { ...sensor, ...update } : sensor));
  const conditionName = (id: string) => tr("sensor-condition-" + id);
  return <form id={formId} className="sensor-form" onSubmit={onRun} onInvalidCapture={event => {
    if (!(event.target instanceof HTMLElement)) return;
    for (let parent = event.target.closest("details"); parent; parent = parent.parentElement?.closest("details") ?? null) parent.open = true;
  }}>
    <fieldset disabled={busy} aria-label="Study settings">
      <div className="sensor-fields sensor-setup">
        <label>Analysis name<input placeholder="Tank sensor placement" maxLength={160} value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Process model<select value={config.modelId} onChange={e => set("modelId", e.target.value)}>
          {options.models.map(model => <option key={model.id} value={model.id}>{tr(model.name)} · {model.version}</option>)}
        </select></label>
        <Numeric label={"Prediction horizon (s)"} value={config.horizon} onChange={v => set("horizon", v!)} min={4} max={120} />
        <Numeric label={"Sample interval (s)"} value={config.step} onChange={v => set("step", v!)} min={.1} max={5} />
        <Numeric label={"Fault onset (s)"} value={config.onset} onChange={v => set("onset", v!)} min={0} max={119} />
        <Numeric label="Fault duration (s)" placeholder="Persistent" value={config.duration} onChange={v => set("duration", v)} min={.01} max={120} optional />
      </div>
      <div className="sensor-fields">
        <Numeric label={"Installation budget"} value={config.budget} onChange={v => set("budget", v!)} min={0} max={100000} />
        <Numeric label={"Maximum sensor count"} value={config.maxSensors} onChange={v => set("maxSensors", v!)} min={1} max={5} step={1} />
        <label>Optimization objective<select value={config.objective} onChange={e => set("objective", e.target.value as Setup["objective"])}>
          {objectives.map(id => <option key={id} value={id}>{tr("sensor-objective-" + id)}</option>)}
        </select></label>
        <label>Condition aggregation<select value={config.aggregation} onChange={e => set("aggregation", e.target.value as Setup["aggregation"])}>
          {profiles.map(id => <option key={id} value={id}>{tr("sensor-aggregation-" + id)}</option>)}
        </select></label>
      </div>
      <div className="ws-inline">
        <h3>Candidate measurements</h3>
        <p className="ws-muted">Pump and valve commands are known inputs. Flow sensors require positive measurement noise.</p>
      </div>
      <div className="ws-table-scroll"><table><thead><tr>
        {["Signal", "Sensor status", "Noise standard deviation", "Installation cost"].map(label => <th key={label}>{label}</th>)}
      </tr></thead><tbody>{options.sensors.map((sensor, i) => {
        const label = tr(sensor.label);
        const row = config.sensors[i];
        return <tr key={sensor.key}>
          <th scope="row">{label} <span className="ws-muted">{sensor.tag}</span></th>
          <td><select aria-label={label + " · " + "Sensor status"} value={row.mode}
            onChange={e => changeSensor(i, { mode: e.target.value as SensorMode })}>
            {(["available", "required", "excluded"] as const).map(mode => <option key={mode} value={mode}>{tr("sensor-mode-" + mode)}</option>)}
          </select></td>
          <td><div className="ws-inline"><input type="number" aria-label={label + " · " + "Noise standard deviation"} min={1e-7} max={10}
            value={Number.isFinite(row.noise) ? row.noise : ""} step="any" required onChange={e => changeSensor(i, { noise: e.target.valueAsNumber })} /> <span className="ws-muted">{sensor.unit}</span></div></td>
          <td><input type="number" aria-label={label + " · " + "Installation cost"} min={0} max={100000}
            value={Number.isFinite(row.cost) ? row.cost : ""} step="any" required onChange={e => changeSensor(i, { cost: e.target.valueAsNumber })} /></td>
        </tr>;
      })}</tbody></table></div>
      <details><summary>Cross-sensor correlations</summary>
        <div className="sensor-fields">
          {options.sensors.flatMap((a, i) => options.sensors.slice(i+1).map((b, offset) => {
            const j = i+1+offset;
            return <Numeric key={a.key + b.key} label={a.tag + " / " + b.tag} value={config.correlations[i][j]} min={-1} max={1}
              onChange={value => set("correlations", config.correlations.map((row, r) => row.map((v, c) =>
                (r === i && c === j) || (r === j && c === i) ? value! : v)))} />;
          }))}
        </div>
      </details>
      <details>
        <summary>Operating conditions <span className="ws-muted">· {config.conditions.length} selected · Reference {conditionName(config.conditions[0].id)}</span></summary>
        <p className="ws-muted">The reference condition anchors the nominal optimization and held-out detector.</p>
        <div className="sensor-checks">{options.conditions.map(id => {
          const selected = config.conditions.some(c => c.id === id);
          return <label key={id}><input type="checkbox" checked={selected} disabled={selected && config.conditions.length === 1}
            onChange={e => set("conditions", e.target.checked ? [...config.conditions, { id, parameters: {} }] :
              config.conditions.filter(c => c.id !== id))} />{conditionName(id)}</label>;
        })}</div>
        <div className="sensor-fields">
          <label>Reference condition<select value={config.conditions[0].id} onChange={e => {
            const reference = config.conditions.find(c => c.id === e.target.value)!;
            set("conditions", [reference, ...config.conditions.filter(c => c !== reference)]);
          }}>{config.conditions.map(c => <option key={c.id} value={c.id}>{conditionName(c.id)}</option>)}</select></label>
        </div>
        <details><summary>Override operating parameters</summary>
          <div className="sensor-fields">
            <label>Operating condition<select value={inspected.id} onChange={e => setConditionId(e.target.value)}>
              {config.conditions.map(c => <option key={c.id} value={c.id}>{conditionName(c.id)}</option>)}
            </select></label>
            {options.modelFields.map(field => <Numeric key={field.key} label={tr(field.label) + (field.unit ? " (" + field.unit + ")" : "")}
              min={field.min} max={field.max} value={inspected.parameters[field.key] ?? null} optional onChange={value => {
                const parameters = { ...inspected.parameters };
                if (value == null) delete parameters[field.key]; else parameters[field.key] = value;
                set("conditions", config.conditions.map(c => c.id === inspected.id ? { ...c, parameters } : c));
              }} />)}
          </div>
        </details>
      </details>
      <details>
        <summary>Fault hypotheses <span className="ws-muted">· {config.hypotheses.length} selected</span></summary>
        <div className="sensor-checks">{[...Object.keys(options.defaults.intensities), "pump_and_valve", "pump_and_leak"].map(id =>
          <label key={id}><input type="checkbox" checked={config.hypotheses.includes(id)} onChange={e => set("hypotheses",
            e.target.checked ? [...config.hypotheses, id] : config.hypotheses.filter(k => k !== id))} />{tr("sensor-fault-" + id)}</label>
        )}</div>
        <div className="sensor-fields">{Object.entries(config.intensities).map(([id, value]) =>
          <Numeric key={id} label={tr("sensor-fault-" + id) + " · " + "Intensity"} min={0} max={1} value={value}
            onChange={v => set("intensities", { ...config.intensities, [id]: v! })} />)}</div>
      </details>
    </fieldset>
  </form>;
}
