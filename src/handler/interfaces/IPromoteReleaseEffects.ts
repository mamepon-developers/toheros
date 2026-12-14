import type { PromoteReleaseResultDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { AnyPromoteContext } from "./IPromoteReleaseSupport.ts";

/** PromoteReleaseHandler の Presenter 呼び出しを伴う補助処理（RC PR 更新・Wait 退避・マージ完了処理）。 */
export interface IPromoteReleaseEffects {
  /** feature/tag-<x.y.z> → デフォルトブランチのリリース候補 PR を作成／更新する（best-effort）。 */
  upsertReleaseCandidatePr(
    ctx: AnyPromoteContext,
    options?: { readonly closesLinkedIssue?: boolean },
  ): Promise<void>;
  /** 自動リリースゲートラベル解除・カンバン同期・Wait コメント投稿を行い escalated_wait 結果を返す。 */
  escalateWait(
    ctx: AnyPromoteContext,
    reason: string,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  /** マージ後の RC PR 更新・カンバン同期・Issue クローズを行い merged 結果を返す。 */
  finalizeMerged(
    ctx: AnyPromoteContext,
    rebased: boolean,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
}
