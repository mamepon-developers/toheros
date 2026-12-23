import type {
  ChildDiscoveryRejectionVo,
  CountVo,
  DiscoveryLimitKeyVo,
  FlagVo,
  Gate3ReasonCodeVo,
  MergeConflictActionVo,
  TextVo,
} from "../vo/index.ts";

/** AI がインラインレビューコメントへ返信する内容（コメント ID と返信本文）。 */
export interface RevisionReplyDto {
  readonly commentId: CountVo;
  readonly reply: TextVo;
}

/** PR マージ時のコンフリクト対応判定結果。 */
export interface MergeConflictActionDto {
  readonly action: MergeConflictActionVo;
  readonly reason: TextVo;
}

/** Gate 3（自動マージ）の判定結果。 */
export interface Gate3AutoMergeDecisionDto {
  readonly shouldMerge: FlagVo;
  readonly reasonCode: Gate3ReasonCodeVo;
}

/** 子リポジトリからの起票の受け入れ判定結果。 */
export interface ChildDiscoveryAcceptanceDto {
  /** 拒否理由。許可する場合は `null`。 */
  readonly rejection: ChildDiscoveryRejectionVo | null;
  /** `AI` ラベルを付けるか。拒否する場合は常に `false`。 */
  readonly applyAiLabel: FlagVo;
}

/** 到達した起票上限 1 件（設定キー名・上限値・現在の件数）。 */
export interface ReachedDiscoveryLimitDto {
  readonly name: DiscoveryLimitKeyVo;
  readonly limit: CountVo;
  readonly currentCount: CountVo;
}

/** 子から親への起票上限の判定結果（残り件数と到達した上限の一覧）。 */
export interface ParentDiscoveryQuotaDecisionDto {
  readonly canCreate: FlagVo;
  readonly remainingCount: CountVo;
  readonly reachedLimits: readonly ReachedDiscoveryLimitDto[];
}
