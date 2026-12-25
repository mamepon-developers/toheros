import { inject, injectable } from "inversify";
import {
  formatAgentExecutionFailureComment,
  formatUnmetAcceptanceComment,
  getMessages,
  LABEL_STATUS_WAIT,
  MAX_COMMIT_DIFF_CHARS,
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
import { isAgentConfigToolGuardReason } from "../../../core/entities/i18n/index.ts";
import {
  applyVerifiedChecklistItems,
  extractUncheckedChecklistItems,
  formatPromptDiff,
  formatQualityGateFailure,
} from "../../../core/entities/utility/index.ts";
import {
  type CommitSha,
  type CountVo,
  ItemStateVo,
  type KanbanStatus,
  LabelName,
  RevisePrOutcomeVo,
  ThinkResultStatusVo,
  TransitionEventVo,
  TransitionGuardIdVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IRevisionLogic } from "../../logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IRevisePrApplySupport,
  RevisePostPushFailure,
} from "../interfaces/IRevisePrApplySupport.ts";
import type { RevisePrReloadableContext } from "../interfaces/IRevisePrHandler.ts";
import type { IRevisePrThinkHandler } from "../interfaces/IRevisePrThinkHandler.ts";
import { postPullRequestWaitComment } from "./agentConfigWorkspaceGuard.ts";
import {
  configuredBoardOption,
  resolveUpwardRiskUpdate,
} from "./configuredBoardOption.ts";

