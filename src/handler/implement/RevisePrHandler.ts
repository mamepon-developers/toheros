import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_NONE,
  getMessages,
  LABEL_STATUS_WAIT,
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
  TransitionEventVo,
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
import {
  configuredBoardOption,
  resolveUpwardRiskUpdate,
} from "./configuredBoardOption.ts";

@injectable()
export class RevisePrHandler implements IRevisePrHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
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

  async handle(
    ctx: RevisePrContextDto,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      repo = pr.repository,
      prNum = pr.pullRequestNumber,
      cwd = ctx.cwd?.getValue(),
      dec = this.evaluate(ctx);
    if (!dec.shouldRevise) return this.settleNoRevise(ctx, dec);
    await this.prPresenter.clearAutoReleaseGateLabels(repo, prNum);
    if (linkedIssue)
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(config.board),
        status: this.inProgressStatus(),
      });
    try {
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd },
      );
      this.git.checkoutBranch(pr.baseBranch, pr.headBranch, "work", {
        cwd,
      });
      await this.runReviser(ctx, dec);
      let qualityGateError: unknown = null;
      try {
        this.shell.runQualityGates(withoutTestCommand(config.commands), {
          restoreFormatterChanges: true,
          cwd,
        });
      } catch (gateErr) {
        qualityGateError = gateErr;
      }
      if (!this.git.hasUncommittedChanges({ cwd })) {
        if (qualityGateError !== null) {
          return this.failWithWait(
            ctx,
            qualityGateError,
            formatQualityGateFailure(qualityGateError),
          );
        }
        throw new Error(
          "No code changes were produced to address the review feedback.",
        );
      }
      const author = ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT,
        commitSubject = ctx.isCiFailureTrigger?.getValue()
          ? `fix: address CI failure on #${prNum.getValue()} (round ${dec.iteration}/${dec.maxIterations})`
          : `fix: address review feedback on #${prNum.getValue()} (round ${dec.iteration}/${dec.maxIterations})`;
      this.shell.run(
        `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())} && git add -A && git commit -m ${shellQuote(commitSubject)}`,
        { cwd },
      );
      // 保護領域（.github/** 等）への変更は push 前に拒否する。push 後に検出しても、
      // 改ざんされたワークフロー定義が pull_request イベントでシークレット付きで実行されてしまうため。
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        this.git.changedFiles(pr.baseBranch, { cwd }).join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
        );
      this.prPresenter.pushBranch(pr.headBranch, {
        forceWithLease: true,
        cwd,
      });
      if (qualityGateError !== null) {
        const detail = formatQualityGateFailure(qualityGateError),
          m = getMessages(config.locale.getValue());
        await this.prPresenter
          .postComment(
            repo,
            prNum,
            m.qualityGateFailureDetail(detail.block, detail.truncated),
          )
          .catch(() => {});
        return this.failWithWait(ctx, qualityGateError, detail);
      }
      await this.publishAfterPush(
        ctx,
        dec.iteration,
        dec.maxIterations,
        dec.feedbackMarkdown,
      );
      return ok(ErrorCode.Success, {
        outcome: RevisePrOutcomeVo.Revised,
        iteration: new CountVo(dec.iteration),
      });
    } catch (err) {
      return this.failWithWait(ctx, err);
    }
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

  private async settleNoRevise(
    ctx: RevisePrContextDto,
    dec: ReturnType<RevisePrHandler["evaluate"]>,
  ): Promise<LogicResult<RevisePrResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    if (dec.escalateToWait) {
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
          m.reviseHoldWaitReason(prNum.getValue(), dec.reason),
          locale,
          WaitReasonCategory.ReviewLimitExceeded,
          config.aiLabel,
        );
      }
      return ok(ErrorCode.Success, {
        outcome: RevisePrOutcomeVo.EscalatedWait,
        iteration: new CountVo(dec.iteration),
      });
    }
    return ok(ErrorCode.Success, {
      outcome: RevisePrOutcomeVo.Skipped,
      iteration: new CountVo(dec.iteration),
    });
  }

  private async runReviser(
    ctx: RevisePrContextDto,
    dec: { iteration: number; maxIterations: number; feedbackMarkdown: string },
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      prNum = pr.pullRequestNumber,
      cwd = ctx.cwd?.getValue();
    await this.claudeRepo.runAgent({
      promptFileName: new TextVo("pr-reviser.md"),
      allowedTools: new TextVo(CLAUDE_TOOLS_AGENT_WRITE),
      maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.PR_REVISER),
      model: new TextVo(
        config.anthropic?.models?.prReviser?.getValue() ??
          CLAUDE_DEFAULT_MODELS.prReviser,
      ),
      effort: config.anthropic?.efforts?.prReviser,
      maxBudgetUsd: config.anthropic?.maxBudgetUsd?.prReviser,
      oidcConfig: config.anthropic?.oidc,
      cwd: ctx.cwd,
      variables: TemplateVariablesVo.fromPlain({
        PR_NUMBER: prNum.getValue(),
        ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
        ISSUE_TITLE: linkedIssue?.title.getValue() || pr.title.getValue(),
        ISSUE_BODY: linkedIssue?.body.getValue() || m.noLinkedIssueBody,
        HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
          ctx.linkedIssueComments ?? [],
          undefined,
          locale,
        ),
        ITERATION: dec.iteration,
        MAX_ITERATIONS: dec.maxIterations,
        REVIEW_FEEDBACK_MARKDOWN: dec.feedbackMarkdown,
        CURRENT_PR_DIFF: this.git.diffAgainst(pr.baseBranch, 35_000, {
          cwd,
        }),
        REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
        CMD_LINT: config.commands.lint.getValue(),
        CMD_TYPECHECK: config.commands.typecheck.getValue(),
        CMD_BUILD: config.commands.build.getValue(),
        CMD_TEST: config.commands.test.getValue(),
        OUTPUT_LANGUAGE: config.language.getValue(),
      }),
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
        !this.isAllowedIssueStatus(ctx, linkedIssue, false))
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

  private resolveRevisionEvent(ctx: RevisePrContextDto): TransitionEventVo {
    return new TransitionEventVo(
      ctx.isCiFailureTrigger?.getValue()
        ? "workflow_run.completed"
        : "pull_request_review.submitted",
    );
  }

  private isAllowedIssueStatus(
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
    if (
      !this.stateTransition.isAllowedFromStatus("revise-pr", issue.status, {
        allowInProgress: true,
        event: this.resolveRevisionEvent(ctx),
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
      if (!this.isAllowedIssueStatus(ctx, latest.linkedIssue, true)) {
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

  private async summarizeRevision(
    ctx: RevisePrContextDto,
    dec: { iteration: number; maxIterations: number; feedbackMarkdown: string },
    revisionDiff: string,
  ): Promise<RevisionSummaryDto> {
    const { pullRequest: pr, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      targetRev = this.resolveTargetReview(ctx),
      replyTargets =
        ctx.isCiFailureTrigger?.getValue() && !targetRev && !ctx.targetReviewId
          ? []
          : this.prMergeLogic.selectRevisionReplyTargetComments(
              ctx.inlineComments,
              targetRev?.id ?? ctx.targetReviewId,
            );
    const sumOut = await this.claudeRepo
      .runJson<unknown>({
        promptFileName: new TextVo("revision-summarizer.md"),
        tools: new TextVo(CLAUDE_TOOLS_NONE),
        maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS_TOOLLESS),
        model: new TextVo(
          config.anthropic?.models?.revisionSummarizer?.getValue() ??
            CLAUDE_DEFAULT_MODELS.revisionSummarizer,
        ),
        effort: config.anthropic?.efforts?.revisionSummarizer,
        maxBudgetUsd: config.anthropic?.maxBudgetUsd?.revisionSummarizer,
        oidcConfig: config.anthropic?.oidc,
        cwd: ctx.cwd,
        variables: TemplateVariablesVo.fromPlain({
          PR_NUMBER: pr.pullRequestNumber.getValue(),
          ITERATION: dec.iteration,
          MAX_ITERATIONS: dec.maxIterations,
          REVIEW_FEEDBACK_MARKDOWN: dec.feedbackMarkdown || m.noFeedbackBody,
          REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
            replyTargets.map((c) => ({
              id: c.id.getValue(),
              path: c.path.getValue(),
              line: c.line?.getValue() ?? c.originalLine?.getValue() ?? null,
              body: c.body.getValue(),
            })),
          ),
          REVISION_DIFF: revisionDiff,
          OUTPUT_LANGUAGE: config.language.getValue(),
        }),
      })
      .then((raw) =>
        filterRevisionReplies(
          unwrapParsed(parseRevisionSummary(raw)),
          replyTargets.map((c) => c.id.getValue()),
        ),
      )
      .catch((): RevisionSummaryDto => emptyRevisionSummary());
    return sumOut;
  }

  private resolveTargetReview(ctx: RevisePrContextDto) {
    if (ctx.isCiFailureTrigger?.getValue() && !ctx.targetReviewId) {
      return undefined;
    }
    return (
      (ctx.targetReviewId
        ? ctx.reviews.find((r) => r.id.equals(ctx.targetReviewId))
        : undefined) ??
      ctx.reviews
        .filter(
          (r) =>
            r.state?.equals(PullRequestReviewStateVo.ChangesRequested) &&
            !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
        )
        .at(-1)
    );
  }

  async think(
    ctx: RevisePrContextDto,
    prepared: RevisePrPrepareDto,
  ): Promise<LogicResult<PatchArtifactDto>> {
    const cwd = ctx.cwd?.getValue(),
      artifactDir = ctx.artifactDir?.getValue(),
      dec = {
        iteration: prepared.iteration.getValue(),
        maxIterations: prepared.maxIterations.getValue(),
        feedbackMarkdown: prepared.feedbackMarkdown.getValue(),
      };
    let gateErr: unknown = null;
    try {
      if (!prepared.expectedRemote)
        throw new Error("prepare did not record the PR head SHA.");
      if (artifactDir) {
        if (typeof this.git.remoteBranchSha === "function") {
          const currentRemote = this.git.remoteBranchSha(
            ctx.pullRequest.headBranch,
            { cwd },
          );
          if (
            currentRemote !== null &&
            !currentRemote.equals(prepared.expectedRemote)
          ) {
            const emptyArtifact: PatchArtifactDto = {
                baseSha: prepared.expectedRemote,
                patch: new TextVo(""),
                changedFiles: [],
                modeChanges: [],
              },
              staleThinkResult: ThinkResultDto = {
                schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
                status: ThinkResultStatusVo.Success,
                qualityGates: [],
                acceptanceCriteria: [],
              },
              paths = resolveRevisePrArtifactPaths(artifactDir);
            mkdirSync(artifactDir, { recursive: true });
            writeFileSync(
              paths.patchPath,
              serializePatchArtifact(emptyArtifact),
              "utf8",
            );
            writeFileSync(
              paths.thinkResultPath,
              serializeThinkResult(staleThinkResult),
              "utf8",
            );
            return ok(ErrorCode.Success, emptyArtifact);
          }
        }
        this.shell.setupPackageManager(
          {
            packageManager: ctx.config.packageManager.getValue(),
            commands: ctx.config.commands,
          },
          { cwd },
        );
      }
      await this.runReviser(ctx, dec);
      try {
        this.shell.runQualityGates(withoutTestCommand(ctx.config.commands), {
          restoreFormatterChanges: true,
          cwd,
        });
      } catch (e) {
        gateErr = e;
      }
      if (!this.git.hasUncommittedChanges({ cwd })) {
        if (gateErr !== null) throw gateErr;
        throw new Error(
          "No code changes were produced to address the review feedback.",
        );
      }
      if (gateErr !== null && !artifactDir) {
        throw gateErr;
      }
      const artifact = this.git.exportPatch(prepared.expectedRemote, {
        cwd,
      });
      if (artifactDir) {
        const revisionSummary =
            gateErr === null
              ? await this.summarizeRevision(
                  ctx,
                  dec,
                  artifact.patch.getValue().slice(0, 35_000),
                )
              : null,
          thinkResult: ThinkResultDto = {
            schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
            status:
              gateErr !== null
                ? ThinkResultStatusVo.Failed
                : ThinkResultStatusVo.Success,
            qualityGates: [
              {
                name: new TextVo("quality-gates"),
                passed: new FlagVo(gateErr === null),
              },
            ],
            acceptanceCriteria: [],
          },
          qualityGateErrorMessage =
            gateErr === null
              ? null
              : gateErr instanceof Error
                ? gateErr.message
                : String(gateErr),
          paths = resolveRevisePrArtifactPaths(artifactDir);
        mkdirSync(artifactDir, { recursive: true });
        writeFileSync(
          paths.patchPath,
          serializePatchArtifact(artifact, {
            revisionSummary: revisionSummary
              ? serializeRevisionSummary(revisionSummary)
              : null,
            qualityGateErrorMessage,
          }),
          "utf8",
        );
        writeFileSync(
          paths.thinkResultPath,
          serializeThinkResult(thinkResult),
          "utf8",
        );
      }
      return ok(ErrorCode.Success, artifact);
    } catch (err) {
      if (artifactDir) {
        return fail(
          ErrorCode.ExternalServiceError,
          err instanceof Error ? err.message : String(err),
        );
      }
      return this.failWithWait(
        ctx,
        err,
        gateErr !== null ? formatQualityGateFailure(gateErr) : null,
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
      const commitMessage = ctx.isCiFailureTrigger?.getValue()
        ? `fix: address CI failure on #${pr.pullRequestNumber.getValue()} (round ${iterVal}/${maxIterVal})`
        : `fix: address review feedback on #${pr.pullRequestNumber.getValue()} (round ${iterVal}/${maxIterVal})`;
      const commitSha = this.publisher.applyVerified(patch, patch.baseSha, {
        cwd,
        author: ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT,
        message: commitMessage,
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
      targetRev = this.resolveTargetReview(ctx),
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
        : await this.summarizeRevision(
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
