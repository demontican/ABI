import * as THREE from "three";
import type { RegionId } from "../../../shared/cognition";
import { REGIONS } from "../../../shared/cognition";

/**
 * Original procedural brain geometry (no external assets). Coordinates: +x anterior
 * (frontal), +y superior, ±z hemispheres. Regions are software subsystems placed at
 * evocative positions; this is not an anatomical model.
 */

export const ANATOMICAL_ANCHORS: Record<RegionId, THREE.Vector3> = {
  executive: new THREE.Vector3(1.05, 0.95, 0.15),
  intent: new THREE.Vector3(1.6, 0.25, 0.45),
  decision: new THREE.Vector3(1.25, -0.4, 0.35),
  planning: new THREE.Vector3(0.45, 1.25, -0.2),
  execution: new THREE.Vector3(-0.25, 1.3, 0.25),
  reasoning: new THREE.Vector3(-0.95, 0.95, 0.45),
  memory: new THREE.Vector3(0.25, -0.5, 0.95),
  verification: new THREE.Vector3(-1.5, 0.2, 0.2),
  learning: new THREE.Vector3(-1.05, -0.85, 0.35),
  proactive: new THREE.Vector3(-0.5, -1.55, 0.05),
};

/** Abstract network layout: regions on a ring with executive at the centre. */
export const NETWORK_ANCHORS: Record<RegionId, THREE.Vector3> = (() => {
  const out = {} as Record<RegionId, THREE.Vector3>;
  const ring = REGIONS.filter((r) => r !== "executive");
  ring.forEach((r, i) => {
    const a = (i / ring.length) * Math.PI * 2;
    out[r] = new THREE.Vector3(Math.cos(a) * 2.1, Math.sin(a) * 1.5, Math.sin(a * 2) * 0.35);
  });
  out.executive = new THREE.Vector3(0, 0, 0);
  return out;
})();

// deterministic PRNG
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

interface Ellipsoid {
  c: THREE.Vector3;
  r: THREE.Vector3;
  weight: number;
}
const SHAPES: Ellipsoid[] = [
  // cerebral hemispheres
  { c: new THREE.Vector3(0.05, 0.25, 0.52), r: new THREE.Vector3(1.62, 1.12, 0.72), weight: 0.36 },
  { c: new THREE.Vector3(0.05, 0.25, -0.52), r: new THREE.Vector3(1.62, 1.12, 0.72), weight: 0.36 },
  // temporal lobes
  { c: new THREE.Vector3(0.3, -0.32, 0.78), r: new THREE.Vector3(0.95, 0.48, 0.42), weight: 0.08 },
  { c: new THREE.Vector3(0.3, -0.32, -0.78), r: new THREE.Vector3(0.95, 0.48, 0.42), weight: 0.08 },
  // cerebellum
  { c: new THREE.Vector3(-1.05, -0.78, 0), r: new THREE.Vector3(0.62, 0.38, 0.9), weight: 0.09 },
  // brainstem
  { c: new THREE.Vector3(-0.5, -1.15, 0), r: new THREE.Vector3(0.2, 0.62, 0.2), weight: 0.03 },
];
const inside = (p: THREE.Vector3, e: Ellipsoid, shrink = 0.985) => {
  const x = (p.x - e.c.x) / (e.r.x * shrink);
  const y = (p.y - e.c.y) / (e.r.y * shrink);
  const z = (p.z - e.c.z) / (e.r.z * shrink);
  return x * x + y * y + z * z < 1;
};
/** Gyri-like folding: low-cost layered sinusoidal displacement (procedural, original). */
const gyri = (d: THREE.Vector3) => 0.045 * Math.sin(9 * d.x + 4 * d.y) * Math.cos(8 * d.y - 5 * d.z) + 0.025 * Math.sin(17 * d.z + 11 * d.x);

export interface BrainGeometryData {
  positions: Float32Array;
  regions: Float32Array; // region index per point
  linePositions: Float32Array;
  lineRegions: Float32Array;
  count: number;
}

