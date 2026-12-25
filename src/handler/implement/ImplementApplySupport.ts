import { inject, injectable } from "inversify";
import {
  formatAgentExecutionFailureComment,
  formatUnmetAcceptanceComment,
  getMessages,
  LABEL_DISCUSSION,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementStageContextDto,
  ImplementThinkOutputDto,
  PatchMetaPathMatchDto,
  PatchSecretFindingDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  buildAgentConfigToolGuardMarker,
  buildMetaPathWaitMarker,
  formatBlockedExecutionPathsWaitReason,
  formatDecideStoppedWaitReason,
  formatEmptyThinkDiffWaitReason,
  formatMetaPathDraftWaitReason,
  formatMetaPathNoticeBlock,
  formatMetaPathPushFailedWaitReason,
  formatSecretDetectedWaitReason,
  hasActiveDuplicateWaitMarker,
  isAgentConfigToolGuardReason,
  upsertMetaPathNoticeInBody,
} from "../../../core/entities/i18n/index.ts";
import {
  formatQualityGateFailure,
  maskCiSecrets,
} from "../../../core/entities/utility/index.ts";
import {
  BodyVo,
  type BranchName,
  type CommitSha,
  FlagVo,
  ImplementOutcomeVo,
  ItemStateVo,
  type KanbanStatus,
  type LabelName,
  type PullRequestNumber,
  RepositoryHierarchyRoleVo,
  TextVo,
  ThinkResultStatusVo,
  TrackerScopeVo,
  TransitionEventVo,
  TransitionGuardIdVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IRevisionLogic } from "../../logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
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
import { postPullRequestWaitComment } from "./agentConfigWorkspaceGuard.ts";
import {
  configuredBoardOption,
  resolveUpwardRiskUpdate,
} from "./configuredBoardOption.ts";

