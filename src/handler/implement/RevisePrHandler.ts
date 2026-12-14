import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_NONE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  emptyRevisionSummary,
  filterRevisionReplies,
  type PatchArtifactDto,
  parseRevisionSummary,
  type RevisePrApplyResultDto,
  type RevisePrContextDto,
  type RevisePrPrepareDto,
  type RevisePrResultDto,
  type RevisionSummaryDto,
  serializePatchArtifact,
  serializeRevisionSummary,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
  unwrapParsed,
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
  shellQuote,
  withoutTestCommand,
} from "../../../core/entities/utility/index.ts";
import {
  type CommitSha,
  CountVo,
  FlagVo,
  GitAuthorVo,
  ItemStateVo,
  type KanbanStatus,
  type LabelName,
  PositiveIntVo,
  PullRequestReviewStateVo,
  RevisePrOutcomeVo,
  RevisePrPrepareOutcomeVo,
  stringifyWithVo,
  TemplateVariablesVo,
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
import type {
  IRevisePrHandler,
  RevisePrReloadableContext,
} from "../interfaces/IRevisePrHandler.ts";
import type { IRevisePrThinkHandler } from "../interfaces/IRevisePrThinkHandler.ts";
import {
  configuredBoardOption,
  resolveUpwardRiskUpdate,
} from "./configuredBoardOption.ts";
import { RevisePrThinkHandler } from "./RevisePrThinkHandler.ts";

@injectable()
export class RevisePrHandler implements IRevisePrHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.KanbanLogic) kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    claudeRepo: IClaudeRepository,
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
    @inject(DI_TYPES.BranchLogic)
    private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.RiskLogic)
    private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.RevisePrThinkHandler)
    @optional()
    thinkHandler?: IRevisePrThinkHandler,
  ) {
    // 未注入（直接 new）の場合は自身の依存から think 段階を組み立てる。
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
  }

  private readonly thinkHandler: IRevisePrThinkHandler;

  async think(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>> {
    return this.thinkHandler.think(ctx, prepared, (c, err, detail) =>
      this.failWithWait(c, err, detail),
    );
  }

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
      artifactDir = ctx.artifactDir?.getValue(),
      dec = this.evaluate(ctx);
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    // prepare は外部書き込みを一切行わない（書き込みは apply が最新状態の再読込後に行う）。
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

  /**
   * 書き込み直前に PR / 紐付き Issue を再読込し、前提（PR Open・head SHA 不変・
   * Issue が InReview/InProgress）が崩れていれば true（stale）。再読込手段が無い場合は検証しない。
   */
  private async inspectLatestState(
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
      if (!this.stateTransition) {
        throw new Error("IStateTransitionLogic is required.");
      }
      if (
        !this.stateTransition.isAllowedFromStatus(
          "revise-pr",
          latest.linkedIssue.status,
          { allowInProgress: true },
        )
      ) {
        return { stale: true, latestIssueLabels };
      }
    }
    return { stale: false, latestIssueLabels };
  }

  private staleResult(iteration: CountVo): LogicResult<RevisePrApplyResultDto> {
    return ok(ErrorCode.Success, {
      outcome: RevisePrOutcomeVo.SkippedStaleState,
      iteration,
      commitSha: null,
    });
  }

  /** prepare または decide が escalate_wait を返した場合に、最新状態を再確認したうえで Wait 退避する。 */
  private async escalateWait(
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
      return this.escalateWait(ctx, prepared);
    try {
      if (!this.publisher) throw new Error("IGitPublisher is not available.");
      const latestCheck = await this.inspectLatestState(
        ctx,
        prepared.expectedRemote,
      );
      if (latestCheck.stale) return this.staleResult(prepared.iteration);
      if (patch.changedFiles.length === 0 && patch.patch.getValue() === "")
        return this.staleResult(prepared.iteration);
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
      const commitSha = this.publisher.applyVerified(patch, patch.baseSha, {
        cwd,
        author: ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT,
        message: `fix: address review feedback on #${pr.pullRequestNumber.getValue()} (round ${iterVal}/${maxIterVal})`,
      });
      // expectedRemote（prepare 時の PR ヘッド）と不一致なら --force-with-lease により push は拒否される。
      try {
        this.publisher.push(pr.headBranch, prepared.expectedRemote, {
          cwd,
        });
      } catch (pushErr) {
        // lease 不一致（他者による更新）は現在状態を維持して非破壊終了する。
        if (/stale info|force-with-lease|\[rejected\]/i.test(String(pushErr)))
          return this.staleResult(prepared.iteration);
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
      await this.publishAfterPush(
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

  private async publishAfterPush(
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
      replyTargets = this.prMergeLogic.selectRevisionReplyTargetComments(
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
      if (elevation.elevated && elevation.comment) {
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          elevation.comment,
        );
      }
    }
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
