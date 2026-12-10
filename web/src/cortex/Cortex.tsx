import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { CameraControls, Html, PerformanceMonitor, Stars } from "@react-three/drei";
import { EffectComposer, Bloom, Vignette } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { REGIONS, REGION_INFO, type GraphNodeDTO, type RegionId } from "../../../shared/cognition";
import { ANATOMICAL_ANCHORS, NETWORK_ANCHORS, buildBrain, recordPosition } from "./geometry";
import { activation, applyEvent, decay, failure, nodeFlash, pulses } from "./activity";
import { TYPE_COLORS } from "./palette";
import { getState, onCognitiveEvent, setState, useStore, api } from "../state/store";

const REGION_COLORS = REGIONS.map((r) => new THREE.Color(REGION_INFO[r].color));



const EDGE_COLORS: Record<string, string> = {
  selects: "#ffd36b",
  rejects: "#7a3a46",
  contradicts: "#ff4d5e",
  supersedes: "#b07bff",
  verifies: "#ffae6b",
  learns_from: "#ff7be0",
  executes: "#3dffa0",
  retrieves: "#5c9dff",
  supports: "#66d9ff",
};

function anchorsFor(layout: "anatomical" | "network") {
  return layout === "network" ? NETWORK_ANCHORS : ANATOMICAL_ANCHORS;
}

// ───────────────────────── brain shell (points + filaments) ─────────────────────────

const shellVertex = /* glsl */ `
  attribute float aRegion;
  uniform float uAct[10];
  uniform float uFail[10];
  uniform vec3 uColor[10];
  uniform float uIsolate;
  uniform float uTime;
  uniform float uSize;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    int r = int(aRegion + 0.5);
    float act = uAct[r];
    float fl = uFail[r];
    float iso = (uIsolate < 0.0 || abs(uIsolate - aRegion) < 0.5) ? 1.0 : 0.12;
    vec3 base = mix(vec3(0.3, 0.7, 1.0), uColor[r], 0.35);
    vColor = mix(base * (0.8 + act * 1.6), vec3(1.0, 0.25, 0.3), clamp(fl, 0.0, 1.0) * 0.8);
    vAlpha = iso * (0.7 + 0.3 * min(act, 1.0));
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (1.0 + act * 0.8) * (6.0 / -mv.z);
  }
`;
const pointFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vColor, a * a * vAlpha);
  }
`;
const lineFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() { gl_FragColor = vec4(vColor, 0.42 * vAlpha); }
`;

function BrainShell({ quality }: { quality: number }) {
  const layout = useStore((s) => s.layout);
  const isolate = useStore((s) => s.isolate);
  const data = useMemo(() => buildBrain(Math.round(6000 * quality)), [quality]);
  const uniforms = useMemo(
    () => ({
      uAct: { value: Array.from(activation) },
      uFail: { value: Array.from(failure) },
      uColor: { value: REGION_COLORS },
      uIsolate: { value: -1 },
      uTime: { value: 0 },
      uSize: { value: 3.4 },
    }),
    [],
  );
  const group = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    for (let i = 0; i < 10; i++) {
      uniforms.uAct.value[i] = activation[i];
      uniforms.uFail.value[i] = failure[i];
    }
    uniforms.uIsolate.value = isolate ? REGIONS.indexOf(isolate) : -1;
    uniforms.uTime.value += dt;
    if (group.current) {
      const target = layout === "anatomical" ? 1 : 0;
      const s = THREE.MathUtils.damp(group.current.scale.x, target, 5, dt);
      group.current.scale.setScalar(Math.max(s, 0.0001));
      group.current.visible = s > 0.02;
    }
  });
  const pointGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute("aRegion", new THREE.BufferAttribute(data.regions, 1));
    return g;
  }, [data]);
  const lineGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data.linePositions, 3));
    g.setAttribute("aRegion", new THREE.BufferAttribute(data.lineRegions, 1));
    return g;
  }, [data]);
  useEffect(() => () => (pointGeo.dispose(), lineGeo.dispose()), [pointGeo, lineGeo]);
  return (
    <group ref={group}>
      <lineSegments geometry={lineGeo} raycast={() => null}>
        <shaderMaterial vertexShader={shellVertex} fragmentShader={lineFragment} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </lineSegments>
      <points geometry={pointGeo} raycast={() => null}>
        <shaderMaterial vertexShader={shellVertex} fragmentShader={pointFragment} uniforms={uniforms} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </points>
    </group>
  );
}

// ───────────────────────── region anchors ─────────────────────────

