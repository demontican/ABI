# ABI Architecture (Phase 1)

```
            ┌──────────── Web UI (React, R3F) ────────────┐    ┌── Terminal (npm run cli) ──┐
            │ Cortex 3D · panels · views · chat            │    │ readline + live events     │
            └──────────────┬──────────────▲───────────────┘    └──────┬───────────▲─────────┘
                    REST /api            WS /ws (events)              REST        WS
            ┌──────────────▼──────────────┴──────────────────────────────▼───────────┴─────────┐
            │ API (Fastify, 127.0.0.1, Host/Origin guard)                                         │
            ├────────────────────────────────────────────────────────────────────────────────────┤
            │ Executive Cortex  ── triage · routing · objective loop · approvals · stop/recover   │
            │   ├ Intent Intelligence (structured output, deterministic fallback)                 │
            │   ├ Memory Cortex (SQLite + FTS5)        ├ Decision Cortex (records + branches)     │
            │   ├ Planning Cortex (plan/task nodes)    ├ Verification (tool + objective checks)   │
            │   ├ Learning hooks (failure/episodic/lessons)                                       │
            │   └ Cortex navigation (NL → directives from persisted records)                      │
            │ Permission Policy (deterministic) ── Tool Registry (zod schemas, risk, side effects)│
            │ Model abstraction ── AnthropicAdapter (Messages API) · ScriptedAdapter (tests only) │
            │ Event Bus (validate → persist → broadcast) ── Cognitive Graph ── SQLite (WAL)       │
            └────────────────────────────────────────────────────────────────────────────────────┘
```

## Modules
| Concern | Path |
|---|---|
| Shared vocabulary (regions, node/edge/event types, schema v1) | `shared/cognition.ts` |
| Persistence & migrations | `server/db.ts` |
| Event bus | `server/events/bus.ts` |
| Cognitive graph | `server/graph/graph.ts` |
| Memory | `server/memory/memory.ts` |
| Permissions | `server/permissions/policy.ts` |
| Tools | `server/tools/registry.ts`, `server/tools/calc.ts` |
| Models | `server/models/{types,anthropic,scripted}.ts` |
| Executive / intent / records / navigation | `server/cognition/*.ts` |
| API | `server/api/server.ts` |
| Terminal | `server/cli/terminal.ts` |
| Cortex renderer | `web/src/cortex/*` |
| Web UI | `web/src/{App.tsx,components,state}` |

## Key decisions (with rationale)
1. **Messages API manual tool loop instead of the Claude Agent SDK for execution.** The spec requires deterministic
   permission enforcement outside the model, a structured event for every tool call, checkpoints after each step,
   approval pauses that survive restarts, and replay that never re-executes. A manual loop over
   `@anthropic-ai/sdk` gives that control with only ABI-declared tools. The Agent SDK ships its own built-in tools
   and loop; adding it as an alternative `ModelAdapter`/executor is listed in the roadmap (Phase 4) and must route
   every tool through `PermissionPolicy`.
2. **Model routing.** Fast model (`claude-haiku-5-5`) for intent interpretation and simple conversation; deep
   model (`claude-opus-5-5`) for objectives and complex questions; effort set by complexity. Configurable via env.
   Server-side refusal fallbacks are enabled by default (`ABI_SERVER_FALLBACKS=false` to disable).
3. **SQLite (better-sqlite3, WAL)** for every persistent concern, FTS5 for retrieval; vector retrieval is optional/future.
4. **Event-first visualization.** Events are validated (zod), persisted with a monotonic `seq`, then broadcast.
   The UI catches up by `seq` after reconnects. Visualization state is never authoritative.
5. **Serialized cognition.** One message/objective step runs at a time (prevents interleaved writes and runaway
   spend); cancel and emergency stop bypass the queue.
6. **Idempotency on restart.** Tool calls are recorded as `started` before side effects. On startup, in-flight
   objectives become `interrupted` and in-flight tools `unknown_outcome`; resume tells the model the outcome is unknown and never re-runs automatically.

## Objective lifecycle
`intention.received → intention.interpreted → memory.retrieved → objective.created → [reasoning.started → tool.invoked →
(permission.requested?) → tool.completed/failed → verification.*]* → verification (objective) → lesson.learned? → objective.completed`
Stops: iteration limit, budget limit, cancel, emergency stop, refusal, model unavailable.
