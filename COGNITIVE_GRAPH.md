# Cognitive Graph

Tables: `nodes(id, type, region, label, status, data, ref_table, ref_id, weight, archived, …)`, `edges(src, dst, type, weight, evidence, …)`.

**Rule:** every node references a persisted record (`ref_table`/`ref_id`: memories, decisions, objectives, tool_invocations, messages) or an identifiable sub-record (`<id>#plan`, `<id>#task3`, `<id>#verify`). Tests assert that every node id referenced by any event resolves to a persisted node.

Node types: objective, intention, message, fact, concept, memory, experience, hypothesis, solution, decision, plan, task, tool_invocation, execution_result, verification, failure, lesson, skill.
Edge types: supports, contradicts, depends_on, derived_from, retrieves, evaluates, selects, rejects, executes, verifies, learns_from, improves, supersedes, part_of.

Who creates what (Phase 1):
| Producer | Nodes | Edges |
|---|---|---|
| message intake | intention | intention —retrieves→ memory |
| objectives | objective | objective —derived_from→ intention; memory —supports→ objective; objective —executes→ tool_invocation |
| memory | memory/fact/failure | supersedes + contradicts (same subject), derived_from (related) |
| record_decision | decision, solution×N | evaluates, selects/rejects, evidence —supports→ decision, part_of objective |
| create_plan | plan, task×N | part_of, depends_on |
| verification | verification | verifies |
| learning | lesson (procedural memory) | learns_from failed invocations |

Weights: edges are strengthened only through explicit calls (`connect(..., {delta})`, bounded 0.1–5); node weight grows on reinforcement (deduplicated memory) — never from raw frequency of identical claims. Deletion redacts node label/data and historical event summaries.

API: `/api/graph/summary`, `/api/graph?region=&limit=`, `/api/graph/node/:id`.
