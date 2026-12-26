import {
  createContext, memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  useSyncExternalStore, type ReactNode,
} from "react";
import { errorMessage, t as tr } from "../lib/text";
import { cachedSeries } from "./seriesCache";
import { namedSignal, number, timeLabel, type Dataset, type Interval, type TimeAxis } from "./types";
import "./timeline.css";

type Range = [number, number];
type Gap = Pick<Interval, "start" | "end">;
type TimeBand = Gap & { label: string; color: string };
type Band = { times?: number[]; lower: number[]; upper: number[]; title: string; color: string };
type Marker = { time: number; label: string; annotation?: boolean; labelRow?: number };
type Samples = { times: number[]; values: (number | null)[]; segmentIds?: number[]; title: string };
export type Overlay = Samples & { color: string; dash?: string; points?: boolean };
type Selection = { selectedTime?: number; onSelectTime?: (time: number) => void };
type Clock = { axis: TimeAxis; formatTime?: (time: number) => string };
type TimelineProps = Clock & Selection & {
  start: number; end: number; storageKey: string; children: ReactNode; controls?: ReactNode; referenceTime?: number;
  range?: Range; onRangeChange?: (range: Range) => void;
  onHoverTime?: (time: number | null) => void; onClearTime?: () => void;
};
type SharedCursor = {
  pinned?: number; hover: number | null; drag?: Range;
  pin: (time: number, onSelect?: (time: number) => void) => void; clear?: () => void;
  move: (time: number | null) => void; setDrag: (range?: Range) => void;
  zoom: (factor: number) => void; pan: (direction: number) => void;
  change: (range: Range) => void; fit: () => void;
};
const Viewport = createContext<Range | null>(null);
const Cursor = createContext<SharedCursor | null>(null);
const palette = ["#0865ce", "#00877d", "#8452c8", "#c46313", "#b93661", "#376f8d"];
const L = 68, R = 14;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));
const xAt = (t: number, first: number, last: number, width: number) =>
  L + (t - first) / (last - first || 1) * (width - L - R);

function useSize(initialHeight: number, visible = true) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 800, height: initialHeight });
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!visible || !svg || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width > L + R && contentRect.height > 0) {
        setSize({ width: contentRect.width, height: contentRect.height });
      }
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, [visible]);
  return { ref, ...size };
}

function stepFor(span: number, count: number) {
  const raw = span / count || 1;
  const unit = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5].find(n => n * unit >= raw) ?? 10) * unit;
}

function ticks(first: number, last: number, width: number) {
  if (last <= first) return [first];
  const step = stepFor(last - first, Math.max(1, Math.floor((width - L - R) / 90)));
  const points = [first];
  for (let i = 0; i <= width / 90; i++) {
    const t = (Math.ceil(first / step) + i) * step;
    if (t > first + step * .8 && t < last - step * .8) points.push(t);
  }
  return [...points, last];
}

function clockText(axis: TimeAxis, t: number) {
  return axis.origin ? timeLabel(axis, t) : `${t.toLocaleString("en", { maximumFractionDigits: 6 })} s`;
}

function labels({ axis, formatTime }: Clock, first: number, last: number, width: number, baseline: number) {
  return ticks(first, last, width).map(t => {
    let text = formatTime ? formatTime(t) : clockText(axis, t);
    if (axis.origin && !formatTime) text = last - first >= 86400 ? text.slice(5, 16) : text.slice(11).replace(/ UTC|Z$/, "");
    return <g key={t} transform={`translate(${xAt(t, first, last, width)}, ${baseline})`}>
      <path d="M0 0v-5" stroke="#9da9b6" />
      <text y={-8} textAnchor={t === first ? "start" : t === last ? "end" : "middle"}>{text}</text>
    </g>;
  });
}

function Ruler({ axis, formatTime }: Clock) {
  const { ref, width } = useSize(23);
  const [first, last] = useContext(Viewport)!;
  const { hover, pinned } = useContext(Cursor)!;
  const at = hover ?? pinned;
  return <svg ref={ref} className="ws-ruler" aria-hidden="true" preserveAspectRatio="none" viewBox={`0 0 ${width} 23`}>
    <text x={9} y={15}>{axis.origin ? "UTC" : "Time"}</text>
    {labels({ axis, formatTime }, first, last, width, 23)}
    {at != null && at >= first && at <= last &&
      <path fill="#1465bb" transform={`translate(${xAt(at, first, last, width)} 22)`} d="M0 1l-4-6h8z" />}
  </svg>;
}

