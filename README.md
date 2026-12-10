# ABI — Artificial Brain Intelligence

> The human provides the intention. ABI understands, reasons, decides, plans, executes, verifies, and learns.

ABI is a local-first, persistent cognitive runtime with a **living, interactive 3D Cortex** that visualizes its real
cognitive activity. This repository is **Phase 1: cognitive foundation + Cortex prototype** (see `ROADMAP.md`, `PROGRESS.md`).

![Cortex during execution](docs/screenshots/cortex-active.png)

## What works today (Phase 1)
- **Persistent brain** in SQLite: memories (7 kinds, FTS5 retrieval, dedup, contradiction/supersession, expiry, hard delete), semantic cognitive graph, ordered versioned event log, objectives with checkpoints, decisions, tool invocations, approvals, usage/cost.
- **Executive Cortex**: cheap deterministic triage → structured intent interpretation (fast model) → memory retrieval → either a direct answer or an **objective** run by the deep model with real tools; loop limits, per-objective budget, cancellation, emergency stop, restart recovery.
- **Real tools** (declared schema, risk, capabilities, side effects): list/read/write/delete file, run command, calculate, fetch URL, remember/recall, record_decision, create_plan/update_plan_step.
- **Deterministic permissions** outside the model: workspace confinement (symlink-safe), credential-file blocking, shell command classification, graduated autonomy L1–L4, approvals, credential-free child processes.
- **Verification**: every file write is re-read and hash-checked; commands verified by exit code; objective-level final-state checks; completion messages disclose failed checks.
- **Learning (initial)**: failure memories, episodic outcomes, procedural lessons when a failure was followed by a verified recovery.
- **3D Cortex**: procedural holographic brain (no external assets), 10 clickable functional regions, record nodes and typed edges from the persisted graph, event-driven activation/pulses/failure states, Decision Explorer branches, anatomical ↔ network views, isolate/focus/immersive, natural-language Cortex navigation, 2D fallback.
- **Interfaces**: web (React + R3F) and terminal (`npm run cli`) share the same running brain.

## Quick start
Requirements: Node.js ≥ 20.11 (22 recommended). Windows, macOS, Linux.

```bash
npm install
cp .env.example .env          # optional; defaults are sensible
ant auth login                # or set ANTHROPIC_API_KEY in .env
npm start                     # builds the UI and serves everything on http://127.0.0.1:4317
```
Development (hot reload): `npm run dev` → UI on http://127.0.0.1:5173.
Terminal interface (while the server runs): `npm run cli`.

Without credentials ABI still starts; the UI states that the model is unavailable, and record-based features
(memory explorer, Cortex navigation, decision/timeline views) keep working. Nothing is simulated.

## Tests
```bash
npm test            # 26 unit/integration tests (permissions, memory, executive flows, API security)
npm run test:e2e    # browser tests: real runtime + UI with a scripted model stand-in (see EVALUATION.md)
npm run bench:cortex
```

## Documentation
`ARCHITECTURE.md` · `CORTEX.md` · `COGNITIVE_GRAPH.md` · `NEUROPLASTICITY.md` · `SECURITY.md` · `EVALUATION.md` · `ROADMAP.md` · `PROGRESS.md` · `CLAUDE.md`

ABI makes no claims of consciousness, sentience or biological intelligence. The 3D brain is a window into recorded
computational events, not the intelligence itself.