/** RevisePrHandler.apply() の補助処理（最新状態の再確認・Wait 退避・push 後の公開処理）。 */
@injectable()
export class RevisePrApplySupport implements IRevisePrApplySupport {
  constructor(
    @inject(DI_TYPES.RevisionLogic)
    private readonly revisionLogic: IRevisionLogic,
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

  private inProgressStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveInProgressStatus("revise-pr");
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
                new LabelName(LABEL_STATUS_WAIT),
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
      locale = config.locale.getValue(),
      reasonText = prepared.escalationReason?.getValue() ?? "",
      isAgentGuard = isAgentConfigToolGuardReason(reasonText),
      waitReasonVal = prepared.escalationWaitReason?.getValue(),
      waitReason =
        waitReasonVal &&
        (Object.values(WaitReasonCategory) as readonly string[]).includes(
          waitReasonVal,
        )
          ? (waitReasonVal as WaitReasonCategory)
          : isAgentGuard
            ? WaitReasonCategory.GateRejected
            : WaitReasonCategory.ReviewLimitExceeded;
    if ((await this.inspectLatestState(ctx, null)).stale)
      return this.staleResult(prepared.iteration);
    await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
    if (isAgentGuard) {
      await postPullRequestWaitComment({
        prPresenter: this.prPresenter,
        repository: repo,
        pullRequestNumber: prNum,
        reason: reasonText,
        locale,
        category: waitReason,
        aiLabel: config.aiLabel,
      });
    }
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
        reasonText,
        locale,
        waitReason,
        config.aiLabel,
        undefined,
        {
          pullRequestNumber: prNum.getValue(),
          ...(prepared.escalationDecisionItems &&
          prepared.escalationDecisionItems.length > 0
            ? { decisionItems: prepared.escalationDecisionItems }
            : {}),
        },
      );
    }
    return ok(ErrorCode.Success, {
      outcome: RevisePrOutcomeVo.EscalatedWait,
      iteration: prepared.iteration,
      commitSha: null,
    });
  }

  async syncChecklistAndEvaluatePostPush(
    ctx: RevisePrContextDto,
  ): Promise<RevisePostPushFailure | null> {
    const { pullRequest: pr, config } = ctx;
    if (ctx.linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: pr.repository,
        issueNumber: ctx.linkedIssue.issueNumber,
        status: this.inProgressStatus(),
      });
      const verifiedIdx = (ctx.verifiedChecklistIndices ?? []).map((n) =>
        n.getValue(),
      );
      if (verifiedIdx.length > 0) {
        const curBody = ctx.linkedIssue.body.getValue(),
          nextBody = this.issuePresenter.applyVerifiedChecklist
            ? this.issuePresenter.applyVerifiedChecklist(curBody, verifiedIdx)
            : applyVerifiedChecklistItems(curBody, verifiedIdx);
        if (
          nextBody !== curBody &&
          typeof this.issuePresenter.updateIssueBody === "function"
        ) {
          await this.issuePresenter
            .updateIssueBody(
              pr.repository,
              ctx.linkedIssue.issueNumber,
              nextBody,
            )
            .catch(() => {});
        }
      }
    }
    const agentFailedMsg = ctx.agentErrorMessage?.getValue() || null,
      agentFailed = Boolean(agentFailedMsg),
      gateFailedMsg = ctx.qualityGateErrorMessage?.getValue() || null,
      gateFailed =
        Boolean(gateFailedMsg) ||
        (!agentFailed &&
          Boolean(ctx.thinkResult?.status.equals(ThinkResultStatusVo.Failed))),
      unmet = (ctx.unmetRequiredIndices ?? []).map((n) => n.getValue()),
      rawAcceptanceUnmet =
        unmet.length > 0 ||
        Boolean(ctx.thinkResult?.status.equals(ThinkResultStatusVo.Wait)),
      reviseEvent = new TransitionEventVo(
        ctx.isCiFailureTrigger?.getValue()
          ? "workflow_run.completed"
          : "pull_request_review.submitted",
      ),
      completionEval = this.stateTransition.evaluateTransition({
        stage: "revise-pr",
        event: reviseEvent,
        currentStatus: this.inProgressStatus(),
        actorTrusted: true,
        satisfiedGuards: rawAcceptanceUnmet
          ? []
          : [new TransitionGuardIdVo("acceptance_criteria_satisfied")],
      }),
      acceptanceUnmet =
        rawAcceptanceUnmet ||
        completionEval.outcome.getValue() === "escalate_wait";
    if (agentFailed && agentFailedMsg) {
      const detail = formatQualityGateFailure(agentFailedMsg),
        notice = formatAgentExecutionFailureComment(
          detail.block,
          detail.truncated,
          config.locale,
        );
      return {
        error: new Error(agentFailedMsg),
        qualityGateDetail: null,
        extraNotice: notice,
      };
    }
    if (gateFailed) {
      const errText = gateFailedMsg ?? "Quality gates failed in Think stage.",
        detail = formatQualityGateFailure(errText);
      return {
        error: new Error(errText),
        qualityGateDetail: detail,
        extraNotice: null,
      };
    }
    if (acceptanceUnmet) {
      const issueBody = ctx.linkedIssue?.body.getValue() ?? "",
        unchecked = this.issuePresenter.extractUncheckedChecklist(issueBody),
        uSet = new Set(unmet),
        unmetItems =
          unchecked.length > 0 && uSet.size > 0
            ? unchecked
                .filter((i) => uSet.has(i.index.getValue()))
                .map((i) => i.text.getValue())
            : (ctx.thinkResult?.acceptanceCriteria ?? [])
                .filter((c) => !c.satisfied.getValue())
                .map((c) => c.criterion.getValue()),
        unmetNotice = formatUnmetAcceptanceComment(
          [...unmet],
          unmetItems,
          config.locale,
        );
      return {
        error: new Error(
          `Unmet required acceptance criteria indices: [${unmet.join(", ")}]`,
        ),
        qualityGateDetail: null,
        extraNotice: unmetNotice,
      };
    }
    return null;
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
        : this.revisionLogic.selectRevisionReplyTargetComments(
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
            formatPromptDiff(
              this.git.diffLastCommit(Number.POSITIVE_INFINITY, { cwd }),
              MAX_COMMIT_DIFF_CHARS,
            ),
          ));
    await this.prPresenter
      .postComment(
        repo,
        prNum,
        this.revisionLogic.buildRevisionSummaryComment({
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
      await this.prPresenter
        .recordRevisionCheckRun(repo, headCommitSha, checkRunReviewId)
        .catch(() => {});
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
        await this.issuePresenter
          .addLabels(repo, linkedIssue.issueNumber, [config.aiLabel])
          .catch(() => {});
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