function RegionAnchors() {
  const layout = useStore((s) => s.layout);
  const counts = useStore((s) => s.status?.graph.regions);
  const selection = useStore((s) => s.selection);
  const isolate = useStore((s) => s.isolate);
  const refs = useRef<(THREE.Mesh | null)[]>([]);
  const groups = useRef<(THREE.Group | null)[]>([]);
  useFrame((_, dt) => {
    REGIONS.forEach((r, i) => {
      const g = groups.current[i];
      if (!g) return;
      g.position.lerp(anchorsFor(layout)[r], 1 - Math.exp(-dt * 4));
      const m = refs.current[i];
      if (m) {
        const s = 0.045 + Math.min(activation[i], 1) * 0.02;
        m.scale.setScalar(s / 0.06);
        (m.material as THREE.MeshBasicMaterial).color.copy(REGION_COLORS[i]).multiplyScalar(0.75 + Math.min(activation[i], 1) * 0.45);
        if (failure[i] > 0.2) (m.material as THREE.MeshBasicMaterial).color.lerp(new THREE.Color("#ff3344"), Math.min(failure[i], 1));
      }
    });
  });
  return (
    <>
      {REGIONS.map((r, i) => {
        const dim = isolate && isolate !== r;
        const selected = selection?.kind === "region" && selection.id === r;
        return (
          <group key={r} ref={(g) => void (groups.current[i] = g)} position={ANATOMICAL_ANCHORS[r]}>
            <mesh
              ref={(m) => void (refs.current[i] = m)}
              onClick={(e) => {
                e.stopPropagation();
                setState({ selection: { kind: "region", id: r }, focusRegion: r });
              }}
              onPointerOver={() => (document.body.style.cursor = "pointer")}
              onPointerOut={() => (document.body.style.cursor = "")}
            >
              <sphereGeometry args={[0.06, 20, 20]} />
              <meshBasicMaterial color={REGION_COLORS[i]} transparent opacity={dim ? 0.15 : 1} toneMapped={false} />
            </mesh>
            <Html center style={{ pointerEvents: "none", opacity: dim ? 0.2 : 1 }} position={[0, 0.13, 0]} zIndexRange={[10, 0]}>
              <div className={`region-label ${selected ? "selected" : ""}`}>
                <i style={{ background: REGION_INFO[r].color }} />
                {REGION_INFO[r].name}
                <span>{counts?.[r]?.total ?? 0}</span>
              </div>
            </Html>
          </group>
        );
      })}
    </>
  );
}

// ───────────────────────── record nodes (instanced) ─────────────────────────

