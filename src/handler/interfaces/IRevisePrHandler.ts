import type {
  PatchArtifactDto,
  RevisePrApplyResultDto,
  RevisePrContextDto,
  RevisePrLatestStateDto,
  RevisePrPrepareDto,
  RevisePrResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";

/** apply が書き込み直前に PR / 紐付き Issue の最新状態を再読込するための関数を保持する実行時コンテキスト。 */
export type RevisePrReloadableContext = {
  readonly reloadLatestState?: () => Promise<RevisePrLatestStateDto>;
};

export interface IRevisePrHandler {
  /** 判定・PR ブランチ checkout・ヘッド SHA 記録（外部書き込みは一切しない）。上限超過は escalated_wait を返し apply が Wait 退避する。 */
  prepare(
    context: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrPrepareDto>>;
  /** Claude による修正とパッチ生成のみ。commit / push / 外部書き込みは行わない。 */
  think(
    context: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>>;
  /** 最新状態の再読込・検証（前提崩れは skipped_stale_state）・パッチ検証・commit・lease 付き push・要約投稿。 */
  apply(
    context: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
    patch: PatchArtifactDto,
  ): Promise<LogicResult<RevisePrApplyResultDto>>;
  failThink?(
    context: RevisePrContextDto,
    reason: TextVo | string,
  ): Promise<LogicResult<RevisePrResultDto>>;
  handle(context: RevisePrContextDto): Promise<LogicResult<RevisePrResultDto>>;
}
