import type {
  PatchArtifactDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
  RevisionSummaryDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { QualityGateFailureDetail } from "../../../core/entities/utility/index.ts";

/** artifactDir なしで think が失敗したとき、Wait 退避を行うための委譲先（RevisePrHandler が提供）。 */
export type RevisePrThinkFailHandler = (
  ctx: RevisePrContextDto,
  err: unknown,
  qualityGateDetail: QualityGateFailureDetail | null,
) => Promise<LogicResult<never>>;

export interface IRevisePrThinkHandler {
  /** Claude による修正とパッチ生成のみ。commit / push / 外部書き込みは行わない。 */
  think(
    context: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
    failWithWait: RevisePrThinkFailHandler,
  ): Promise<LogicResult<PatchArtifactDto>>;
  /** 修正内容の要約（失敗時は空の要約）。 */
  summarizeRevision(
    context: RevisePrContextDto,
    dec: { iteration: number; maxIterations: number; feedbackMarkdown: string },
    revisionDiff: string,
  ): Promise<RevisionSummaryDto>;
  /** 対象レビュー（targetReviewId または最新の人間による Changes requested）を解決する。 */
  resolveTargetReview(
    context: RevisePrContextDto,
  ): RevisePrContextDto["reviews"][number] | undefined;
}
