import type {
  ImplementPrepareDto,
  ImplementReviewResumeDto,
  ImplementStageContextDto,
  ImplementThinkOutputDto,
} from "../../../core/entities/dto/index.ts";
import type {
  CommitSha,
  DisplayLocale,
} from "../../../core/entities/vo/index.ts";
import type { ImplementContextDto } from "./IImplementHandler.ts";

type ApplyContext = ImplementContextDto | ImplementStageContextDto;

export interface ApplyLatestStateInspection {
  readonly stale: boolean;
  readonly latestLabels: readonly ApplyContext["issue"]["labels"][number][];
}

export interface ApplyFailureNoticeInput {
  readonly agentFailedMsg: string | null;
  readonly gateFailedMsg: string | null;
  readonly agentFailed: boolean;
  readonly gateFailed: boolean;
  readonly acceptanceUnmet: boolean;
  readonly unmet: readonly number[];
  readonly currentIssueBody: string;
  readonly thinkResult: ImplementThinkOutputDto["thinkResult"];
  readonly locale: DisplayLocale;
}

export interface ApplyFailureNotice {
  readonly notice: string;
  readonly thrownMessage: string;
}

export interface ApplyRevisionFeedbackInput {
  readonly ctx: ApplyContext;
  readonly resume: ImplementReviewResumeDto;
  readonly thought: ImplementThinkOutputDto;
  readonly commitSha: CommitSha;
  readonly changedFiles: readonly string[];
}

/** ImplementApplyHandler の補助処理（最新状態検査・失敗通知組み立て・レビュー再開時の返信投稿）。 */
export interface IImplementApplySupport {
  inspectLatestState(
    ctx: ApplyContext,
    guardSatisfied: boolean,
  ): Promise<ApplyLatestStateInspection>;
  /** InProgress -> InReview 遷移の受け入れ条件ガードを評価し、未達退避が必要かを返す。 */
  isAcceptanceUnmet(rawAcceptanceUnmet: boolean): boolean;
  buildFailureNotice(input: ApplyFailureNoticeInput): ApplyFailureNotice;
  /** 対象 PR（新規 / 再開）の自動リリースゲートを外し、任意でコメントを投稿する（失敗は握りつぶす）。 */
  releaseAutoGate(
    ctx: ApplyContext,
    prepared: ImplementPrepareDto,
    comment?: string,
  ): Promise<void>;
  postRevisionFeedback(input: ApplyRevisionFeedbackInput): Promise<void>;
}