function restore(key: string, start: number, end: number) {
  const state: { range?: Range; time?: number } = {};
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || "{}");
    if (saved?.range?.[0] >= start && saved.range[1] <= end && saved.range[0] < saved.range[1] &&
        saved.range.every(Number.isFinite)) state.range = saved.range;
    if (Number.isFinite(saved?.time) && saved.time >= start && saved.time <= end) state.time = saved.time;
  } catch { /* Storage can be unavailable in private browsing. */ }
  return state;
}

export function Timeline(props: TimelineProps) {
  return <TimeWindow key={props.storageKey} {...props} />;
}

function TimeWindow({ axis, formatTime, start, end, range, storageKey, selectedTime, referenceTime, onSelectTime,
  onHoverTime, onClearTime, onRangeChange, controls, children }: TimelineProps) {
  const key = `l5.timeline.${storageKey}`;
  const [initial] = useState(() => restore(key, start, end));
  const [windowRange, setWindowRange] = useState(initial.range);
  const [selection, setSelection] = useState(initial.time);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<Range>();
  const restored = useRef(false);
  const cropped = windowRange && windowRange[0] < end && windowRange[1] > start;
  const first = range?.[0] ?? (cropped ? Math.max(start, windowRange[0]) : start);
  const last = range?.[1] ?? (cropped ? Math.min(end, windowRange[1]) : end);
  const viewport = useMemo<Range>(() => [first, last], [first, last]);
  const span = last - first;
  const minSpan = Math.max((end - start) / 1e6, Number.EPSILON * Math.max(1, Math.abs(end), Math.abs(start)) * 10);
  const full = first === start && last === end;
  const pinned = selectedTime ?? (selection != null && selection >= start && selection <= end ? selection : undefined);
  const at = hover ?? pinned ?? referenceTime;
  const readout = at == null ? "" : formatTime?.(at) ?? clockText(axis, at);

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (initial.time != null && selectedTime === undefined) onSelectTime?.(initial.time);
    if (initial.range && !range) onRangeChange?.(initial.range);
  }, [initial]);
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify({ range: range ? undefined : windowRange, time: pinned }));
    } catch { /* Interaction continues in memory. */ }
  }, [key, !!range, windowRange, pinned]);

  function move(time: number | null) {
    setHover(time);
    onHoverTime?.(time);
  }
  function change([a, b]: Range) {
    if (!(b > a)) return;
    const size = Math.min(end - start, Math.max(b - a, minSpan));
    const left = clamp(a, start, end - size);
    const next: Range = size >= end - start ? [start, end] : [left, Math.min(end, left + size)];
    move(null);
    if (!range) setWindowRange(size >= end - start ? undefined : next);
    onRangeChange?.(next);
  }
  function zoom(factor: number) {
    const center = pinned != null && pinned >= first && pinned <= last ? pinned : first + span / 2;
    change([center - (center - first) * factor, center + (last - center) * factor]);
  }
  const fit = () => {
    move(null);
    setWindowRange(undefined);
    onRangeChange?.([start, end]);
  };
  const pan = (direction: number) => change([first + direction * span / 2, last + direction * span / 2]);
  function pin(time: number, onSelect = onSelectTime) {
    move(null);
    setSelection(time);
    onSelect?.(time);
  }
  const clear = onClearTime || (!onSelectTime && selectedTime === undefined) ? () => {
    move(null);
    setSelection(undefined);
    onClearTime?.();
  } : undefined;

  return <Viewport.Provider value={viewport}><Cursor.Provider value={{ pinned: pinned ?? referenceTime, hover, drag, pin, move, clear, setDrag, change, pan, zoom, fit }}>
    <div className="ws-timeline">
      <div className="ws-time-header">
        <div className="ws-time-tools">
          {controls ?? <span className="ws-time-hint">{at == null ? "Click to pin · Drag to zoom" : hover != null ? "Cursor" : pinned != null ? "Pinned" : "Reference"}</span>}
          {readout && <span className="ws-time-value" title={readout}>{readout}</span>}
          {clear && pinned != null && <button type="button" title="Clear pin (Esc)" aria-label="Clear pin" onClick={clear}>×</button>}
          <div className="ws-time-buttons" role="group" aria-label="Timeline controls">
            <button type="button" disabled={first <= start} aria-label="Pan left" title="Pan left (Shift + ←)" onClick={() => pan(-1)}>‹</button>
            <button type="button" disabled={last >= end} aria-label="Pan right" title="Pan right (Shift + →)" onClick={() => pan(1)}>›</button>
            <button type="button" disabled={full} aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoom(2)}>−</button>
            <button type="button" disabled={span <= minSpan} aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom(.5)}>+</button>
            <button type="button" disabled={full} aria-label="Fit timeline" title="Fit timeline (0)" onClick={fit}>Fit</button>
          </div>
        </div>
        <Ruler axis={axis} formatTime={formatTime} />
      </div>
      {children}
    </div>
  </Cursor.Provider></Viewport.Provider>;
}

