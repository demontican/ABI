# CLAUDE.md — working on ABI

Read PROGRESS.md first (current state, gaps, next steps), then ARCHITECTURE.md.

- Stack: TypeScript (ESM), Node ≥ 20.11, Fastify 5, better-sqlite3 (WAL, FTS5), zod 4, @anthropic-ai/sdk, React 19, Vite, three / @react-three/fiber / drei / postprocessing, vitest, Playwright.
- Commands: `npm test` · `npm run test:e2e` · `npm run typecheck` · `npm run dev` · `npm start` · `npm run cli` · `npm run bench:cortex`.
- Invariants (do not break):
  1. Permission decisions are deterministic code in `server/permissions/policy.ts`; never let model output bypass them.
  2. Every event is validated and persisted before broadcast; every node id in an event must exist in `nodes`.
  3. No simulated cognition in the live app. `ScriptedAdapter` is for tests and `e2e/test-server.ts` only.
  4. Tool calls are recorded as `started` before side effects; never auto re-run `unknown_outcome` calls.
  5. Credentials stay server-side; child processes get a minimal env.
  6. Model ids come from config (`ABI_MODEL_DEEP`, `ABI_MODEL_FAST`); verify current Anthropic docs before changing SDK usage.
- The user writes in Korean; user-facing runtime replies are Korean by default.
