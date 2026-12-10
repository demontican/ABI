# PROGRESS — implementation state & continuation instructions

_Last updated: 2026-12-10 (Phase 1 build session)_

## Done (verified)
- Backend cognitive runtime (Fastify + SQLite) with event bus, cognitive graph, memory cortex, permission policy, 12 tools, executive objective loop, approvals, cancel/emergency stop, restart recovery, verification, initial learning. **38/38 vitest pass.**
- Web UI with 3D Cortex (R3F, bloom, instanced rendering), panels, 10 views, decision branches, NL Cortex navigation, 2D fallback. **2/2 Playwright E2E pass** (Chrome + SwiftShader). Screenshots in `docs/screenshots/`.
- Terminal interface sharing the same brain (verified manually against a running server).
- Scalability benchmark + two measured optimizations (see EVALUATION.md).
- Reply rendering: Markdown + KaTeX math; the model may add one figure per reply as a ```svg or ```mermaid block (sanitized, shown via `<img>`, click to enlarge). Prompt guidance in `REPLY_FORMAT` (`server/cognition/executive.ts`).
- Skill library (`server/skills/library.ts`, `skills/`): SKILL.md folders imported at startup with source, license and sha256; Intent Intelligence picks a skill from the catalog and it stays active for the conversation; toggle in the Skills view. Bundled: Jane Street `socratic-tutor` (MIT, unchanged).
- Chat attachments (`server/attachments/store.ts`): images (vision), PDFs (document input) and text/code files; type checked by bytes, size-limited, stored under `workspace/uploads/` with sha256; drag and drop, paste or the paperclip button.
- `.env` loader handles inline comments, quotes, BOM, CRLF and `export`.

## Not verified / known gaps
1. **No live Claude run yet.** The build environment had no Anthropic credentials. All cognition paths were exercised with a deterministic scripted model. First thing to do on a machine with credentials: `ant auth login && npm start`, then try "간단한 웹사이트 만들어줘" and "어떻게 결정했는지 보여줘". Watch for: structured-output compatibility of `claude-haiku-5-5` with `messages.parse` (falls back to deterministic intent if it fails — visible as `interpretedBy: deterministic-fallback` in the `intention.interpreted` event), and the beta `fallbacks` parameter (`ABI_SERVER_FALLBACKS=false` if the API rejects it).
2. Time Machine is an event log only (no graph-state replay/scrubbing). Development dashboard shows raw counts only. Imported skills are trusted as written (no evaluation harness yet); learned procedures are still unvalidated lessons. Attachments are sent to the model only on the turn they are attached (later turns see the file name and workspace path).
3. Decision records are created when the model chooses to call `record_decision` (prompted to); there is no mandatory alternatives pass yet (Phase 2).
4. Renderer FPS on a real GPU not measured.
5. Shell guard is pattern-based, not an OS sandbox (SECURITY.md).

## How to continue
```bash
npm install
npm test && npm run test:e2e     # baseline must be green
npm run dev                      # UI :5173, API :4317
```
Next steps in order:
1. Live-model smoke test (gap 1) and fix any API-shape issues in `server/models/anthropic.ts`.
2. Phase 2: add an explicit alternatives/evaluation step in `server/cognition/executive.ts` for `complex` objectives; independent verifier call; targeted replanning (`PlanningCortex`).
3. Phase 3: graph snapshots table + replay endpoint (`/api/replay?objectiveId=&untilSeq=`) reconstructing node/edge state from events; UI scrubber in `TimelineView`.

## Conventions
- New event types → `shared/cognition.ts` (bump `EVENT_SCHEMA_VERSION` if payload contract changes).
- New tables/indexes → append a migration in `server/db.ts` (never edit applied ones).
- New tools → `server/tools/registry.ts` with zod schema, `risk`, `capabilities`, `sideEffects`, and `classify` when input-dependent; add a permission test.
- Never emit events or graph nodes that don't correspond to real operations/records.