export function nearestRegion(p: THREE.Vector3, anchors = ANATOMICAL_ANCHORS): number {
  let best = 0;
  let bd = Infinity;
  REGIONS.forEach((r, i) => {
    const d = p.distanceToSquared(anchors[r]);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

export function buildBrain(pointCount = 4200, seed = 7): BrainGeometryData {
  const rnd = mulberry32(seed);
  const pts: THREE.Vector3[] = [];
  const dir = new THREE.Vector3();
  let guard = 0;
  while (pts.length < pointCount && guard++ < pointCount * 20) {
    // choose a shape proportional to surface weight
    let u = rnd();
    let shape = SHAPES[0];
    for (const s of SHAPES) {
      if (u < s.weight) {
        shape = s;
        break;
      }
      u -= s.weight;
    }
    dir.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
    if (dir.lengthSq() < 1e-4 || dir.lengthSq() > 1) continue;
    dir.normalize();
    const depth = rnd() < 0.12 ? 0.55 + rnd() * 0.4 : 1; // a few interior points for volume
    const p = new THREE.Vector3(dir.x * shape.r.x, dir.y * shape.r.y, dir.z * shape.r.z).multiplyScalar(depth * (1 + gyri(dir))).add(shape.c);
    if (depth === 1 && SHAPES.some((s) => s !== shape && inside(p, s))) continue; // union surface
    if (shape.weight > 0.3 && p.y < -0.55) continue; // flatten cerebral base
    if (shape.weight > 0.3 && Math.abs(p.z) < 0.07 && p.y > 0.2) continue; // longitudinal fissure
    pts.push(p);
  }
  const n = pts.length;
  const positions = new Float32Array(n * 3);
  const regions = new Float32Array(n);
  pts.forEach((p, i) => {
    positions.set([p.x, p.y, p.z], i * 3);
    regions[i] = nearestRegion(p);
  });

  // neighbour edges via spatial hash
  const cell = 0.22;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  pts.forEach((p, i) => {
    const k = key(Math.floor(p.x / cell), Math.floor(p.y / cell), Math.floor(p.z / cell));
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });
  const lines: number[] = [];
  const lineReg: number[] = [];
  const seen = new Set<number>();
  pts.forEach((p, i) => {
    const cx = Math.floor(p.x / cell),
      cy = Math.floor(p.y / cell),
      cz = Math.floor(p.z / cell);
    const cand: [number, number][] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of grid.get(key(cx + dx, cy + dy, cz + dz)) ?? []) {
            if (j === i) continue;
            const d = p.distanceTo(pts[j]);
            if (d < cell) cand.push([j, d]);
          }
    cand.sort((a, b) => a[1] - b[1]);
    for (const [j] of cand.slice(0, 3)) {
      const id = i < j ? i * n + j : j * n + i;
      if (seen.has(id)) continue;
      seen.add(id);
      lines.push(p.x, p.y, p.z, pts[j].x, pts[j].y, pts[j].z);
      lineReg.push(regions[i], regions[j]);
    }
  });
  return { positions, regions, linePositions: new Float32Array(lines), lineRegions: new Float32Array(lineReg), count: n };
}

/** Stable position of a record node near its region anchor (hash-based, never random per frame). */
export function recordPosition(id: string, anchor: THREE.Vector3, layout: "anatomical" | "network", out = new THREE.Vector3()) {
  const r = mulberry32(hashString(id));
  const u = r() * 2 - 1;
  const th = r() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  const rad = layout === "network" ? 0.25 + r() * 0.45 : 0.12 + r() * 0.32;
  out.set(s * Math.cos(th), u, s * Math.sin(th)).multiplyScalar(rad).add(anchor);
  if (layout === "anatomical") {
    // push slightly outward so records float just above the cortex surface
    const outward = anchor.clone().setY(anchor.y - 0.1).normalize().multiplyScalar(0.18);
    out.add(outward);
  }
  return out;
}