function RecordNodes() {
  const nodes = useStore((s) => s.graph.nodes);
  const edges = useStore((s) => s.graph.edges);
  const layout = useStore((s) => s.layout);
  const isolate = useStore((s) => s.isolate);
  const highlight = useStore((s) => s.highlight);
  const selection = useStore((s) => s.selection);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const capacity = 2000;
  const visible = useMemo(() => nodes.filter((n) => !isolate || n.region === isolate).slice(0, capacity), [nodes, isolate]);
  const current = useRef(new Map<string, THREE.Vector3>());
  const targets = useMemo(() => {
    const m = new Map<string, THREE.Vector3>();
    for (const n of visible) m.set(n.id, recordPosition(n.id, anchorsFor(layout)[n.region], layout));
    return m;
  }, [visible, layout]);
  const hl = useMemo(() => new Set(highlight?.nodeIds ?? []), [highlight]);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);

  // edges among visible records
  const edgeGeo = useMemo(() => new THREE.BufferGeometry(), []);
  const visEdges = useMemo(() => edges.filter((e) => targets.has(e.src) && targets.has(e.dst)), [edges, targets]);
  useEffect(() => () => edgeGeo.dispose(), [edgeGeo]);
  // Allocate edge buffers only when the visible edge set changes (not per frame).
  const edgeBuf = useMemo(() => {
    const pos = new THREE.BufferAttribute(new Float32Array(Math.max(1, visEdges.length) * 6), 3);
    const colr = new THREE.BufferAttribute(new Float32Array(Math.max(1, visEdges.length) * 6), 3);
    edgeGeo.setAttribute("position", pos);
    edgeGeo.setAttribute("color", colr);
    edgeGeo.setDrawRange(0, visEdges.length * 2);
    return { pos, colr };
  }, [visEdges, edgeGeo]);

  useFrame((_, dt) => {
    const m = mesh.current;
    if (!m) return;
    const now = performance.now();
    const k = 1 - Math.exp(-dt * 5);
    visible.forEach((n, i) => {
      const target = targets.get(n.id)!;
      let p = current.current.get(n.id);
      if (!p) current.current.set(n.id, (p = target.clone()));
      p.lerp(target, k);
      const flash = nodeFlash.get(n.id);
      const fa = flash ? Math.max(0, 1 - (now - flash.t) / 1800) : 0;
      const isSel = selection?.kind === "node" && selection.id === n.id;
      const isHl = hl.has(n.id);
      const dimmed = (highlight && !isHl) || n.status === "rejected" || n.archived;
      const s = 0.02 + Math.min(n.weight, 6) * 0.003 + fa * 0.018 + (isHl || isSel ? 0.02 : 0);
      tmp.position.copy(p);
      tmp.scale.setScalar(s / 0.03);
      tmp.updateMatrix();
      m.setMatrixAt(i, tmp.matrix);
      col.set(flash?.fail && fa > 0 ? "#ff3b4e" : n.status === "failed" || n.status === "denied" ? "#ff5c6b" : TYPE_COLORS[n.type] ?? "#ffffff");
      col.multiplyScalar(dimmed ? 0.25 : 0.9 + fa * 1.2 + (isHl || isSel ? 0.8 : 0));
      m.setColorAt(i, col);
    });
    m.count = visible.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;

    // edge buffer
    const arr = edgeBuf.pos.array as Float32Array;
    const carr = edgeBuf.colr.array as Float32Array;
    visEdges.forEach((e, i) => {
      const a = current.current.get(e.src),
        b = current.current.get(e.dst);
      if (!a || !b) return;
      arr.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6);
      col.set(EDGE_COLORS[e.type] ?? "#3fa7d6").multiplyScalar(0.35 + Math.min(e.weight, 5) * 0.15);
      carr.set([col.r, col.g, col.b, col.r, col.g, col.b], i * 6);
    });
    edgeBuf.pos.needsUpdate = true;
    edgeBuf.colr.needsUpdate = true;
  });

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    const n = visible[e.instanceId ?? -1];
    if (n) setState({ selection: { kind: "node", id: n.id } });
  };
  return (
    <>
      <lineSegments geometry={edgeGeo} raycast={() => null}>
        <lineBasicMaterial vertexColors transparent opacity={0.7} blending={THREE.AdditiveBlending} depthWrite={false} />
      </lineSegments>
      <instancedMesh ref={mesh} args={[undefined, undefined, capacity]} onClick={onClick} frustumCulled={false}>
        <sphereGeometry args={[0.03, 10, 10]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </>
  );
}

// ───────────────────────── event-driven signals ─────────────────────────

function Signals() {
  const layout = useStore((s) => s.layout);
  const mesh = useRef<THREE.InstancedMesh>(null);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);
  const curve = useMemo(() => new THREE.QuadraticBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()), []);
  const TRAIL = 6;
  useFrame((_, dt) => {
    decay(dt);
    const m = mesh.current;
    if (!m) return;
    const now = performance.now();
    const A = anchorsFor(layout);
    let n = 0;
    for (let p = pulses.length - 1; p >= 0; p--) {
      const pl = pulses[p];
      const t = (now - pl.t0) / 900;
      if (t > 1.3) {
        pulses.splice(p, 1);
        continue;
      }
      curve.v0.copy(A[pl.from]);
      curve.v2.copy(A[pl.to]);
      curve.v1.copy(curve.v0).add(curve.v2).multiplyScalar(0.5).multiplyScalar(1.35);
      for (let k = 0; k < TRAIL; k++) {
        const tt = THREE.MathUtils.clamp(t - k * 0.035, 0, 1);
        curve.getPoint(tt, tmp.position);
        tmp.scale.setScalar((1 - k / TRAIL) * (t > 1 ? Math.max(0, 1 - (t - 1) * 3.3) : 1));
        tmp.updateMatrix();
        m.setMatrixAt(n, tmp.matrix);
        col.set(pl.fail ? "#ff4155" : "#bfefff").multiplyScalar(2.2 * (1 - k / TRAIL));
        m.setColorAt(n, col);
        n++;
        if (n >= 64 * TRAIL) break;
      }
    }
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, 64 * 6]} frustumCulled={false} raycast={() => null}>
      <sphereGeometry args={[0.028, 8, 8]} />
      <meshBasicMaterial toneMapped={false} transparent />
    </instancedMesh>
  );
}

// ───────────────────────── decision branches (Decision Explorer in 3D) ─────────────────────────

interface DecisionDTO {
  id: string;
  question: string;
  alternatives: { name: string; summary: string }[];
  selected: string;
  evidence: GraphNodeDTO[];
}