function lowerBound(times: number[], t: number) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function sampleIndex(times: number[], t: number, stepAfter?: boolean) {
  const i = lowerBound(times, t);
  if (i >= times.length) return times.length - 1;
  if (i && times[i] > t && (stepAfter || t - times[i - 1] <= times[i] - t)) return i - 1;
  return i;
}

// Keep extrema, missing-sample boundaries and both neighbors of the viewport.
function plotIndexes(times: number[], values: (number | null)[], first: number, last: number, stepAfter = false) {
  const start = Math.max(0, lowerBound(times, first) - 1);
  const stop = last >= times.at(-1)! ? times.length : Math.min(times.length, lowerBound(times, last) + 1);
  const result = new Set<number>();
  const step = stepAfter || stop - start < 1800 ? 1 : Math.ceil((stop - start) / 450);
  for (let i = start; i < stop; i += step) {
    let min = i, max = i;
    result.add(i);
    for (let j = i; j < Math.min(i + step, stop); j++) {
      if (values[j] == null) {
        if (values[j - 1] != null || values[j + 1] != null) result.add(j);
        continue;
      }
      if (values[min] == null || values[j]! < values[min]!) min = j;
      if (values[max] == null || values[j]! > values[max]!) max = j;
    }
    result.add(min); result.add(max);
  }
  if (stop > start) result.add(stop - 1);
  return [...result].sort((a, b) => a - b);
}

type PlotProps = Samples & Selection & Clock & {
  threshold?: number; intervals?: Gap[]; color?: string; domain?: Range; thresholdLabel?: string;
  onHoverTime?: (time: number) => void; timeDomain?: Range; overlays?: Overlay[]; gaps?: Gap[];
  markers?: Marker[]; bands?: Band[]; timeBands?: TimeBand[]; hideReadout?: boolean;
  showIsolatedPoints?: boolean; stepAfter?: boolean; height?: number;
};

function valueScale({ times, values, domain, overlays = [], bands = [], threshold }: PlotProps, first: number, last: number) {
  let low = Infinity, high = -Infinity;
  function include(ts: number[], vs: (number | null)[]) {
    const stop = Math.min(ts.length, lowerBound(ts, last) + 1);
    for (let i = Math.max(0, lowerBound(ts, first) - 1); i < stop; i++) {
      const v = vs[i];
      if (v != null) { low = Math.min(low, v); high = Math.max(high, v); }
    }
  }
  include(times, values);
  overlays.forEach(line => include(line.times, line.values));
  bands.forEach(band => { include(band.times ?? times, band.lower); include(band.times ?? times, band.upper); });
  if (!Number.isFinite(low)) return null;
  if (domain) [low, high] = domain;
  if (threshold !== undefined) { low = Math.min(domain ? low : 0, low, threshold); high = Math.max(high, threshold); }
  const margin = (high - low) * .06 || Math.abs(high) * .002 || .001;
  return { low: low - margin, high: high + margin };
}

type Geometry = {
  width: number; height: number; first: number; last: number;
  low: number; high: number; top: number; bottom: number;
};
const yAt = (v: number, g: Geometry) => g.top + (g.high - v) / (g.high - g.low) * (g.bottom - g.top);
const crossesGap = (gaps: Gap[], a: number, b: number) => gaps.some(gap => gap.end > a && gap.start < b);

