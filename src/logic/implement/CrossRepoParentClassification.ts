import { PROJECT_SYNCED_MARKER } from "../../../core/entities/constants/index.ts";
import { type BodyVo, KanbanStatus } from "../../../core/entities/vo/index.ts";

/**
 * 子 Issue が別リポジトリにしか無い親（親 Repo の `status:sync` 由来など）かを判定する純粋関数。
 * 該当する親の完了ステータスは `Done` ではなく `Release`。すでに `Done` のものは書き換えない。
 * 子の所属リポジトリが分かる場合はそれを優先し、不明な場合のみ `Sync` ステータスと同期マーカーで推定する。
 */
export function isCrossRepoOnlyParent({
  currentStatus,
  body,
  childrenOnlyInOtherRepositories,
}: {
  readonly currentStatus: KanbanStatus | null;
  readonly body?: BodyVo | null;
  readonly childrenOnlyInOtherRepositories?: boolean;
}): boolean {
  if (currentStatus?.equals(KanbanStatus.Done)) return false;
  if (childrenOnlyInOtherRepositories !== undefined)
    return childrenOnlyInOtherRepositories;
  if (currentStatus?.isSync()) return true;
  if (currentStatus?.isGroup()) return false;
  const s = body?.getValue() ?? "";
  return (
    s.includes(PROJECT_SYNCED_MARKER) ||
    /<!--\s*ai-sync-child:\s*[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+\s*-->/i.test(
      s,
    )
  );
}
