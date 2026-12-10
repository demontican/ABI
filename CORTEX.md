# ABI Cortex — the 3D cognitive environment

## What is rendered (and what each thing means)
| Visual | Source of truth |
|---|---|
| Brain shell (points + filaments) | Procedural geometry generated at load (`web/src/cortex/geometry.ts`): unions of displaced ellipsoids (hemispheres, temporal lobes, cerebellum, brainstem) with sinusoidal "gyri", ~6k points, k-nearest filaments via spatial hash. Original; no assets copied. Each point belongs to its nearest region. |
| Region anchors + labels (10) | Software subsystems from `shared/cognition.ts`. Count = persisted, non-archived graph nodes in that region. |
| Record nodes (small spheres) | Persisted graph nodes (`/api/graph`, most recent 800). Colour = node type; size grows with weight. Click → node record, edges, events. |
| Record edges | Persisted typed edges among visible nodes; brightness = edge weight. Gold = selects, dim red = rejects, red = contradicts, violet = supersedes. |
| Region glow | Decays from real events in that region only. Red tint = failure/denial events. |
| Travelling pulses | One per event with a `from` region (e.g. executive → execution on `tool.invoked`). |
| Decision branches | Opened decision (`/api/decisions/:id`): one branch per recorded alternative; selected is gold, rejected are dim. |
| Stars | Decorative background, non-interactive, not cognitive records. |

When nothing is happening, regions decay to their resting state and the header shows **IDLE — no process running**.

## Interaction
Rotate/zoom/pan (mouse/touch) · click region → details, isolate, focus · click record → inspect · Anatomical ↔ Network layout ·
Full screen (sidebars hidden) · Decision Explorer branches · natural language: "어떻게 결정했는지 보여줘", "사용한 기억 보여줘",
"show me what you learned from that mistake", "show the memory cortex", "reset view".

## Performance (measured, see EVALUATION.md)
- Only cluster summaries + the newest 800 records are loaded; graph refresh is batched (≤ 1 per 400 ms).
- Instanced meshes for records and pulses; one draw call each for shell points and filaments; edge buffers reallocated only when the visible edge set changes.
- `PerformanceMonitor` lowers DPR and shell density on sustained low FPS. 2D SVG fallback when WebGL is unavailable (`?fallback2d` forces it).

## Interface design
The surrounding interface stays quiet so the Cortex carries the visual weight: an ink neutral ramp (`#07080d` → `#1a1e28`),
hairline borders instead of glows, one sky accent used sparingly, sentence-case labels, tabular monospace figures,
a 4px spacing scale, and motion under 250 ms with `prefers-reduced-motion` respected. Region labels are neutral chips
with a small colour dot and keep a fixed on-screen size at any zoom. Design references reviewed: unslop (signs of slop,
token ramps), Apple HIG skill (layout, typography, colour), ui-animation (timing and easing), hallmark, hairline.