@injectable()
export class ImplementApplySupport implements IImplementApplySupport {
  constructor(
    @inject(DI_TYPES.RevisionLogic)
    private readonly revisionLogic: IRevisionLogic,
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
      const unchecked = this.issuePresenter.extractUncheckedChecklist(
        input.currentIssueBody,
      );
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
    const targets = this.revisionLogic.selectRevisionReplyTargetComments(
      resume.inlineComments,
      resume.targetReview.id,
    );
    await this.prPresenter
      .postComment(
        repo,
        resume.pullRequestNumber,
        this.revisionLogic.buildRevisionSummaryComment({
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
    await this.prPresenter
      .recordRevisionCheckRun(repo, commitSha, resume.targetReview.id)
      .catch(() => {});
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

export async function transitionImplementIssueToWait(input: {
  readonly ctx: ImplementContextDto | ImplementStageContextDto;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly failureStatus: KanbanStatus;
  readonly ticketScope: TrackerScopeVo;
  readonly reason: string;
  readonly marker: string;
  readonly category: WaitReasonCategory;
  readonly addDiscussionLabel?: boolean;
  readonly pullRequestNumber?: number | null;
}): Promise<void> {
  const {
      ctx,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
      ticketScope,
      reason,
      marker,
      category,
      addDiscussionLabel = false,
      pullRequestNumber = null,
    } = input,
    { issue, config } = ctx,
    repo = issue.repository,
    num = issue.issueNumber,
    locale = config.locale.getValue();
  await kanbanPresenter.syncIssueLabels({
    repository: repo,
    trackerScope: ticketScope,
    issueNumber: num,
    ...configuredBoardOption(config.board),
    status: failureStatus,
  });
  if (addDiscussionLabel) {
    await issuePresenter
      .addLabels(repo, num, [LABEL_DISCUSSION], ticketScope)
      .catch(() => {});
  }
  if (marker && hasActiveDuplicateWaitMarker(ctx.issueComments, marker)) {
    await issuePresenter
      .addLabels(repo, num, [LABEL_HUMAN_DECISION_REQUIRED], ticketScope)
      .catch(() => {});
    await issuePresenter
      .removeAiLabel(repo, num, config.aiLabel, ticketScope)
      .catch(() => {});
    return;
  }
  await issuePresenter.postWaitComment(
    repo,
    num,
    reason,
    locale,
    category,
    config.aiLabel,
    ticketScope,
    pullRequestNumber !== null ? { pullRequestNumber } : undefined,
  );
}

export async function finalizeMetaPathDraftPullRequest(input: {
  readonly ctx: ImplementContextDto | ImplementStageContextDto;
  readonly prepared: ImplementPrepareDto;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly prPresenter: IPullRequestPresenter;
  readonly versionLogic: IVersionLogic;
  readonly support: IImplementApplySupport;
  readonly failureStatus: KanbanStatus;
  readonly ticketScope: TrackerScopeVo;
  readonly workingBody: string;
  readonly currentIssueBodyStr: string;
  readonly workingBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly isProjectBranch: boolean;
  readonly commitSha: CommitSha;
  readonly metaEntries: readonly string[];
  readonly repoRoot?: string;
}): Promise<LogicResult<ImplementResultDto>> {
  const {
      ctx,
      prepared,
      kanbanPresenter,
      issuePresenter,
      prPresenter,
      versionLogic,
      support,
      failureStatus,
      ticketScope,
      workingBody,
      currentIssueBodyStr,
      workingBranch,
      baseBranch,
      isProjectBranch,
      commitSha,
      metaEntries,
      repoRoot,
    } = input,
    { issue, config } = ctx,
    repo = issue.repository,
    num = issue.issueNumber,
    locale = config.locale.getValue(),
    repositoryRole =
      config.repositories?.role ??
      ((config.repositories?.children.length ?? 0) > 0
        ? RepositoryHierarchyRoleVo.Parent
        : RepositoryHierarchyRoleVo.Child),
    rendered = prPresenter.renderIssuePr({
      issueNumber: num,
      issueTitle: issue.title,
      headBranch: workingBranch,
      baseBranch,
      parentProjectIssueNumber: isProjectBranch ? ctx.parentIssueNumber : null,
      template: config.pullRequest.issue,
      ...(repoRoot ? { repoRoot: new TextVo(repoRoot) } : {}),
      locale: config.locale,
      issueKeyPrefix: config.issueKeyPrefix,
      repositoryRole,
    }),
    noticeBlock = formatMetaPathNoticeBlock({
      source: "protectedGlobs",
      entries: metaEntries,
      aiLabel: config.aiLabel.getValue(),
      locale,
    }),
    bodyWithNotice = upsertMetaPathNoticeInBody(
      rendered.body.getValue(),
      noticeBlock,
    ),
    prRes = await prPresenter.createOrUpdatePullRequest(repo, {
      headBranch: workingBranch,
      baseBranch,
      title: rendered.title,
      body: new BodyVo(bodyWithNotice),
      draft: true,
    }),
    pr = prRes.pullRequest;
  if (!pr) throw new Error("Pull request was not returned.");
  await prPresenter
    .setAutoReleaseGateLabel(repo, pr.pullRequestNumber, false)
    .catch(() => {});
  await prPresenter
    .addLabels(repo, pr.pullRequestNumber, [LABEL_DISCUSSION])
    .catch(() => {});
  await prPresenter
    .removeAiLabel(repo, pr.pullRequestNumber, config.aiLabel)
    .catch(() => {});
  if (versionLogic) {
    await prPresenter
      .syncVersionLabel(
        repo,
        pr.pullRequestNumber,
        versionLogic.resolveVersionBumpFromLabels(issue.labels),
      )
      .catch(() => {});
  }
  await support.recordPullRequestLinks({
    ctx,
    workingBody,
    currentIssueBodyStr,
    prUrl: pr.htmlUrl.getValue(),
    prTitle: rendered.title.getValue(),
    prNumber: pr.pullRequestNumber,
    isProjectBranch,
    ticketScope,
  });
  const prNumberVal = pr.pullRequestNumber.getValue(),
    marker = buildMetaPathWaitMarker(
      `protectedGlobs:${prNumberVal}:${metaEntries.join(",")}`,
    ),
    waitReason = formatMetaPathDraftWaitReason({
      source: "protectedGlobs",
      entries: metaEntries,
      pullRequestNumber: prNumberVal,
      marker,
      locale,
    });
  await transitionImplementIssueToWait({
    ctx,
    kanbanPresenter,
    issuePresenter,
    failureStatus,
    ticketScope,
    reason: waitReason,
    marker,
    category: WaitReasonCategory.GateRejected,
    addDiscussionLabel: true,
    pullRequestNumber: prNumberVal,
  });
  return ok(ErrorCode.Success, {
    outcome: ImplementOutcomeVo.EscalatedWait,
    pullRequestNumber: pr.pullRequestNumber,
    workingBranch,
    baseBranch,
    resumedFromWait: new FlagVo(Boolean(prepared.resume)),
    commitSha,
  });
}

export async function handlePreCommitImplementGuards(input: {
  readonly ctx: ImplementContextDto | ImplementStageContextDto;
  readonly prepared: ImplementPrepareDto;
  readonly thought: ImplementThinkOutputDto;
  readonly metaMatches: readonly PatchMetaPathMatchDto[];
  readonly blockedExecPaths: readonly string[];
  readonly secretFindings: readonly PatchSecretFindingDto[];
  readonly hasFailure: boolean;
  readonly support: IImplementApplySupport;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly prPresenter?: IPullRequestPresenter;
  readonly failureStatus: KanbanStatus;
  readonly ticketScope: TrackerScopeVo;
  readonly retreatExecutionWait: (extra: string) => Promise<void>;
}): Promise<LogicResult<ImplementResultDto> | null> {
  const {
      ctx,
      prepared,
      thought,
      metaMatches,
      blockedExecPaths,
      secretFindings,
      hasFailure,
      support,
      kanbanPresenter,
      issuePresenter,
      prPresenter,
      failureStatus,
      ticketScope,
      retreatExecutionWait,
    } = input,
    locale = ctx.config.locale.getValue(),
    associatedPr =
      prepared.pullRequestNumber ?? prepared.resume?.pullRequestNumber ?? null,
    emptyWait = (): LogicResult<ImplementResultDto> =>
      ok(ErrorCode.Success, {
        outcome: ImplementOutcomeVo.EscalatedWait,
        pullRequestNumber: null,
        workingBranch: null,
        baseBranch: null,
      });
  const agentErrReason = thought.agentErrorMessage?.getValue() ?? "";
  if (isAgentConfigToolGuardReason(agentErrReason)) {
    const firstLine = agentErrReason.split("\n")[0]?.trim() ?? "",
      marker = firstLine.startsWith("<!--")
        ? firstLine
        : buildAgentConfigToolGuardMarker(
            `agent-config-guard-${ctx.issue.issueNumber.getValue()}`,
          );
    await support.releaseAutoGate(ctx, prepared);
    if (associatedPr && prPresenter) {
      await postPullRequestWaitComment({
        prPresenter,
        repository: ctx.issue.repository,
        pullRequestNumber: associatedPr,
        reason: agentErrReason,
        locale,
        category: WaitReasonCategory.GateRejected,
        aiLabel: ctx.config.aiLabel,
      });
    }
    await transitionImplementIssueToWait({
      ctx,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
      ticketScope,
      reason: agentErrReason,
      marker,
      category: WaitReasonCategory.GateRejected,
      pullRequestNumber: associatedPr?.getValue() ?? null,
    });
    return emptyWait();
  }
  if (
    thought.artifact.changedFiles.length === 0 &&
    thought.artifact.patch.getValue().trim() === ""
  ) {
    if (
      thought.thinkResult.status.equals(ThinkResultStatusVo.Success) &&
      thought.thinkResult.qualityGates.length === 0
    ) {
      return ok(ErrorCode.Success, {
        outcome: ImplementOutcomeVo.SkippedStaleState,
        pullRequestNumber: null,
        workingBranch: null,
        baseBranch: null,
      });
    }
    const marker = buildMetaPathWaitMarker(
        `empty-think-diff:${ctx.issue.issueNumber.getValue()}`,
      ),
      m = getMessages(locale),
      runUrl =
        ctx.runUrl instanceof TextVo ? ctx.runUrl.getValue() : ctx.runUrl,
      reason = `${m.implementErrorWaitReason(m.runLogSuffix(runUrl))}\n\n${formatEmptyThinkDiffWaitReason(marker, locale)}`;
    await support.releaseAutoGate(ctx, prepared);
    await transitionImplementIssueToWait({
      ctx,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
      ticketScope,
      reason,
      marker,
      category: WaitReasonCategory.ExecutionError,
    });
    return fail(
      ErrorCode.ValidationError,
      "No code changes were produced by Claude Code.",
    );
  }
  if (blockedExecPaths.length > 0) {
    const marker = buildMetaPathWaitMarker(
        `blocked-exec:${blockedExecPaths.join(",")}`,
      ),
      blockedReason = formatBlockedExecutionPathsWaitReason({
        paths: blockedExecPaths,
        marker,
        locale,
      });
    await support.releaseAutoGate(ctx, prepared);
    if (associatedPr && prPresenter) {
      await postPullRequestWaitComment({
        prPresenter,
        repository: ctx.issue.repository,
        pullRequestNumber: associatedPr,
        reason: blockedReason,
        locale,
        category: WaitReasonCategory.GateRejected,
        aiLabel: ctx.config.aiLabel,
      });
    }
    await transitionImplementIssueToWait({
      ctx,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
      ticketScope,
      reason: blockedReason,
      marker,
      category: WaitReasonCategory.GateRejected,
      pullRequestNumber: associatedPr?.getValue() ?? null,
    });
    return emptyWait();
  }
  if (metaMatches.length > 0 && hasFailure) {
    const reason = `Protected path modified: ${metaMatches.map((m) => `${m.filePath.getValue()} (${m.matchedGlobs.map((g) => g.getValue()).join(", ")})`).join(", ")}`;
    await support.releaseAutoGate(ctx, prepared, reason);
    await retreatExecutionWait(`\n\n${reason}`);
    return fail(ErrorCode.ValidationError, reason);
  }
  if (secretFindings.length > 0) {
    const findings = secretFindings.map((f) => ({
        filePath: f.filePath.getValue(),
        kind: f.kind.getValue(),
      })),
      marker = buildMetaPathWaitMarker(
        `secret:${findings.map((f) => `${f.filePath}:${f.kind}`).join(",")}`,
      );
    await support.releaseAutoGate(ctx, prepared);
    await transitionImplementIssueToWait({
      ctx,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
      ticketScope,
      reason: formatSecretDetectedWaitReason({ findings, marker, locale }),
      marker,
      category: WaitReasonCategory.GateRejected,
    });
    return emptyWait();
  }
  return null;
}

export async function finalizeStandardImplementPullRequest(input: {
  readonly ctx: ImplementContextDto | ImplementStageContextDto;
  readonly prepared: ImplementPrepareDto;
  readonly thought: ImplementThinkOutputDto;
  readonly changedFiles: readonly string[];
  readonly latestLabels: readonly LabelName[];
  readonly workingBody: string;
  readonly currentIssueBodyStr: string;
  readonly workingBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly isProjectBranch: boolean;
  readonly commitSha: CommitSha;
  readonly continuingWorkBranch: boolean;
  readonly branchProtectedChanges: readonly string[];
  readonly failureInput: ApplyFailureNoticeInput & {
    readonly hasFailure: boolean;
  };
  readonly ticketScope: TrackerScopeVo;
  readonly inProgressStatus: KanbanStatus;
  readonly targetStatus: KanbanStatus;
  readonly repoRoot?: string;
  readonly support: IImplementApplySupport;
  readonly prPresenter: IPullRequestPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly versionLogic: IVersionLogic;
  readonly riskLogic: IRiskLogic;
  readonly onPrCreated: (prNumber: number) => void;
  readonly onPrFailureNotice: (notice: string) => void;
}): Promise<LogicResult<ImplementResultDto>> {
  const {
      ctx,
      prepared,
      thought,
      changedFiles,
      latestLabels,
      workingBody,
      currentIssueBodyStr,
      workingBranch,
      baseBranch,
      isProjectBranch,
      commitSha,
      continuingWorkBranch,
      branchProtectedChanges,
      failureInput,
      ticketScope,
      inProgressStatus,
      targetStatus,
      repoRoot,
      support,
      prPresenter,
      issuePresenter,
      kanbanPresenter,
      versionLogic,
      riskLogic,
      onPrCreated,
      onPrFailureNotice,
    } = input,
    { issue, config } = ctx,
    repo = issue.repository,
    num = issue.issueNumber,
    locale = config.locale.getValue(),
    resume = prepared.resume;
  await kanbanPresenter.syncIssueLabels({
    repository: repo,
    trackerScope: ticketScope,
    issueNumber: num,
    status: inProgressStatus,
  });
  if (resume && !failureInput.hasFailure) {
    await support.postRevisionFeedback({
      ctx,
      resume,
      thought,
      commitSha,
      changedFiles,
    });
  }
  const repositoryRole =
      config.repositories?.role ??
      ((config.repositories?.children.length ?? 0) > 0
        ? RepositoryHierarchyRoleVo.Parent
        : RepositoryHierarchyRoleVo.Child),
    rendered = prPresenter.renderIssuePr({
      issueNumber: num,
      issueTitle: issue.title,
      headBranch: workingBranch,
      baseBranch,
      parentProjectIssueNumber: isProjectBranch ? ctx.parentIssueNumber : null,
      template: config.pullRequest.issue,
      ...(repoRoot ? { repoRoot: new TextVo(repoRoot) } : {}),
      locale: config.locale,
      issueKeyPrefix: config.issueKeyPrefix,
      repositoryRole,
    }),
    prRes = await prPresenter.createOrUpdatePullRequest(repo, {
      headBranch: workingBranch,
      baseBranch,
      title: rendered.title,
      body: rendered.body,
    }),
    pr = prRes.pullRequest;
  if (!pr) throw new Error("Pull request was not returned.");
  onPrCreated(pr.pullRequestNumber.getValue());
  await prPresenter.addLabels(repo, pr.pullRequestNumber, [config.aiLabel]);
  if (versionLogic && typeof prPresenter.syncVersionLabel === "function") {
    await prPresenter
      .syncVersionLabel(
        repo,
        pr.pullRequestNumber,
        versionLogic.resolveVersionBumpFromLabels(issue.labels),
      )
      .catch(() => {});
  }
  await support.recordPullRequestLinks({
    ctx,
    workingBody,
    currentIssueBodyStr,
    prUrl: pr.htmlUrl.getValue(),
    prTitle: rendered.title.getValue(),
    prNumber: pr.pullRequestNumber,
    isProjectBranch,
    ticketScope,
  });
  if (failureInput.hasFailure) {
    const failure = support.buildFailureNotice(failureInput);
    onPrFailureNotice(failure.notice);
    await prPresenter
      .setAutoReleaseGateLabel(repo, pr.pullRequestNumber, false)
      .catch(() => {});
    throw new Error(failure.thrownMessage);
  }
  if (continuingWorkBranch && branchProtectedChanges.length > 0) {
    await prPresenter
      .setAutoReleaseGateLabel(repo, pr.pullRequestNumber, false)
      .catch(() => {});
  }
  const resumeLogin = resume?.targetReview.user?.login?.getValue(),
    reviewers = [
      ...(resumeLogin ? [resumeLogin] : []),
      ...config.reviewers.map((r) => r.getValue()),
    ].filter(Boolean);
  if (reviewers.length > 0)
    await prPresenter.requestReviewers(repo, pr.pullRequestNumber, reviewers);
  const elevation = resolveUpwardRiskUpdate({
    riskLogic,
    currentLabels: latestLabels,
    decidedImpact: prepared.decidedImpact,
    decidedSeverity: prepared.decidedSeverity,
    reason: prepared.decidedRiskReason,
    candidatePaths: prepared.decidedCandidatePaths,
    locale,
  });
  await kanbanPresenter.syncIssueLabels({
    repository: repo,
    trackerScope: ticketScope,
    issueNumber: num,
    ...configuredBoardOption(config.board),
    status: targetStatus,
    ...(elevation.impact ? { impact: elevation.impact } : {}),
    ...(elevation.severity ? { severity: elevation.severity } : {}),
  });
  if (elevation.elevated && elevation.comment) {
    await issuePresenter.postComment(repo, num, elevation.comment, ticketScope);
  }
  return ok(ErrorCode.Success, {
    outcome: ImplementOutcomeVo.Implemented,
    pullRequestNumber: pr.pullRequestNumber,
    workingBranch,
    baseBranch,
    resumedFromWait: new FlagVo(Boolean(resume)),
    commitSha,
  });
}

const VALID_WAIT_REASONS: ReadonlySet<string> = new Set(
  Object.values(WaitReasonCategory),
);

export async function performImplementEscalationWait(input: {
  readonly ctx: ImplementContextDto | ImplementStageContextDto;
  readonly prepared: ImplementPrepareDto;
  readonly support: IImplementApplySupport;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly prPresenter?: IPullRequestPresenter;
  readonly failureStatus: KanbanStatus;
}): Promise<LogicResult<ImplementResultDto>> {
  const {
      ctx,
      prepared,
      support,
      kanbanPresenter,
      issuePresenter,
      prPresenter,
      failureStatus,
    } = input,
    { issue, config } = ctx,
    locale = config.locale.getValue(),
    repo = issue.repository,
    num = issue.issueNumber,
    ticketScope = TrackerScopeVo.fromRepository(repo),
    prNumberVo =
      prepared.pullRequestNumber ?? prepared.resume?.pullRequestNumber ?? null,
    prNumber = prNumberVo?.getValue() ?? null;
  if ((await support.inspectLatestState(ctx, false)).stale) {
    return ok(ErrorCode.Success, {
      outcome: ImplementOutcomeVo.SkippedStaleState,
      pullRequestNumber: null,
      workingBranch: null,
      baseBranch: null,
    });
  }
  await support.releaseAutoGate(ctx, prepared);
  await kanbanPresenter.syncIssueLabels({
    repository: repo,
    trackerScope: ticketScope,
    issueNumber: num,
    ...configuredBoardOption(config.board),
    status: prepared.escalationStatus ?? failureStatus,
  });
  const rawReason = prepared.escalationReason?.getValue() ?? "",
    reasonText = prepared.escalationFromDecide?.getValue()
      ? formatDecideStoppedWaitReason(rawReason, locale)
      : rawReason,
    rawWait = prepared.escalationWaitReason?.getValue(),
    waitCat =
      rawWait && VALID_WAIT_REASONS.has(rawWait)
        ? (rawWait as WaitReasonCategory)
        : WaitReasonCategory.GateRejected;
  if (prNumberVo && prPresenter && isAgentConfigToolGuardReason(reasonText)) {
    await postPullRequestWaitComment({
      prPresenter,
      repository: repo,
      pullRequestNumber: prNumberVo,
      reason: reasonText,
      locale,
      category: waitCat,
      aiLabel: config.aiLabel,
    });
  }
  await issuePresenter.postWaitComment(
    repo,
    num,
    reasonText,
    locale,
    waitCat,
    config.aiLabel,
    ticketScope,
    {
      ...(prNumber !== null ? { pullRequestNumber: prNumber } : {}),
      ...(prepared.escalationDecisionItems &&
      prepared.escalationDecisionItems.length > 0
        ? { decisionItems: prepared.escalationDecisionItems }
        : {}),
    },
  );
  return ok(ErrorCode.Success, {
    outcome: ImplementOutcomeVo.EscalatedWait,
    pullRequestNumber: null,
    workingBranch: null,
    baseBranch: null,
  });
}

export async function handleMetaPathPushFailure(input: {
  readonly ctx: ImplementContextDto | ImplementStageContextDto;
  readonly prepared: ImplementPrepareDto;
  readonly pushErr: unknown;
  readonly metaMatches: readonly PatchMetaPathMatchDto[];
  readonly metaEntries: readonly string[];
  readonly support: IImplementApplySupport;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly failureStatus: KanbanStatus;
  readonly ticketScope: TrackerScopeVo;
}): Promise<LogicResult<ImplementResultDto>> {
  const {
      ctx,
      prepared,
      pushErr,
      metaMatches,
      metaEntries,
      support,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
      ticketScope,
    } = input,
    locale = ctx.config.locale.getValue(),
    errMsg = maskCiSecrets(
      pushErr instanceof Error ? pushErr.message : String(pushErr),
    ).slice(0, 300),
    marker = buildMetaPathWaitMarker(
      `push-failed:${metaMatches.map((m) => m.filePath.getValue()).join(",")}`,
    );
  await support.releaseAutoGate(ctx, prepared);
  await transitionImplementIssueToWait({
    ctx,
    kanbanPresenter,
    issuePresenter,
    failureStatus,
    ticketScope,
    reason: formatMetaPathPushFailedWaitReason({
      entries: metaEntries,
      errorDetail: errMsg,
      marker,
      locale,
    }),
    marker,
    category: WaitReasonCategory.ExecutionError,
  });
  return ok(ErrorCode.Success, {
    outcome: ImplementOutcomeVo.EscalatedWait,
    pullRequestNumber: null,
    workingBranch: null,
    baseBranch: null,
  });
}
