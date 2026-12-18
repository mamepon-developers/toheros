import type {
  RevisePrApplyResultDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { QualityGateFailureDetail } from "../../../core/entities/utility/index.ts";
import type {
  CommitSha,
  CountVo,
  KanbanStatus,
  LabelName,
} from "../../../core/entities/vo/index.ts";

export interface RevisePostPushFailure {
  readonly error: Error;
  readonly qualityGateDetail: QualityGateFailureDetail | null;
  readonly extraNotice: string | null;
}

export interface IRevisePrApplySupport {
  /** 紐付き Issue のステータスが revise-pr の許可遷移元を満たすか判定する。 */
  isAllowedIssueStatus(
    ctx: RevisePrContextDto,
    issue: {
      readonly status?: KanbanStatus | null;
      readonly labels: readonly LabelName[];
    },
    isReloadCheck: boolean,
  ): boolean;
  /** 書き込み直前に PR / 紐付き Issue を再読込し、前提が崩れていれば stale を返す。 */
  inspectLatestState(
    ctx: RevisePrContextDto,
    expectedRemote: CommitSha | null,
  ): Promise<{
    readonly stale: boolean;
    readonly latestIssueLabels: readonly LabelName[] | null;
  }>;
  /** stale 状態でスキップした結果を返す。 */
  staleResult(iteration: CountVo): LogicResult<RevisePrApplyResultDto>;
  /** escalate_wait 時に最新状態を再確認したうえで Wait 退避する。 */
  escalateWait(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<RevisePrApplyResultDto>>;
  /** push 直後の Issue 本文チェックリスト更新および Think 失敗・受け入れ条件未達の検査を行う。 */
  syncChecklistAndEvaluatePostPush(
    ctx: RevisePrContextDto,
  ): Promise<RevisePostPushFailure | null>;
  /** push 後のコメント・レビュアー依頼・ラベル更新を行う。 */
  publishAfterPush(
    ctx: RevisePrContextDto,
    iteration: number,
    maxIterations: number,
    feedbackMarkdown: string,
    prepared?: RevisePrPrepareDto,
    latestIssueLabels?: readonly LabelName[] | null,
  ): Promise<void>;
}
