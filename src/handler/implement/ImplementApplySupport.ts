import { inject, injectable } from "inversify";
import {
  formatAgentExecutionFailureComment,
  formatUnmetAcceptanceComment,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import type { ImplementPrepareDto } from "../../../core/entities/dto/index.ts";
import { formatQualityGateFailure } from "../../../core/entities/utility/index.ts";
import {
  ItemStateVo,
  type PullRequestNumber,
  type TrackerScopeVo,
  TransitionEventVo,
  TransitionGuardIdVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type {
  ApplyFailureNotice,
  ApplyFailureNoticeInput,
  ApplyLatestStateInspection,
  ApplyRevisionFeedbackInput,
  IImplementApplySupport,
} from "../interfaces/IImplementApplySupport.ts";
import type {
  ImplementContextDto,
  ImplementReloadableContext,
} from "../interfaces/IImplementHandler.ts";

@injectable()
export class ImplementApplySupport implements IImplementApplySupport {
  constructor(
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
  ) {}

  /**
   * 書き込み直前に Issue を再読込し、想定 from(Ready)・Open・AI ラベルを検証する。
   * 前提が崩れていれば stale=true。再読込手段が無い場合は検証を行わない。
   */
  async inspectLatestState(
    ctx: ImplementContextDto,
    guardSatisfied: boolean,
  ): Promise<ApplyLatestStateInspection> {
    const reload = (ctx as ImplementReloadableContext).reloadLatestIssue;
    if (!reload || !this.stateTransition) {
      return { stale: false, latestLabels: ctx.issue.labels };
    }
    const latest = await reload();
    if (!latest.state.equals(ItemStateVo.Open)) {
      return { stale: true, latestLabels: latest.labels };
    }
    const aiLabel = ctx.config.aiLabel.getValue();
    if (!latest.labels.some((l) => l.getValue() === aiLabel)) {
      return { stale: true, latestLabels: latest.labels };
    }
    const evaluated = this.stateTransition.evaluateTransition({
      stage: "implementer",
      event: new TransitionEventVo("issues.labeled"),
      currentStatus: latest.status,
      actorTrusted: true,
      satisfiedGuards: guardSatisfied
        ? [new TransitionGuardIdVo("risk_matrix_allowed")]
        : [],
    });
    // guard 不成立の escalate_wait も from(Ready) は一致しているため、前提は有効とみなす。
    const stale = !(
      evaluated.outcome.getValue() === "accepted" ||
      evaluated.outcome.getValue() === "escalate_wait"
    );
    return { stale, latestLabels: latest.labels };
  }

  isAcceptanceUnmet(rawAcceptanceUnmet: boolean): boolean {
    if (!this.stateTransition) return rawAcceptanceUnmet;
    const completionEval = this.stateTransition.evaluateTransition({
      stage: "implementer",
      event: new TransitionEventVo("issues.labeled"),
      currentStatus:
        this.stateTransition.resolveInProgressStatus("implementer"),
      actorTrusted: true,
      satisfiedGuards: rawAcceptanceUnmet
        ? []
        : [new TransitionGuardIdVo("acceptance_criteria_satisfied")],
    });
    return (
      rawAcceptanceUnmet ||
      completionEval.outcome.getValue() === "escalate_wait"
    );
  }

  buildFailureNotice(input: ApplyFailureNoticeInput): ApplyFailureNotice {
    const { locale, unmet } = input;
    const m = getMessages(locale);
    const notices: string[] = [];
    let thrownMessage = "";
    if (input.agentFailed && input.agentFailedMsg) {
      const detail = formatQualityGateFailure(input.agentFailedMsg);
      notices.push(
        formatAgentExecutionFailureComment(
          detail.block,
          detail.truncated,
          locale,
        ),
      );
      thrownMessage = input.agentFailedMsg;
    }
    if (input.gateFailed) {
      const errText =
        input.gateFailedMsg ?? "Quality gates failed in Think stage.";
      const detail = formatQualityGateFailure(errText);
      notices.push(m.qualityGateFailureDetail(detail.block, detail.truncated));
      if (!thrownMessage) thrownMessage = errText;
    }
    if (input.acceptanceUnmet) {
      const unchecked =
        this.issuePresenter.extractUncheckedChecklist?.(
          input.currentIssueBody,
        ) ?? [];
      const uSet = new Set(unmet);
      const unmetItems =
        unchecked.length > 0 && uSet.size > 0
          ? unchecked
              .filter((i) => uSet.has(i.index.getValue()))
              .map((i) => i.text.getValue())
          : input.thinkResult.acceptanceCriteria
              .filter((c) => !c.satisfied.getValue())
              .map((c) => c.criterion.getValue());
      notices.push(
        formatUnmetAcceptanceComment([...unmet], unmetItems, locale),
      );
      if (!thrownMessage) {
        thrownMessage = `Unmet required acceptance criteria indices: [${unmet.join(", ")}]`;
      }
    }
    return { notice: notices.join("\n\n"), thrownMessage };
  }

  async releaseAutoGate(
    ctx: ImplementContextDto,
    prepared: ImplementPrepareDto,
    _comment?: string,
  ): Promise<void> {
    const repo = ctx.issue.repository;
    const prNum =
      prepared.pullRequestNumber ?? prepared.resume?.pullRequestNumber ?? null;
    if (!prNum) return;
    await this.prPresenter
      .setAutoReleaseGateLabel(repo, prNum, false)
      .catch(() => {});
  }

  async recordPullRequestLinks(input: {
    readonly ctx: ImplementContextDto;
    readonly workingBody: string;
    readonly currentIssueBodyStr: string;
    readonly prUrl: string;
    readonly prTitle: string;
    readonly prNumber: PullRequestNumber;
    readonly isProjectBranch: boolean;
    readonly ticketScope: TrackerScopeVo;
  }): Promise<void> {
    const {
        ctx,
        workingBody,
        currentIssueBodyStr,
        prUrl,
        prTitle,
        prNumber,
        isProjectBranch,
        ticketScope,
      } = input,
      repo = ctx.issue.repository,
      num = ctx.issue.issueNumber,
      locale = ctx.config.locale.getValue(),
      nextBody = this.issuePresenter.upsertPullRequestSection(
        workingBody,
        prUrl,
        prTitle,
        prNumber.getValue(),
      );
    if (nextBody !== currentIssueBodyStr) {
      await this.issuePresenter
        .updateIssueBody(repo, num, nextBody, ticketScope)
        .catch(() => {});
    }
    if (isProjectBranch && ctx.parentIssueNumber) {
      await this.issuePresenter
        .linkChildPullRequestToParent(
          repo,
          ctx.parentIssueNumber,
          num,
          prUrl,
          prTitle,
          prNumber.getValue(),
          ticketScope,
          locale,
        )
        .catch(() => {});
    }
  }

  async postRevisionFeedback(input: ApplyRevisionFeedbackInput): Promise<void> {
    const { ctx, resume, thought, commitSha } = input;
    const repo = ctx.issue.repository;
    const targets = this.prMergeLogic.selectRevisionReplyTargetComments(
      resume.inlineComments,
      resume.targetReview.id,
    );
    await this.prPresenter
      .postComment(
        repo,
        resume.pullRequestNumber,
        this.prMergeLogic.buildRevisionSummaryComment({
          reviewerLogin: resume.targetReview.user?.login?.getValue(),
          reviewUrl: resume.targetReview.htmlUrl?.getValue(),
          iteration: resume.iteration.getValue(),
          maxIterations: ctx.config.guardrails.maxReviewIterations.getValue(),
          commitSha,
          summary: thought.revisionSummary?.summary.getValue() ?? "",
          changedFiles: [...input.changedFiles],
          resumedFromWait: true,
          locale: ctx.config.locale.getValue(),
        }),
      )
      .catch(() => {});
    await Promise.resolve(
      this.prPresenter.recordRevisionCheckRun?.(
        repo,
        commitSha,
        resume.targetReview.id,
      ),
    ).catch(() => {});
    for (const { commentId, reply } of thought.revisionSummary?.replies ?? []) {
      const id = commentId.getValue();
      await this.prPresenter
        .replyToReviewComment(
          repo,
          resume.pullRequestNumber,
          targets
            .find((c) => c.id.getValue() === id)
            ?.inReplyToId?.getValue() ?? id,
          reply.getValue(),
        )
        .catch(() => {});
    }
  }
}
