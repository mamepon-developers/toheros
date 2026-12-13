import type {
  CountVo,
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