function DecisionBranches() {
  const id = useStore((s) => s.openDecisionId);
  const layout = useStore((s) => s.layout);
  const [d, setD] = useState<DecisionDTO | null>(null);
  useEffect(() => {
    if (!id) return setD(null);
    api<DecisionDTO>(`/api/decisions/${id}`).then(setD).catch(() => setD(null));
  }, [id]);
  const branches = useMemo(() => {
    if (!d) return [];
    const origin = anchorsFor(layout).decision.clone().add(new THREE.Vector3(0, 0.05, 0.1));
    const n = d.alternatives.length;
    return d.alternatives.map((a, i) => {
      const ang = n === 1 ? 0 : (i / (n - 1) - 0.5) * 1.6;
      const end = origin.clone().add(new THREE.Vector3(Math.sin(ang) * 1.0, 0.55 + Math.cos(ang) * 0.25, 0.55));
      const mid = origin.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.2, 0.15));
      const curve = new THREE.QuadraticBezierCurve3(origin, mid, end);
      return { a, curve, end, selected: a.name === d.selected };
    });
  }, [d, layout]);
  if (!d) return null;
  return (
    <group>
      {branches.map(({ a, curve, end, selected }) => (
        <group key={a.name}>
          <mesh raycast={() => null}>
            <tubeGeometry args={[curve, 32, selected ? 0.012 : 0.005, 6, false]} />
            <meshBasicMaterial color={selected ? "#ffd36b" : "#8a5060"} toneMapped={false} transparent opacity={selected ? 1 : 0.55} />
          </mesh>
          <mesh position={end}>
            <sphereGeometry args={[selected ? 0.05 : 0.03, 16, 16]} />
            <meshBasicMaterial color={selected ? "#ffe39b" : "#a06070"} toneMapped={false} />
          </mesh>
          <Html position={end} center style={{ pointerEvents: "none" }} zIndexRange={[10, 0]}>
            <div className={`branch-label ${selected ? "selected" : "rejected"}`}>
              {a.name}
              {selected ? " · selected" : " · rejected"}
            </div>
          </Html>
        </group>
      ))}
    </group>
  );
}

// ───────────────────────── camera rig ─────────────────────────

function CameraRig() {
  const ref = useRef<CameraControls>(null);
  const focus = useStore((s) => s.focusRegion);
  const layout = useStore((s) => s.layout);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    if (!focus) {
      void c.setLookAt(0.6, 1.2, 5.6, 0, 0, 0, true);
      return;
    }
    const a = anchorsFor(layout)[focus];
    const eye = a.clone().add(new THREE.Vector3(0.3, 0.5, 4.2));
    void c.setLookAt(eye.x, eye.y, eye.z, a.x, a.y, a.z, true);
  }, [focus, layout]);
  return <CameraControls ref={ref} makeDefault minDistance={0.6} maxDistance={14} smoothTime={0.6} />;
}

/** Slow idle rotation only when the user is not interacting — purely camera, no fake activity. */
function Bridge() {
  useEffect(() => {
    const off = onCognitiveEvent((e) => applyEvent(e, performance.now()));
    return () => void off();
  }, []);
  return null;
}


export default function Cortex() {
  const [quality, setQuality] = useState(1);
  const [dpr, setDpr] = useState(1.5);
  return (
    <Canvas
      camera={{ position: [0.6, 1.2, 5.6], fov: 42, near: 0.05, far: 100 }}
      dpr={dpr}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      onPointerMissed={() => getState().selection?.kind === "node" && setState({ selection: null })}
      data-testid="cortex-canvas"
    >
      <PerformanceMonitor onDecline={() => (setDpr(1), setQuality(0.6))} onIncline={() => setDpr(1.5)} />
      <color attach="background" args={["#07080d"]} />
      <fog attach="fog" args={["#07080d", 7, 18]} />
      {/* decorative, non-interactive background dust (not cognitive records) */}
      <Stars radius={40} depth={30} count={1500} factor={2} saturation={0} fade speed={0.3} />
      <Bridge />
      <BrainShell quality={quality} />
      <RegionAnchors />
      <RecordNodes />
      <Signals />
      <DecisionBranches />
      <CameraRig />
      <EffectComposer multisampling={0}>
        <Bloom intensity={0.75} luminanceThreshold={0.15} luminanceSmoothing={0.4} mipmapBlur />
        <Vignette eskil={false} offset={0.25} darkness={0.75} />
      </EffectComposer>
    </Canvas>
  );
}