// Keep SVG paths independent of the cursor so pointer movement only updates readouts.
const Curves = memo(function Curves({ plot, geometry: g }: { plot: PlotProps; geometry: Geometry }) {
  const { times, values, segmentIds, title, color = palette[0], intervals = [], gaps = [], timeBands = [],
    threshold, thresholdLabel = "Threshold", markers = [], bands = [], overlays = [], stepAfter, showIsolatedPoints = true } = plot;
  const { width, first, last, top, bottom, low, high } = g;
  const clip = useId();
  const x = (t: number) => xAt(t, first, last, width);
  const y = (v: number) => yAt(v, g);
  const gridStep = stepFor(high - low, 4);
  const gridStart = Math.ceil(low / gridStep);
  const grid = Array.from({ length: 5 }, (_, i) => (gridStart + i) * gridStep).filter(v => v <= high);
  function trace(line: Overlay, index: number) {
    const { times: ts, values: vs, segmentIds: ids } = line;
    const indexes = plotIndexes(ts, vs, first, last, stepAfter);
    // Each source's segment ids take precedence over gaps shaded for other sources.
    const joined = (a: number, b: number) => vs[a] != null && vs[b] != null &&
      (ids ? ids[a] === ids[b] : !crossesGap(gaps, ts[a], ts[b]));
    const path = indexes.map((i, j) => {
      const v = vs[i];
      if (v == null) return "";
      const px = x(ts[i]).toFixed(2), py = y(v).toFixed(2);
      if (!j || !joined(indexes[j - 1], i)) return `M${px},${py}`;
      return stepAfter ? `H${px} V${py}` : `L${px},${py}`;
    }).join(" ");
    return <g key={index}>
      <path d={path} fill="none" stroke={line.color} strokeWidth="1.5" strokeDasharray={line.dash} strokeLinejoin="round" vectorEffect="non-scaling-stroke">
        <title>{line.title}</title>
      </path>
      {(line.points || (showIsolatedPoints && (gaps.length || ids || vs.includes(null))) || ts.length === 1) && <g data-measurement-points={line.points || undefined}>
        {indexes.map(i => vs[i] == null || (!line.points && (joined(i - 1, i) || joined(i, i + 1))) ? null :
          <circle key={i} cx={x(ts[i])} cy={y(vs[i]!)} r={line.points ? 2 : 2.7} fill={line.color}>
            <title>{line.title} · {number(vs[i]!)}</title>
          </circle>)}
      </g>}
    </g>;
  }
  function shade(items: Gap[], fill: string, kind: "alarm" | "gap" | "phase") {
    return items.map((item, i) => {
      if (item.end < first || item.start > last) return null;
      const band = kind === "phase" ? item as TimeBand : null;
      return <rect key={i} x={x(Math.max(first, item.start))} y={top} height={bottom - top}
        width={Math.max(2, x(Math.min(last, item.end)) - x(Math.max(first, item.start)))}
        data-quality-gap={kind === "gap" || undefined} fill={band?.color ?? fill} opacity={kind === "gap" ? ".17" : ".10"}>
        <title>{band?.label ?? (kind === "gap" ? "Sampling gap" : "Alarm interval")}</title>
      </rect>;
    });
  }
  return <>
    <defs><clipPath id={clip}><rect x={L - 2} y={top - 2} width={width - R - L + 4} height={bottom - top + 4} /></clipPath></defs>
    {grid.map(v => <g key={v}>
      <line x1={L} x2={width - R} y1={y(v)} y2={y(v)} stroke="#e5e9ee" />
      <text x={L - 9} y={y(v) + 3.5} textAnchor="end">{Number(v.toPrecision(8)).toString()}</text>
    </g>)}
    {ticks(first, last, width).map(t => <line key={t} x1={x(t)} x2={x(t)} y1={top} y2={bottom} stroke="#e5e9ee" />)}
    {shade(timeBands, "", "phase")}
    {shade(intervals, "#d83c3c", "alarm")}
    {shade(gaps, "#d7991f", "gap")}
    <g clipPath={`url(#${clip})`}>
      {bands.map(band => {
        const clock = band.times ?? times;
        const indexes = [...new Set([...plotIndexes(clock, band.upper, first, last), ...plotIndexes(clock, band.lower, first, last)])].sort((a, b) => a - b);
        const points = (selected: number[], bounds: number[]) =>
          selected.map(i => `${x(clock[i]).toFixed(2)},${y(bounds[i]).toFixed(2)}`);
        const polygon = [...points(indexes, band.upper), ...points(indexes.reverse(), band.lower)].join(" ");
        return <polygon key={band.title} data-uncertainty-band="true" points={polygon} fill={band.color} opacity=".14"><title>{band.title}</title></polygon>;
      })}
      {trace({ times, values, segmentIds, title, color }, 0)}
      {overlays.map((line, i) => trace(line, i + 1))}
    </g>
    {threshold !== undefined && <g className="ws-threshold">
      <line x1={L} x2={width - R} y1={y(threshold)} y2={y(threshold)} stroke="#b45b12" strokeDasharray="6 4" />
      <text x={width - R - 4} y={Math.max(10, y(threshold) - 4)} textAnchor="end">{thresholdLabel} {number(threshold)}</text>
    </g>}
    {markers.filter(m => m.time >= first && m.time <= last).map((m, index) => {
      const markerX = x(m.time), alignEnd = markerX + m.label.length * 6 > width - R;
      return <g key={index} data-truth-onset={m.annotation ? undefined : m.time} className="ws-time-marker">
        <line x1={markerX} x2={markerX} y1={top} y2={bottom} stroke="#6b7d91" strokeDasharray={m.annotation ? "5 3" : "3 3"} />
        <text x={markerX + (alignEnd ? -4 : 4)} y={top + 9 + 12 * (m.labelRow ?? 0)} textAnchor={alignEnd ? "end" : "start"}>{m.label}</text>
      </g>;
    })}
  </>;
});

