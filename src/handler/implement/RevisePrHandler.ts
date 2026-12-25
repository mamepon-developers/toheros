import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import { getMessages } from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  PatchArtifactDto,
  RevisePrApplyResultDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
  RevisePrResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { isAgentConfigToolGuardReason } from "../../../core/entities/i18n/index.ts";
import {
  type QualityGateFailureDetail,
  resolveRevisePrArtifactPaths,
} from "../../../core/entities/utility/index.ts";
import {
  CountVo,
  GitAuthorVo,
  ItemStateVo,
  type KanbanStatus,
  RevisePrOutcomeVo,
  RevisePrPrepareOutcomeVo,
  stringifyWithVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAgentConfigGuardLogic } from "../../logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IProtectedPathLogic } from "../../logic/interfaces/IProtectedPathLogic.ts";
import type { IRevisionLogic } from "../../logic/interfaces/IRevisionLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IRevisePrApplySupport } from "../interfaces/IRevisePrApplySupport.ts";
import type { IRevisePrHandler } from "../interfaces/IRevisePrHandler.ts";
import type { IRevisePrThinkHandler } from "../interfaces/IRevisePrThinkHandler.ts";
import {
  escalateReviseAgentConfigWait,
  failRevisePrWithWait,
  inspectWorkspaceAgentConfigBeforeTools,
  resolveAgentConfigGuardLogic,
} from "./agentConfigWorkspaceGuard.ts";

@injectable()
export class RevisePrHandler implements IRevisePrHandler {
  private readonly agentConfigGuard: IAgentConfigGuardLogic =
    resolveAgentConfigGuardLogic();

