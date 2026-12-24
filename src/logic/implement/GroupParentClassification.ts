import {
  PROJECT_DECOMPOSED_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
} from "../../../core/entities/constants/index.ts";
import type { ClientIssueEventDto } from "../../../core/entities/dto/index.ts";
import {
  BodyVo,
  IssueEventTypeVo,
  KanbanStatus,
  type LabelName,
} from "../../../core/entities/vo/index.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";

/**
 * 親 Issue がグループ型 Project（`status:projectgroup` / `status:taskgroup` 由来）かを判定する純粋関数。
 * 複数の領域（集約・ブランチ名）から共有し、logic クラス間の循環依存を作らないために切り出す。
 */
export function isGroupParentIssue(
  kanbanLogic: Pick<IKanbanLogic, "resolveLatestStatus">,
  labels: readonly (LabelName | string)[],
  events: readonly ClientIssueEventDto[] = [],
  body?: BodyVo | string | null,
): boolean {
  const cur = kanbanLogic.resolveLatestStatus(labels, events);
  if (cur?.isGroup() || cur?.equals(KanbanStatus.Done)) return true;
  let kind: "group" | "task" | null = null,
    maxId = -1;
  for (const ev of events) {
    if (!ev.event.equals(IssueEventTypeVo.Labeled) || !ev.label) continue;
    const l = ev.label.getValue().trim().toLowerCase(),
      id = ev.id.getValue();
    if (id < maxId) continue;
    const isGrp = l === "status:projectgroup" || l === "status:taskgroup";
    if (isGrp || l === "status:backlog" || l === "status:ready") {
      maxId = id;
      kind = isGrp ? "group" : "task";
    }
  }
  if (kind !== null) return kind === "group";
  const s = body instanceof BodyVo ? body.getValue() : String(body ?? "");
  return [PROJECT_DECOMPOSED_MARKER, PROJECT_INTEGRATION_PR_LINE_MARKER].some(
    (m) => s.includes(m),
  );
}