export const Plot = memo(function Plot(props: PlotProps) {
  const { times, title, axis, threshold, color = palette[0], overlays = [], gaps = [], stepAfter,
    formatTime = time => clockText(axis, time), onHoverTime, onSelectTime, selectedTime } = props;
  const timeline = useContext(Cursor);
  const [first, last] = useContext(Viewport) ?? props.timeDomain ?? [times[0], times.at(-1)!];
  const initialHeight = props.height ?? (timeline ? 112 : 146);
  const scale = useMemo(() => valueScale(props, first, last), [props, first, last]);
  const { ref, width, height } = useSize(initialHeight, !!scale && times.length > 0);
  const [localHover, setHover] = useState<number | null>(null);
  const [localPin, setPin] = useState<number>();
  const pointer = useRef<number | null>(null);
  const dragged = useRef(false);
  const geometry = useMemo(() => {
    return scale && { ...scale, width, height, first, last, top: 9, bottom: height - (timeline ? 9 : 26) };
  }, [scale, first, last, width, height, !!timeline]);
  if (!times.length) return null;
  if (!geometry) return <div className="ws-notice">{title} · No measured values in this window.</div>;

  const x = (t: number) => xAt(t, first, last, width);
  const pointerTime = (clientX: number) => {
    const rect = ref.current!.getBoundingClientRect();
    const fraction = ((clientX - rect.left) / rect.width * width - L) / (width - L - R);
    return first + clamp(fraction, 0, 1) * (last - first);
  };
  const hover = timeline ? timeline.hover : localHover;
  const pinned = selectedTime ?? timeline?.pinned ?? localPin;
  const at = hover ?? pinned;
  const active = at != null && at >= first && at <= last;
  const move = timeline?.move ?? setHover;
  function select(time: number) {
    if (timeline) timeline.pin(time, onSelectTime);
    else { setPin(time); onSelectTime?.(time); }
  }
  function read(line: Samples) {
    if (!active || at < line.times[0] || at > line.times.at(-1)!) return null;
    const i = sampleIndex(line.times, at, stepAfter);
    const j = lowerBound(line.times, at);
    if (j > 0 && line.times[j] > at && (line.segmentIds ? line.segmentIds[j - 1] !== line.segmentIds[j]
      : crossesGap(gaps, line.times[j - 1], line.times[j]))) return null;
    const value = line.values[i];
    return value == null ? null : { value, t: line.times[i] };
  }
  const tracks = [{ ...props, color, dash: undefined }, ...overlays].map(line => ({ line, sample: read(line) }));
  const drag = timeline?.drag;
  return <figure className="ws-plot" data-overlays={overlays.length > 0 || undefined}>
    <figcaption>
      <span className="ws-track-title" title={title}><i style={{ borderColor: color }} />{title}</span>
      {!props.hideReadout && (active ? <span className="ws-track-values">
        {!timeline && <span>{formatTime(at)}</span>}
        {tracks.map(({ line, sample }, i) => {
          const value = sample ? number(sample.value) : "—";
          const description = `${line.title} · ${sample ? formatTime(sample.t) : "Missing"} · ${value}`;
          return <span key={i} title={description} aria-label={description}>
            {!!overlays.length && <i style={{ borderColor: line.color, borderTopStyle: line.dash ? "dashed" : "solid" }} />}{value}
          </span>;
        })}
      </span> : <span className="ws-count">{times.length.toLocaleString("en")} {times.length === 1 ? "point" : "points"}</span>)}
    </figcaption>
    <svg className="ws-track" ref={ref} style={{ height: `var(--track-height, ${initialHeight}px)` }}
      viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" tabIndex={0}
      aria-label={tr("{0} time series{1}", {0: title, 1: threshold === undefined ? "" : tr(", threshold {0}", {0: number(threshold)})})}
      aria-description={timeline ? "Left and right arrows select samples. Shift and arrows pan. Plus and minus zoom. Zero fits all." : "Left and right arrows select samples."}
      onKeyDown={e => {
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        const direction = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (direction && e.shiftKey && timeline) timeline.pan(direction);
        else if (direction || e.key === "Home" || e.key === "End") {
          const start = lowerBound(times, first);
          const end = lowerBound(times, last);
          const stop = times[end] === last ? end : end - 1;
          if (start > stop) return;
          const next = pinned == null ? start : sampleIndex(times, pinned, stepAfter) + direction;
          move(null);
          select(times[e.key === "Home" ? start : e.key === "End" ? stop : clamp(next, start, stop)]);
        } else if (timeline && (e.key === "+" || e.key === "=")) timeline.zoom(.5);
        else if (timeline && e.key === "-") timeline.zoom(2);
        else if (timeline && e.key === "0") timeline.fit();
        else if (e.key === "Escape") { move(null); timeline?.clear?.(); setPin(undefined); }
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={e => {
        if (!timeline || e.button !== 0 || !e.isPrimary) return;
        pointer.current = e.clientX;
        dragged.current = false;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => {
        const time = pointerTime(e.clientX);
        if (timeline && pointer.current != null && Math.abs(e.clientX - pointer.current) > 4) {
          dragged.current = true;
          timeline.setDrag([pointerTime(pointer.current), time]);
        } else {
          move(time);
          onHoverTime?.(time);
        }
      }}
      onPointerUp={e => {
        if (timeline && pointer.current != null && dragged.current) {
          const a = pointerTime(pointer.current), b = pointerTime(e.clientX);
          timeline.setDrag(undefined);
          if (Math.abs(e.clientX - pointer.current) > 4) timeline.change([Math.min(a, b), Math.max(a, b)]);
        }
        pointer.current = null;
      }}
      onPointerCancel={() => { pointer.current = null; timeline?.setDrag(undefined); move(null); }}
      onPointerLeave={() => move(null)}
      onClick={e => {
        if (!dragged.current) select(times[sampleIndex(times, pointerTime(e.clientX), stepAfter)]);
        dragged.current = false;
      }}>
      <Curves plot={props} geometry={geometry} />
      {drag && <rect x={x(Math.min(...drag))} y={0} width={Math.abs(x(drag[1]) - x(drag[0]))} height={height} fill="#0865ce" opacity=".14" />}
      {pinned != null && pinned >= first && pinned <= last && <line data-selected-time={pinned} x1={x(pinned)} x2={x(pinned)}
        y1={0} y2={geometry.bottom} stroke="#1459a3" strokeWidth="1.2" />}
      {hover != null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={geometry.bottom} stroke="#435973" strokeDasharray="3 2" />}
      {active && tracks.map(({ line, sample }, i) => sample && sample.t >= first && sample.t <= last &&
        <circle key={i} cx={x(sample.t)} cy={yAt(sample.value, geometry)} r={3.2} stroke="white" strokeWidth="1.2" fill={line.color} />)}
      {!timeline && labels(props, first, last, width, height)}
    </svg>
  </figure>;
});

type Signals = Selection & {
  dataset: Dataset; signals: string[]; range?: Range; intervals?: Interval[]; markers?: Marker[];
  /** Add to native sample times when sharing a timeline across aligned sources. */
  timeOffset?: number;
  timeBands?: TimeBand[]; label?: (signal: string) => string; onRangeChange?: (range: Range) => void;
};

export function SignalPlots(props: Signals) {
  const parent = useContext(Viewport);
  const { dataset, signals, range, onRangeChange, selectedTime, onSelectTime } = props;
  if (!signals.length) return <p className="ws-muted">Select signals to plot.</p>;
  if (parent) return <SignalTracks {...props} />;
  const axis = dataset.metadata.time, [start, end] = range ?? [axis.start, axis.end];
  return <Timeline start={start} end={end} axis={axis} storageKey={`signals.${dataset.id}.${start}.${end}`}
    selectedTime={selectedTime} onSelectTime={onSelectTime} onRangeChange={onRangeChange}>
    <SignalTracks {...props} timeOffset={0} />
  </Timeline>;
}

function useSeries(id: string, wanted: string, start?: number, end?: number) {
  const cache = useMemo(() => cachedSeries(id, start === undefined || end === undefined ? undefined : [start, end]), [id, start, end]);
  useSyncExternalStore(cache.subscribe, cache.snapshot, cache.snapshot);
  useEffect(() => {
    // Finish requests even if a signal is hidden meanwhile to warm its cache.
    void cache.load(JSON.parse(wanted));
  }, [cache, wanted]);
  return cache;
}

function SignalTracks({ dataset, signals, range, intervals, selectedTime, onSelectTime, markers, timeBands, timeOffset = 0,
  label = name => namedSignal(dataset, name) }: Signals) {
  const [left, right] = useContext(Viewport)!;
  const axis = dataset.metadata.time;
  const first = Math.max(left - timeOffset, range?.[0] ?? axis.start);
  const last = Math.min(right - timeOffset, range?.[1] ?? axis.end);
  const allNames = dataset.metadata.columns.map(column => column.name);
  const small = dataset.metadata.rowCount <= 1600 && allNames.length <= 24;
  const base = useSeries(dataset.id, JSON.stringify(small ? allNames : signals), range?.[0], range?.[1]);
  const zoomed = first > (range?.[0] ?? axis.start) || last < (range?.[1] ?? axis.end);
  const sampled = zoomed && last >= first ? signals.filter(name => {
    const data = base.signals.get(name);
    return data && data.displayRows < data.sourceRows;
  }) : [];
  const detail = useSeries(dataset.id, JSON.stringify(sampled), sampled.length ? first : range?.[0], sampled.length ? last : range?.[1]);
  const onset = dataset.metadata.external?.faultOnsetSeconds;
  const gaps = dataset.metadata.quality?.gaps.map(gap => ({ start: gap.start + timeOffset, end: gap.end + timeOffset }));
  const preview = signals.map(name => detail.signals.get(name) ?? base.signals.get(name)).find(data => data && data.displayRows < data.sourceRows);
  return <div className="ws-signal-plots">
    {signals.map((name, i) => {
      const data = detail.signals.get(name) ?? base.signals.get(name);
      const error = detail.errors.get(name) ?? base.errors.get(name);
      return data ? <Plot key={name} times={timeOffset ? data.times.map(time => time + timeOffset) : data.times}
        values={data.values} segmentIds={data.segmentIds} color={palette[i % palette.length]}
        gaps={gaps} title={label(name)} axis={axis} timeBands={timeBands} formatTime={t => timeLabel(axis, t - timeOffset)}
        markers={markers ?? (onset == null ? [] : [{ time: onset + timeOffset, label: "Published fault onset" }])}
        intervals={intervals} selectedTime={selectedTime} onSelectTime={onSelectTime} /> :
        <figure className="ws-plot ws-plot-pending" key={name}><figcaption>{name}</figcaption><div className="ws-plot-placeholder">
          {error ? <div role="alert"><p>{errorMessage(error)}</p><button type="button" className="ws-outlined" onClick={() => void base.load([name], true)}>Retry signal</button></div> : <span role="status">Loading {name}…</span>}
        </div></figure>;
    })}
    {preview && <p className="ws-muted">Overview preserves extrema · {preview.sourceRows.toLocaleString("en")} source rows. Analysis uses every selected row.</p>}
    {sampled.some(name => detail.errors.has(name)) && <p className="ws-error" role="alert">Showing overview samples. <button type="button" onClick={() => void detail.load(sampled, true)}>Retry detail</button></p>}
  </div>;
}
