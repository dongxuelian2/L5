import { memo, type ReactNode } from "react";
import { Plot, Timeline, type Overlay } from "../Charts";
import { number, type Series, type Signal, type TimeAxis } from "../types";

export type OperatingPlot = { title: string; signals: Pick<Signal, "name" | "unit" | "device">[]; stepAfter?: boolean };
type Measurements = { plots: OperatingPlot[]; measured: Series; matched?: Series };

const colors = ["#0865ce", "#00877d"];
const seconds = (time: number) => `${time.toLocaleString("en")} s`;
export const unitLabel = (unit?: string) => unit === "Deg C" ? "°C" : unit === "m3/hr" ? "m³/h" : unit;

export function PlantSample({ plots, measured, matched, cursor }: Measurements & { cursor?: number }) {
  const time = cursor ?? measured.times.at(-1)!;
  const valueAt = (series: Series, name: string) => {
    const value = series.values[name]?.[series.times.indexOf(time)];
    return value == null ? "—" : number(value);
  };
  return <section className="plant-sample" aria-label="Sample inspector">
    <div className="plant-heading"><h2>{cursor === undefined ? "Latest sample" : "Selected time"}</h2><strong>{seconds(time)}</strong></div>
    <table>
      <thead><tr><th>Channel</th><th>Baseline</th>{matched && <th>Intervention</th>}</tr></thead>
      <tbody>{plots.flatMap(plot => plot.signals.map((signal, index) =>
        <tr key={signal.name}>
          <th scope="row" title={`${plot.title} · ${signal.device}`}>
            <i style={{ backgroundColor: colors[index] }} />{signal.name} <small>{unitLabel(signal.unit)}</small>
          </th>
          <td>{valueAt(measured, signal.name)}</td>
          {matched && <td>{valueAt(matched, signal.name)}</td>}
        </tr>))}
      </tbody>
    </table>
  </section>;
}

const Tracks = memo(function Tracks({ plots, measured, matched, runId, onset, action, onCursor, onRange }: Measurements & {
  runId: string; onset: number; action: number; onCursor: (time?: number) => void;
  onRange: (range: [number, number]) => void;
}) {
  const start = measured.times[0], end = measured.times.at(-1)!;
  const axis: TimeAxis = { kind: "numeric", column: null, origin: null, start, end };
  const sameTick = matched && onset === action;
  const markers = [{ time: onset, label: sameTick ? "Disturbance and intervention" : "Disturbance" },
    ...(matched && !sameTick ? [{ time: action, label: "Intervention", annotation: true, labelRow: 1 }] : [])];
  return <Timeline start={start} end={end} axis={axis} storageKey={`plant:${runId}`} formatTime={seconds}
    onSelectTime={onCursor} onClearTime={() => onCursor()} onRangeChange={onRange}>
    {plots.map((plot, track) => {
      const signals = plot.signals.filter(signal => measured.values[signal.name]);
      if (!signals.length) return null;
      const title = `${plot.title} (${unitLabel(signals[0].unit)})`;
      const label = (signal: typeof signals[number]) => plot.signals.length > 1 ? signal.device || signal.name : plot.title;
      const overlays: Overlay[] = signals.slice(1).map((signal, index) => ({
        times: measured.times, values: measured.values[signal.name], segmentIds: measured.segmentIds?.[signal.name],
        title: `${label(signal)} baseline`, color: colors[index + 1],
      }));
      if (matched) signals.forEach((signal, index) => {
        const values = matched.values[signal.name];
        if (values) overlays.push({ times: matched.times, values, segmentIds: matched.segmentIds?.[signal.name],
          title: `${label(signal)} intervention`, color: colors[signals.length === 1 ? 1 : index], dash: "5 4" });
      });
      return <Plot key={plot.title} title={title} times={measured.times} axis={axis} values={measured.values[signals[0].name]}
        segmentIds={measured.segmentIds?.[signals[0].name]} color={colors[0]} overlays={overlays}
        markers={track ? markers.map(marker => ({ ...marker, label: "" })) : markers}
        stepAfter={plot.stepAfter} height={plots.length > 3 ? 86 : 110} formatTime={seconds} showIsolatedPoints />;
    })}
  </Timeline>;
});

export function PlantMeasurements({ children, ...props }: Parameters<typeof Tracks>[0] & { children?: ReactNode }) {
  const { plots, matched } = props;
  const paired = plots[0]?.signals.length > 1;
  return <section className="plant-measurements" aria-label="Operating measurements" data-tracks={plots.length}>
    <div className="plant-heading"><h2>Operating measurements</h2>{children}</div>
    <div className="plant-legend" aria-label="Trajectory styles">
      {paired && plots[0].signals.map((signal, index) => <span key={signal.name}>
        <i style={{ backgroundColor: colors[index] }} />{signal.device}
      </span>)}
      <span><b style={{ color: paired ? undefined : colors[0] }} />Baseline</span>
      {matched && <span><b style={{ color: paired ? undefined : colors[1] }} className="plant-dashed" />Matched intervention</span>}
      <span>Disturbance {seconds(props.onset)}{matched && ` · Intervention ${seconds(props.action)}`}</span>
    </div>
    <Tracks {...props} />
  </section>;
}
