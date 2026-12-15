import { inject, injectable } from "inversify";
import {
  getMessages,
  LABEL_STATUS_WAIT,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  emptyRevisionSummary,
  type RevisePrApplyResultDto,
  type RevisePrContextDto,
  type RevisePrPrepareDto,
  type RevisionSummaryDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type CommitSha,
  type CountVo,
  ItemStateVo,
  type KanbanStatus,
  type LabelName,
  RevisePrOutcomeVo,
  TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IRevisePrApplySupport } from "../interfaces/IRevisePrApplySupport.ts";
import type { RevisePrReloadableContext } from "../interfaces/IRevisePrHandler.ts";
import type { IRevisePrThinkHandler } from "../interfaces/IRevisePrThinkHandler.ts";
import {
  configuredBoardOption,
  resolveUpwardRiskUpdate,
} from "./configuredBoardOption.ts";

/** RevisePrHandler.apply() の補助処理（最新状態の再確認・Wait 退避・push 後の公開処理）。 */
@injectable()
export class RevisePrApplySupport implements IRevisePrApplySupport {
  constructor(
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.RevisePrThinkHandler)
    private readonly thinkHandler: IRevisePrThinkHandler,
  ) {}

  private targetStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveTargetStatus("revise-pr");
  }

  private failureStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveFailureStatus("revise-pr");
  }

  isAllowedIssueStatus(
    ctx: RevisePrContextDto,
    issue: {
      readonly status?: KanbanStatus | null;
      readonly labels: readonly LabelName[];
    },
    isReloadCheck: boolean,
  ): boolean {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    if (!issue.status) return true;
    const event = new TransitionEventVo(
      ctx.isCiFailureTrigger?.getValue()
        ? "workflow_run.completed"
        : "pull_request_review.submitted",
    );
    if (
      !this.stateTransition.isAllowedFromStatus("revise-pr", issue.status, {
        allowInProgress: true,
        event,
      })
    ) {
      return false;
    }
    if (issue.status.equals(this.failureStatus())) {
      if (this.riskLogic.hasHumanDecisionRequiredLabel(issue.labels)) {
        return false;
      }
      if (isReloadCheck) {
        const startedInWait =
          ctx.linkedIssue?.status?.equals(this.failureStatus()) === true ||
          Boolean(
            ctx.linkedIssue &&
              this.riskLogic.hasLabel(
                ctx.linkedIssue.labels,
                LABEL_STATUS_WAIT,
              ),
          );
        if (!startedInWait) return false;
      }
    }
    return true;
  }

  /**
   * 書き込み直前に PR / 紐付き Issue を再読込し、前提（PR Open・head SHA 不変・
   * Issue が許可遷移元ステータス）が崩れていれば true（stale）。再読込手段が無い場合は検証しない。
   */
  async inspectLatestState(
    ctx: RevisePrContextDto,
    expectedRemote: CommitSha | null,
  ): Promise<{
    readonly stale: boolean;
    readonly latestIssueLabels: readonly LabelName[] | null;
  }> {
    const reload = (ctx as RevisePrContextDto & RevisePrReloadableContext)
      .reloadLatestState;
    if (!reload) {
      return {
        stale: false,
        latestIssueLabels: ctx.linkedIssue?.labels ?? null,
      };
    }
    const latest = await reload(),
      latestIssueLabels =
        latest.linkedIssue?.labels ?? ctx.linkedIssue?.labels ?? null;
    if (!latest.prState.equals(ItemStateVo.Open)) {
      return { stale: true, latestIssueLabels };
    }
    if (
      expectedRemote &&
      latest.headSha &&
      !latest.headSha.equals(expectedRemote)
    ) {
      return { stale: true, latestIssueLabels };
    }
    if (latest.linkedIssue) {
      if (!latest.linkedIssue.state.equals(ItemStateVo.Open)) {
        return { stale: true, latestIssueLabels };
      }
      if (!this.isAllowedIssueStatus(ctx, latest.linkedIssue, true)) {
        return { stale: true, latestIssueLabels };
      }
    }
    return { stale: false, latestIssueLabels };
  }

  staleResult(iteration: CountVo): LogicResult<RevisePrApplyResultDto> {
    return ok(ErrorCode.Success, {
      outcome: RevisePrOutcomeVo.SkippedStaleState,
      iteration,
      commitSha: null,
    });
  }

  /** prepare または decide が escalate_wait を返した場合に、最新状態を再確認したうえで Wait 退避する。 */
  async escalateWait(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<RevisePrApplyResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      waitReasonVal = prepared.escalationWaitReason?.getValue(),
      waitReason =
        waitReasonVal &&
        (Object.values(WaitReasonCategory) as readonly string[]).includes(
          waitReasonVal,
        )
          ? (waitReasonVal as WaitReasonCategory)
          : WaitReasonCategory.ReviewLimitExceeded;
    if ((await this.inspectLatestState(ctx, null)).stale)
      return this.staleResult(prepared.iteration);
    await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(config.board),
        status: this.failureStatus(),
      });
      await this.issuePresenter.postWaitComment(
        repo,
        linkedIssue.issueNumber,
        prepared.escalationReason?.getValue() ?? "",
        config.locale.getValue(),
        waitReason,
        config.aiLabel,
      );
    }
    return ok(ErrorCode.Success, {
      outcome: RevisePrOutcomeVo.EscalatedWait,
      iteration: prepared.iteration,
      commitSha: null,
    });
  }

  async publishAfterPush(
    ctx: RevisePrContextDto,
    iteration: number,
    maxIterations: number,
    feedbackMarkdown: string,
    prepared?: RevisePrPrepareDto,
    latestIssueLabels?: readonly LabelName[] | null,
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      cwd = ctx.cwd?.getValue(),
      dec = { iteration, maxIterations, feedbackMarkdown },
      targetRev = this.thinkHandler.resolveTargetReview(ctx),
      headCommitSha = this.git.headSha({ cwd }),
      changedFiles = this.git.changedFilesInLastCommit({ cwd }),
      isCiOnly = Boolean(
        ctx.isCiFailureTrigger?.getValue() && !targetRev && !ctx.targetReviewId,
      ),
      replyTargets = isCiOnly
        ? []
        : this.prMergeLogic.selectRevisionReplyTargetComments(
            ctx.inlineComments,
            targetRev?.id ?? ctx.targetReviewId,
          );
    const resolvedSummary: RevisionSummaryDto =
      ctx.revisionSummary ??
      (ctx.artifactDir
        ? emptyRevisionSummary()
        : await this.thinkHandler.summarizeRevision(
            ctx,
            dec,
            this.git.diffLastCommit(35_000, { cwd }),
          ));
    await this.prPresenter
      .postComment(
        repo,
        prNum,
        this.prMergeLogic.buildRevisionSummaryComment({
          reviewerLogin: targetRev?.user?.login?.getValue(),
          reviewUrl: targetRev?.htmlUrl?.getValue(),
          iteration: dec.iteration,
          maxIterations: dec.maxIterations,
          commitSha: headCommitSha,
          summary: resolvedSummary.summary.getValue(),
          changedFiles,
          isCiFailure: isCiOnly,
          locale,
        }),
      )
      .catch(() => {});
    const checkRunReviewId = targetRev?.id ?? ctx.targetReviewId;
    if (checkRunReviewId)
      await Promise.resolve(
        this.prPresenter.recordRevisionCheckRun?.(
          repo,
          headCommitSha,
          checkRunReviewId,
        ),
      ).catch(() => {});
    for (const { commentId, reply } of resolvedSummary.replies) {
      const id = commentId.getValue();
      await this.prPresenter
        .replyToReviewComment(
          repo,
          prNum,
          replyTargets
            .find((c) => c.id.getValue() === id)
            ?.inReplyToId?.getValue() ?? id,
          reply.getValue(),
        )
        .catch(() => {});
    }
    const targetLogin = targetRev?.user?.login?.getValue();
    const reviewers = [
      ...(targetLogin ? [targetLogin] : []),
      ...config.reviewers.map((r) => r.getValue()),
    ];
    if (reviewers.length > 0)
      await this.prPresenter.requestReviewers(repo, prNum, reviewers);
    if (linkedIssue) {
      await this.issuePresenter.postComment(
        repo,
        linkedIssue.issueNumber,
        m.revisePushedComment(
          prNum.getValue(),
          dec.iteration,
          dec.maxIterations,
        ),
      );
      const elevation = resolveUpwardRiskUpdate({
        riskLogic: this.riskLogic,
        currentLabels: latestIssueLabels ?? linkedIssue.labels,
        decidedImpact: prepared?.decidedImpact,
        decidedSeverity: prepared?.decidedSeverity,
        reason: prepared?.decidedRiskReason,
        candidatePaths: prepared?.decidedCandidatePaths,
        locale,
      });
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(config.board),
        status: this.targetStatus(),
        ...(elevation.impact ? { impact: elevation.impact } : {}),
        ...(elevation.severity ? { severity: elevation.severity } : {}),
      });
      const effectiveLabels = latestIssueLabels ?? linkedIssue.labels;
      if (
        config.aiLabel &&
        !this.riskLogic.hasLabel(effectiveLabels, config.aiLabel)
      ) {
        await Promise.resolve(
          this.issuePresenter.addLabels?.(repo, linkedIssue.issueNumber, [
            config.aiLabel,
          ]),
        ).catch(() => {});
      }
      if (elevation.elevated && elevation.comment) {
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          elevation.comment,
        );
      }
    }
  }
}
