import { REGIONS, REGION_INFO } from "../../../shared/cognition";
import { ANATOMICAL_ANCHORS } from "./geometry";
import { setState, useStore } from "../state/store";

/** Lightweight 2D fallback when WebGL is unavailable: same regions, same real counts and events. */
export default function Fallback2D() {
  const counts = useStore((s) => s.status?.graph.regions);
  const events = useStore((s) => s.events);
  const recent = new Set(events.slice(-8).map((e) => e.region));
  return (
    <svg viewBox="-2.2 -1.8 4.4 3.4" className="fallback2d" data-testid="cortex-2d">
      <ellipse cx="0" cy="-0.2" rx="1.7" ry="1.15" fill="none" stroke="#1e4b7a" strokeWidth="0.02" />
      {REGIONS.map((r) => {
        const a = ANATOMICAL_ANCHORS[r];
        return (
          <g key={r} transform={`translate(${a.x} ${-a.y})`} onClick={() => setState({ selection: { kind: "region", id: r } })} style={{ cursor: "pointer" }}>
            <circle r={recent.has(r) ? 0.12 : 0.08} fill={REGION_INFO[r].color} opacity={recent.has(r) ? 1 : 0.6} />
            <text y="-0.15" fontSize="0.09" fill="#cfe8ff" textAnchor="middle">
              {REGION_INFO[r].name} ({counts?.[r]?.total ?? 0})
            </text>
          </g>
        );
      })}
    </svg>
  );
}
