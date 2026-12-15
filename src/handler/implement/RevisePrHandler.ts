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
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  extractProtectedPathFailureReason,
  formatQualityGateFailure,
  type IShellExecutor,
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
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IRevisePrApplySupport } from "../interfaces/IRevisePrApplySupport.ts";
import type { IRevisePrHandler } from "../interfaces/IRevisePrHandler.ts";
import type { IRevisePrThinkHandler } from "../interfaces/IRevisePrThinkHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";
import { RevisePrApplySupport } from "./RevisePrApplySupport.ts";
import { RevisePrThinkHandler } from "./RevisePrThinkHandler.ts";

@injectable()
export class RevisePrHandler implements IRevisePrHandler {
  private readonly thinkHandler: IRevisePrThinkHandler;
  private readonly applySupport: IRevisePrApplySupport;

  constructor(
    @inject(DI_TYPES.ConfigLogic) configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.KanbanLogic) kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository) claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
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
    @inject(DI_TYPES.RiskLogic) riskLogic: IRiskLogic,
    @inject(DI_TYPES.RevisePrThinkHandler)
    @optional()
    thinkHandler?: IRevisePrThinkHandler,
    @inject(DI_TYPES.RevisePrApplySupport)
    @optional()
    applySupport?: IRevisePrApplySupport,
  ) {
    // 未注入（直接 new）の場合は自身の依存から think / apply 補助を組み立てる。
    this.thinkHandler =
      thinkHandler ??
      new RevisePrThinkHandler(
        configLogic,
        prMergeLogic,
        kanbanLogic,
        claudeRepo,
        shell,
        git,
      );
    this.applySupport =
      applySupport ??
      new RevisePrApplySupport(
        prMergeLogic,
        issuePresenter,
        prPresenter,
        kanbanPresenter,
        git,
        stateTransition,
        riskLogic,
        this.thinkHandler,
      );
  }

  async think(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>> {
    return this.thinkHandler.think(ctx, prepared, (c, err, detail) =>
      this.failWithWait(c, err, detail),
    );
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

  private extractBranchIssueNumber(ctx: RevisePrContextDto) {
    if (!this.branchLogic) return null;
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
    return this.prMergeLogic.evaluateReviewRevision({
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
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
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
      if (!artifactDir) {
        this.shell.setupPackageManager(
          {
            packageManager: config.packageManager.getValue(),
            commands: config.commands,
          },
          { cwd },
        );
      }
      this.git.checkoutBranch(pr.baseBranch, pr.headBranch, "work", {
        cwd,
      });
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
      if (!this.publisher) throw new Error("IGitPublisher is not available.");
      const latestCheck = await this.applySupport.inspectLatestState(
        ctx,
        prepared.expectedRemote,
      );
      if (latestCheck.stale)
        return this.applySupport.staleResult(prepared.iteration);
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
          throw new Error(verified.message ?? "Patch verification failed.");
        }
      }
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        patch.changedFiles.map((f) => f.getValue()).join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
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
      if (ctx.linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: pr.repository,
          issueNumber: ctx.linkedIssue.issueNumber,
          status: this.inProgressStatus(),
        });
      }
      const gateFailedMsg = ctx.qualityGateErrorMessage?.getValue() || null,
        gateFailed =
          Boolean(gateFailedMsg) ||
          Boolean(ctx.thinkResult?.status.equals(ThinkResultStatusVo.Failed));
      if (gateFailed) {
        const errText = gateFailedMsg ?? "Quality gates failed in Think stage.",
          detail = formatQualityGateFailure(errText),
          m = getMessages(config.locale.getValue());
        await this.prPresenter
          .postComment(
            pr.repository,
            pr.pullRequestNumber,
            m.qualityGateFailureDetail(detail.block, detail.truncated),
          )
          .catch(() => {});
        return this.failWithWait(ctx, new Error(errText), detail);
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

  private async failWithWait(
    ctx: RevisePrContextDto,
    err: unknown,
    qualityGateDetail: QualityGateFailureDetail | null = null,
  ): Promise<LogicResult<never>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      protectedReason = extractProtectedPathFailureReason(err);
    await this.prPresenter
      .setAutoReleaseGateLabel(repo, prNum, false)
      .catch(() => {});
    if (protectedReason !== null) {
      await this.prPresenter
        .postComment(repo, prNum, protectedReason)
        .catch(() => {});
    }
    if (linkedIssue) {
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          ...configuredBoardOption(config.board),
          status: this.failureStatus(),
        })
        .catch(() => {});
      const detailSuffix =
        qualityGateDetail !== null
          ? `\n\n${m.qualityGateFailureDetail(
              qualityGateDetail.block,
              qualityGateDetail.truncated,
            )}`
          : protectedReason !== null
            ? `\n\n${protectedReason}`
            : "";
      await this.issuePresenter
        .postWaitComment(
          repo,
          linkedIssue.issueNumber,
          m.reviseErrorWaitReason(
            prNum.getValue(),
            m.runLogSuffix(ctx.runUrl?.getValue()),
          ) + detailSuffix,
          locale,
          WaitReasonCategory.ExecutionError,
          config.aiLabel,
        )
        .catch(() => {});
    }
    return fail(
      ErrorCode.ExternalServiceError,
      err instanceof Error ? err.message : String(err),
    );
  }
}
