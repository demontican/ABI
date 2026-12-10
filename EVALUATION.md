# Evaluation

All numbers below were measured in the build environment on 2026-12-10 (Linux, 4 vCPU, no GPU). Re-run on your machine.

## Automated tests
| Suite | Result | Command |
|---|---|---|
| Unit/integration (vitest) | **26/26 pass** | `npm test` |
| Browser E2E (Playwright + Chrome, SwiftShader WebGL) | **2/2 pass** | `npm run test:e2e` |

The E2E server (`e2e/test-server.ts`) runs the real runtime, DB, tools, permissions, events, API and UI, with a **deterministic scripted model** in place of Claude (no credentials in CI). It is never used by `npm start`.

## Acceptance tests status (spec §15)
| # | Test | Status | Evidence |
|---|---|---|---|
| 1 | Prompt independence | ❌ not yet | needs a live-model eval harness (Phase 3) |
| 2 | Autonomous execution | ◐ mechanism verified with scripted model; live Claude run not performed here (no credentials in build env) | `executive.test.ts` "runs a task end-to-end" |
| 3 | Persistent memory across restart | ✅ (storage + preference applied after restart) | `memory.test.ts`, `executive.test.ts` |
| 4 | Visualization integrity | ✅ events ↔ persisted nodes; UI reacts to real events | unit traceability test + `e2e/cortex.spec.ts` |
| 5 | Decision traceability | ✅ alternatives, evidence, selection, rationale, actions, verification, outcome | unit + E2E |
| 6 | Failure recovery | ✅ failure detected, recorded, revised, verified | `executive.test.ts` |
| 7 | Cognitive development | ◐ lessons extracted; measured improvement not yet | Phase 3 |
| 8 | Historical replay | ◐ ordered persisted events per objective; graph-state replay not yet | Phase 3 |
| 9 | Permission integrity | ✅ path escape, symlink, credential files, destructive commands, escalation, injection | `permissions.test.ts`, `executive.test.ts` |
| 10 | Interruption recovery | ✅ interrupted + unknown_outcome, resume without re-execution | `executive.test.ts` |
| 11 | Visualization scalability | ◐ backend measured to 100k nodes; renderer measured on software GL only | below |
| 12 | Self-development integrity | ❌ not yet | Phase 4 |

## Test 11 measurements
Backend (`npm run bench:cortex`), after fixes driven by the first measurement:

| nodes | slice(800) before → after | summary before → after | event emit |
|---:|---:|---:|---:|
| 1,000 | 88 ms → 4 ms | 1.7 → 0.7 ms | ~55 µs |
| 100,000 | 204 ms → 2 ms | 86 → 11 ms | ~45 µs |

Fixes: covering indexes (migration 2) and index-driven edge lookup instead of a temp-table join.

Renderer (`E2E_SEED_NODES=N npx playwright test e2e/perf.spec.ts`), **software rendering (SwiftShader), not representative of a GPU**: ~8–9 FPS at 100, 800 and 3,000 seeded nodes — flat, i.e. dominated by fixed costs (bloom, shell), not graph size, because the client renders at most 800 records. JS heap 11–23 MB → 13 MB after reusing edge buffers. Real-GPU FPS still has to be measured on the user's machine.