  constructor(
    @inject(DI_TYPES.RevisionLogic)
    private readonly revisionLogic: IRevisionLogic,
    @inject(DI_TYPES.ProtectedPathLogic)
    private readonly protectedPathLogic: IProtectedPathLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.GitPublisher)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    private readonly publisher: IGitPublisher | undefined,
    @inject(DI_TYPES.PatchVerificationLogic)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    private readonly patchVerifier: IPatchVerificationLogic | undefined,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.RevisePrThinkHandler)
    private readonly thinkHandler: IRevisePrThinkHandler,
    @inject(DI_TYPES.RevisePrApplySupport)
    private readonly applySupport: IRevisePrApplySupport,
  ) {}

  async think(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>> {
    return this.thinkHandler.think(ctx, prepared, (c, err, detail) =>
      this.failWithWait(c, err, detail),
    );
  }

  private failureStatus(): KanbanStatus {
    return this.stateTransition.resolveFailureStatus("revise-pr");
  }

  private extractBranchIssueNumber(ctx: RevisePrContextDto) {
    const branches = ctx.config.branches;
    return this.branchLogic.extractIssueNumberFromBranch(
      ctx.pullRequest.headBranch.getValue(),
      [
        branches?.issue?.getValue() ?? "",
        branches?.childIssue?.getValue() ?? "",
        branches?.projectBase?.getValue() ?? "",
        "ai/issue-{{ISSUE_NUMBER}}",
      ].filter(Boolean),
    );
  }

  private evaluate(ctx: RevisePrContextDto) {
    const { pullRequest: pr, linkedIssue, config } = ctx;
    return this.revisionLogic.evaluateReviewRevision({
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      reviews: ctx.reviews,
      inlineComments: ctx.inlineComments,
      targetReviewId: ctx.targetReviewId,
      failedCheckRuns: ctx.failedCheckRuns,
      isCiFailureTrigger: ctx.isCiFailureTrigger,
      priorRevisionCount: ctx.priorRevisionCount,
      maxReviewIterations: config.guardrails.maxReviewIterations,
      aiLabel: config.aiLabel,
      isDraft: pr.draft,
      locale: config.locale.getValue(),
    });
  }

  async prepare(
    ctx: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrPrepareDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      cwd = ctx.cwd?.getValue(),
      artifactDir = ctx.artifactDir?.getValue();
    if (!prNum.isValid()) {
      return ok(ErrorCode.Success, {
        outcome: RevisePrPrepareOutcomeVo.Skipped,
        iteration: new CountVo(0),
        maxIterations: new CountVo(
          config.guardrails.maxReviewIterations.getValue(),
        ),
        feedbackMarkdown: new TextVo(""),
        expectedRemote: null,
        contextJson: new TextVo("{}"),
        parentIssueNumber: null,
        escalationReason: null,
      });
    }
    const resolvedIssueNumber =
        linkedIssue?.issueNumber ??
        pr.linkedIssueNumber ??
        this.extractBranchIssueNumber(ctx),
      lockKey = this.stateTransition.resolveLockKey({
        stage: "revise-pr",
        repository: repo,
        issueNumber: resolvedIssueNumber,
        pullRequestNumber: prNum,
      }),
      parentIssueNumber = linkedIssue?.issueNumber ?? null;
    if (
      linkedIssue &&
      (!linkedIssue.state.equals(ItemStateVo.Open) ||
        !this.applySupport.isAllowedIssueStatus(ctx, linkedIssue, false))
    ) {
      return ok(ErrorCode.Success, {
        outcome: RevisePrPrepareOutcomeVo.Skipped,
        iteration: new CountVo(0),
        maxIterations: new CountVo(
          config.guardrails.maxReviewIterations.getValue(),
        ),
        feedbackMarkdown: new TextVo(""),
        expectedRemote: null,
        contextJson: new TextVo("{}"),
        lockKey,
        parentIssueNumber,
        escalationReason: null,
      });
    }
    const dec = this.evaluate(ctx);
    if (!dec.shouldRevise) {
      return ok(ErrorCode.Success, {
        outcome: dec.escalateToWait
          ? RevisePrPrepareOutcomeVo.EscalatedWait
          : RevisePrPrepareOutcomeVo.Skipped,
        iteration: new CountVo(dec.iteration),
        maxIterations: new CountVo(dec.maxIterations),
        feedbackMarkdown: new TextVo(""),
        expectedRemote: null,
        contextJson: new TextVo("{}"),
        lockKey,
        parentIssueNumber,
        escalationReason: dec.escalateToWait
          ? new TextVo(
              getMessages(config.locale.getValue()).reviseHoldWaitReason(
                prNum.getValue(),
                dec.reason,
              ),
            )
          : null,
      });
    }
    try {
      this.git.checkoutBranch(pr.baseBranch, pr.headBranch, "work", {
        cwd,
      });
      const preCheck = inspectWorkspaceAgentConfigBeforeTools({
        git: this.git,
        guard: this.agentConfigGuard,
        baseBranch: pr.baseBranch,
        cwd,
        locale: config.locale.getValue(),
      });
      if (preCheck.waitReason !== null) {
        return ok(ErrorCode.Success, {
          outcome: RevisePrPrepareOutcomeVo.EscalatedWait,
          iteration: new CountVo(dec.iteration),
          maxIterations: new CountVo(dec.maxIterations),
          feedbackMarkdown: new TextVo(""),
          expectedRemote: null,
          contextJson: new TextVo("{}"),
          lockKey,
          parentIssueNumber,
          escalationReason: new TextVo(preCheck.waitReason),
          escalationWaitReason: new TextVo(WaitReasonCategory.GateRejected),
        });
      }
      const expectedRemote = this.git.headSha({ cwd }),
        contextJson = stringifyWithVo({
          repository: repo.getValue(),
          prNumber: prNum.getValue(),
          prState: ctx.prState.getValue(),
          headRef: pr.headBranch.getValue(),
          baseRef: pr.baseBranch.getValue(),
          prTitle: pr.title.getValue(),
          prBody: pr.body.getValue(),
          prLabels: pr.labels.map((l) => l.getValue()),
          prDraft: pr.draft?.getValue() ?? false,
          linkedIssue: linkedIssue
            ? {
                issueNumber: linkedIssue.issueNumber.getValue(),
                state: linkedIssue.state.getValue(),
                title: linkedIssue.title.getValue(),
                body: linkedIssue.body.getValue(),
                labels: linkedIssue.labels.map((l) => l.getValue()),
              }
            : null,
          linkedIssueComments: ctx.linkedIssueComments ?? [],
          config,
          reviews: ctx.reviews,
          inlineComments: ctx.inlineComments,
          targetReviewId: ctx.targetReviewId?.getValue() ?? null,
          failedCheckRuns: (ctx.failedCheckRuns ?? []).map((f) => ({
            name: f.name.getValue(),
            conclusion: f.conclusion.getValue(),
            detailsUrl: f.detailsUrl?.getValue() ?? null,
            summary: f.summary.getValue(),
          })),
          isCiFailureTrigger: ctx.isCiFailureTrigger?.getValue() ?? false,
          priorRevisionCount: ctx.priorRevisionCount?.getValue() ?? 0,
          commitAuthor: ctx.commitAuthor ?? null,
          runUrl: ctx.runUrl?.getValue() ?? null,
          iteration: dec.iteration,
          maxIterations: dec.maxIterations,
          feedbackMarkdown: dec.feedbackMarkdown,
          headSha: expectedRemote.getValue(),
        });
      if (artifactDir) {
        mkdirSync(artifactDir, { recursive: true });
        writeFileSync(
          resolveRevisePrArtifactPaths(artifactDir).contextPath,
          contextJson,
          "utf8",
        );
      }
      return ok(ErrorCode.Success, {
        outcome: RevisePrPrepareOutcomeVo.Ready,
        iteration: new CountVo(dec.iteration),
        maxIterations: new CountVo(dec.maxIterations),
        feedbackMarkdown: new TextVo(dec.feedbackMarkdown),
        expectedRemote,
        contextJson: new TextVo(contextJson),
        lockKey,
        parentIssueNumber,
        escalationReason: null,
      });
    } catch (err) {
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async apply(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
    patch: PatchArtifactDto,
  ): Promise<LogicResult<RevisePrApplyResultDto>> {
    const { pullRequest: pr, config } = ctx,
      cwd = ctx.cwd?.getValue(),
      iterVal = prepared.iteration.getValue(),
      maxIterVal = prepared.maxIterations.getValue();
    if (prepared.outcome.equals(RevisePrPrepareOutcomeVo.EscalatedWait))
      return this.applySupport.escalateWait(ctx, prepared);
    try {
      if (!this.publisher)
        throw new AppError(
          ErrorCode.InternalError,
          "IGitPublisher is not available.",
        );
      const latestCheck = await this.applySupport.inspectLatestState(
        ctx,
        prepared.expectedRemote,
      );
      if (latestCheck.stale)
        return this.applySupport.staleResult(prepared.iteration);
      const agentBlockReason = ctx.agentErrorMessage?.getValue() ?? "";
      if (isAgentConfigToolGuardReason(agentBlockReason)) {
        await escalateReviseAgentConfigWait({
          ctx,
          reason: agentBlockReason,
          prPresenter: this.prPresenter,
          kanbanPresenter: this.kanbanPresenter,
          issuePresenter: this.issuePresenter,
          failureStatus: this.failureStatus(),
        });
        return ok(ErrorCode.Success, {
          outcome: RevisePrOutcomeVo.EscalatedWait,
          iteration: prepared.iteration,
          commitSha: null,
        });
      }
      if (patch.changedFiles.length === 0 && patch.patch.getValue() === "")
        return this.applySupport.staleResult(prepared.iteration);
      if (this.patchVerifier && ctx.thinkResult && prepared.expectedRemote) {
        const verified = this.patchVerifier.verify({
          expectedBaseSha: prepared.expectedRemote,
          artifact: patch,
          thinkResult: ctx.thinkResult,
          guardrails: config.guardrails,
        });
        if (!verified.success) {
          throw new AppError(
            verified.code,
            verified.message ?? "Patch verification failed.",
          );
        }
      }
      const protectedChanges = this.protectedPathLogic.findProtectedPathChanges(
          patch.changedFiles.map((f) => f.getValue()).join("\n"),
          config.guardrails.protectedGlobs,
        ),
        agentConfigChanges = this.agentConfigGuard.findAgentConfigPaths([
          ...patch.changedFiles.map((f) => f.getValue()),
          ...this.agentConfigGuard.extractDiffPaths(patch.patch.getValue()),
        ]),
        allBlockedPaths = [
          ...new Set([...protectedChanges, ...agentConfigChanges]),
        ];
      if (allBlockedPaths.length > 0)
        throw new AppError(
          ErrorCode.ValidationError,
          `Refusing to push changes to protected paths: ${allBlockedPaths.join(", ")}`,
        );
      this.git.checkoutBranch(pr.baseBranch, pr.headBranch, "work", {
        cwd,
      });
      const commitMessage = ctx.isCiFailureTrigger?.getValue()
        ? `fix: address CI failure on #${pr.pullRequestNumber.getValue()} (round ${iterVal}/${maxIterVal})`
        : `fix: address review feedback on #${pr.pullRequestNumber.getValue()} (round ${iterVal}/${maxIterVal})`;
      const commitSha = this.publisher.applyVerified(patch, patch.baseSha, {
        cwd,
        author: ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT,
        message: commitMessage,
      });
      try {
        this.publisher.push(pr.headBranch, prepared.expectedRemote, {
          cwd,
        });
      } catch (pushErr) {
        if (/stale info|force-with-lease|\[rejected\]/i.test(String(pushErr)))
          return this.applySupport.staleResult(prepared.iteration);
        throw pushErr;
      }
      await this.prPresenter
        .clearAutoReleaseGateLabels(pr.repository, pr.pullRequestNumber)
        .catch(() => {});
      const postPushFail =
        await this.applySupport.syncChecklistAndEvaluatePostPush(ctx);
      if (postPushFail) {
        return this.failWithWait(
          ctx,
          postPushFail.error,
          postPushFail.qualityGateDetail,
          postPushFail.extraNotice,
        );
      }
      await this.applySupport.publishAfterPush(
        ctx,
        iterVal,
        maxIterVal,
        prepared.feedbackMarkdown.getValue(),
        prepared,
        latestCheck.latestIssueLabels,
      );
      return ok(ErrorCode.Success, {
        outcome: RevisePrOutcomeVo.Revised,
        iteration: prepared.iteration,
        commitSha,
      });
    } catch (err) {
      return this.failWithWait(ctx, err);
    }
  }

  async failThink(
    ctx: RevisePrContextDto,
    reason: TextVo | string,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const msg = reason instanceof TextVo ? reason.getValue() : reason;
    return this.failWithWait(ctx, new Error(msg));
  }

  private failWithWait(
    ctx: RevisePrContextDto,
    err: unknown,
    qualityGateDetail: QualityGateFailureDetail | null = null,
    extraNotice: string | null = null,
  ): Promise<LogicResult<never>> {
    return failRevisePrWithWait({
      ctx,
      err,
      prPresenter: this.prPresenter,
      kanbanPresenter: this.kanbanPresenter,
      issuePresenter: this.issuePresenter,
      failureStatus: this.failureStatus(),
      qualityGateDetail,
      extraNotice,
    });
  }
}
