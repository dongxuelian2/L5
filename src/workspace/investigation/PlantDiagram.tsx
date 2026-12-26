import { useId } from "react";

function Vessel({ x, y, name, selected }: { x: number; y: number; name: string; selected: boolean }) {
  return <g transform={`translate(${x} ${y})`} className={selected ? "plant-highlight" : ""}>
    <rect x="-43" y="-55" width="86" height="110" rx="24" className="plant-body" />
    <path d="M-42 -12 Q-21 -17 0 -12 T42 -12 V31 A23 23 0 0 1 19 54 H-19 A23 23 0 0 1 -42 31 Z" className="plant-liquid" />
    <path d="M-43 -28 H-49 V30 H-43 M43 -28 H49 V30 H43 M0 -64 V30 M-20 22 L0 30 L20 22" />
    <rect x="-12" y="-79" width="24" height="15" rx="2" className="plant-body" />
    <path d="M-6 -75 V-68 M0 -75 V-68 M6 -75 V-68" />
    <text y="78" className="plant-equipment">{name}</text>
  </g>;
}

function Valve({ x, y }: { x: number; y: number }) {
  return <g transform={`translate(${x} ${y})`}>
    <path d="M-10 -6 L10 6 V-6 L-10 6 Z M0 0 V-10 M-6 -10 H6 A6 6 0 0 0 -6 -10" fill="white" />
  </g>;
}

function Stream({ from, to, y, arrow }: { from: number; to: number; y: number; arrow: string }) {
  return <path d={`M${from} ${y} H${(from + to) / 2} H${to}`} markerMid={arrow} />;
}

function Eastman({ condenser, arrow }: { condenser: boolean; arrow: string }) {
  return <>
    <path d="M26 113 H84 V185 M26 137 H84 M26 161 H84 M26 185 H84 M84 113 H135" />
    <text x="52" y="96">Feeds</text>
    <path d="M445 106 V40 H354 M296 40 H106 V110" markerEnd={arrow} />
    <path d="M445 40 H521" markerEnd={arrow} />
    <text x="547" y="44">Purge</text>
    <Stream from={219} to={296} y={120} arrow={arrow} />
    <Stream from={354} to={402} y={120} arrow={arrow} />
    <Stream from={488} to={589} y={177} arrow={arrow} />
    <path d="M641 203 H730" markerEnd={arrow} />
    <text x="690" y="190">Product</text>
    <path d="M354 25 L296 16 V64 L354 55 Z" className="plant-body" />
    <path d="M339 40 H311" markerEnd={arrow} />
    <text x="325" y="82">Recycle compressor</text>
    <Vessel x={176} y={152} name="Reactor" selected={!condenser} />
    <g className={condenser ? "plant-highlight" : ""}>
      <circle cx="325" cy="120" r="29" className="plant-body" />
      <path d="M296 120 H309 L316 106 L330 134 L337 120 H354" />
      <text x="325" y="170" className="plant-equipment">Condenser</text>
      <rect x="402" y="100" width="86" height="107" rx="25" className="plant-body" />
      <path d="M403 151 Q424 146 445 151 T487 151 V182 A24 24 0 0 1 463 206 H427 A24 24 0 0 1 403 182 Z" className="plant-liquid" />
      <text x="445" y="230" className="plant-equipment">Separator</text>
    </g>
    <rect x="589" y="83" width="52" height="134" rx="20" className="plant-body" />
    <path d="M589 110 H627 M641 129 H603 M589 148 H627 M641 167 H603 M589 186 H627" />
    <text x="615" y="240" className="plant-equipment">Stripper</text>
    <g className="plant-step">
      {condenser ? <>
        <path d="M259 220 H270 M290 220 H369 V145 L349 136" />
        <Valve x={280} y={220} />
        <circle cx="258" cy="220" r="3.5" fill="currentColor" />
        <text x="315" y="244">Coolant step</text>
      </> : <>
        <path d="M30 216 H62 M82 216 H108 V177 H127" />
        <Valve x={72} y={216} />
        <circle cx="30" cy="216" r="3.5" fill="currentColor" />
        <text x="72" y="240">Coolant step</text>
      </>}
    </g>
  </>;
}

function Cascade({ arrow, warm }: { arrow: string; warm: boolean }) {
  return <>
    <Stream from={293} to={467} y={119} arrow={arrow} />
    <path d="M553 119 H706" markerEnd={arrow} />
    <text x="380" y="104">Effluent</text>
    <text x="635" y="104">Product</text>
    <g className="plant-step">
      <path d="M54 119 H112 M132 119 H207" />
      <Valve x={122} y={119} />
      <circle cx="54" cy="119" r="3.5" fill="currentColor" />
      <text x="122" y="84">{warm ? "Warm feed" : "Lean feed"}</text>
    </g>
    {[250, 510].map((x, index) => <g key={x}>
      <Vessel x={x} y={129} name={`Reactor ${index + 1}`} selected={index === 0} />
      <path d={`M${x + 49} 153 h30 v75 h-19 m-20 0 h-40`} />
      <Valve x={x + 50} y={228} />
      <text x={x - 30} y={232}>Jacket {index + 1}</text>
    </g>)}
  </>;
}

export function PlantDiagram({ plant, scenario, description }: { plant: string; scenario: string; description: string }) {
  const id = useId();
  const arrow = `url(#${id})`;
  return <div className="plant-diagram">
    <svg viewBox="0 0 760 268" role="img" aria-label={description} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
      <defs>
        <marker id={id} markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto" refX="6" refY="4">
          <path d="M0 0 L8 4 L0 8 Z" fill="currentColor" stroke="none" />
        </marker>
      </defs>
      {plant === "tep" ? <Eastman condenser={scenario === "condenser-cooling"} arrow={arrow} /> :
        <Cascade arrow={arrow} warm={scenario === "cstr-feed-warming"} />}
    </svg>
  </div>;
}
