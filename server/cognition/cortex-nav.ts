import type { DB } from "../db.js";
import type { CortexDirective, RegionId } from "../../shared/cognition.js";
import { REGION_INFO, REGIONS } from "../../shared/cognition.js";
import type { CognitiveGraph } from "../graph/graph.js";

/**
 * Natural-language Cortex navigation. Maps requests like "show me how you decided that"
 * to directives computed from actual persisted records (never invented).
 * Returns null if the message is not a Cortex navigation request.
 */
export function cortexNavigation(text: string, db: DB, graph: CognitiveGraph): { directive: CortexDirective; reply: string; nodeIds: string[] } | null {
  const t = text.toLowerCase();
  const lastDecision = () => db.prepare("SELECT id, question, selected, rationale FROM decisions ORDER BY created_at DESC LIMIT 1").get() as
    | { id: string; question: string; selected: string; rationale: string }
    | undefined;
  const lastObjective = () => db.prepare("SELECT id, title FROM objectives ORDER BY created_at DESC LIMIT 1").get() as { id: string; title: string } | undefined;

  if (/(how (did )?you decide|why did you (choose|pick|decide)|어떻게 결정|왜 (그걸|그렇게) (선택|결정)|결정 과정)/.test(t) || /(reject|거절|기각|버린).*(alternative|strateg|대안|전략)|(alternative|대안).*(reject|거절|기각)/.test(t)) {
    const d = lastDecision();
    if (!d) return { directive: { action: "focus_region", region: "decision" }, reply: "아직 기록된 결정이 없습니다. (No decision records yet.)", nodeIds: [] };
    const nodeId = graph.findByRef("decisions", d.id);
    return {
      directive: { action: "open_decision", decisionId: d.id },
      reply: `가장 최근 결정 기록을 Decision Explorer에서 열었습니다: “${d.question}” → 선택: ${d.selected}. 근거: ${d.rationale}`,
      nodeIds: nodeId ? [nodeId] : [],
    };
  }
  if (/(memor(y|ies) you used|highlight .*memor|사용한 기억|쓴 기억|기억.*(보여|강조|하이라이트))/.test(t)) {
    const o = lastObjective();
    const rows = (o
      ? db.prepare("SELECT node_ids FROM events WHERE type = 'memory.retrieved' AND objective_id = ? ORDER BY seq DESC LIMIT 5").all(o.id)
      : db.prepare("SELECT node_ids FROM events WHERE type = 'memory.retrieved' ORDER BY seq DESC LIMIT 1").all()) as { node_ids: string }[];
    const ids = [...new Set(rows.flatMap((r) => JSON.parse(r.node_ids) as string[]))];
    return {
      directive: { action: "highlight_nodes", nodeIds: ids, reason: "memories retrieved for the most recent objective" },
      reply: ids.length ? `최근 작업에서 실제로 검색된 기억 ${ids.length}개를 강조했습니다.` : "최근 작업에서 검색된 기억이 없습니다.",
      nodeIds: ids,
    };
  }
  if (/(what you learned|learn(ed)? from (that|the) mistake|배운 (것|점)|실수.*(배운|교훈)|교훈)/.test(t)) {
    const ids = (db.prepare("SELECT id FROM nodes WHERE type IN ('lesson','failure') AND archived = 0 ORDER BY created_at DESC LIMIT 20").all() as { id: string }[]).map((r) => r.id);
    return {
      directive: { action: "highlight_nodes", nodeIds: ids, reason: "lessons and failures" },
      reply: ids.length ? `Learning Cortex의 실패/교훈 기록 ${ids.length}개를 강조했습니다.` : "아직 기록된 실패나 교훈이 없습니다.",
      nodeIds: ids,
    };
  }
  if (/(replay|time machine|리플레이|재생|되감|타임머신)/.test(t)) {
    return { directive: { action: "open_view", view: "timeline" }, reply: "이벤트 타임라인을 열었습니다. (전체 Cognitive Time Machine 재생은 3단계 범위입니다.)", nodeIds: [] };
  }
  if (/(weakest|가장 약한)/.test(t)) {
    return { directive: { action: "open_view", view: "control" }, reply: "약점 판단에는 측정된 지표가 필요합니다. 개발 지표 대시보드는 3단계에서 구현 예정이라, 지금은 근거 없이 단정하지 않겠습니다. Control Center에서 현재 실패/거부 통계를 확인할 수 있습니다.", nodeIds: [] };
  }
  for (const r of REGIONS) {
    const info = REGION_INFO[r as RegionId];
    const short = info.name.split(" ")[0].toLowerCase();
    if (new RegExp(`(show|focus|zoom|보여|포커스|확대).*(${short})|(${short}).*(보여|포커스|확대)`).test(t)) {
      return { directive: { action: "focus_region", region: r }, reply: `${info.name}로 카메라를 이동했습니다.`, nodeIds: [] };
    }
  }
  if (/^(reset view|뷰 초기화|처음 화면)/.test(t)) return { directive: { action: "reset_view" }, reply: "Cortex 뷰를 초기화했습니다.", nodeIds: [] };
  return null;
}
