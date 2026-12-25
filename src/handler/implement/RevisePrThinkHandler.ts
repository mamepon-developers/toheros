import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_JUDGE,
  CLAUDE_TOOLS_NONE,
  getMessages,
  MAX_COMMIT_DIFF_CHARS,
  MAX_REVIEW_DIFF_CHARS,
} from "../../../core/entities/constants/index.ts";
import {
  emptyRevisionSummary,
  filterRevisionReplies,
  type PatchArtifactDto,
  parseRevisionSummary,
  type RevisePrContextDto,
  type RevisePrPrepareDto,
  type RevisionSummaryDto,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  buildPrClaudeUsageContext,
  extractUncheckedChecklistItems,
  formatPromptDiff,
  formatQualityGateFailure,
  type IShellExecutor,
  isExemptAcceptanceCriterion,
  withoutTestCommand,
} from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  PositiveIntVo,
  PullRequestReviewStateVo,
  stringifyWithVo,
  TemplateVariablesVo,
  TextVo,
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAgentConfigGuardLogic } from "../../logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IExecutionProfileLogic } from "../../logic/interfaces/IExecutionProfileLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRevisionLogic } from "../../logic/interfaces/IRevisionLogic.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IRevisePrThinkHandler,
  RevisePrThinkFailHandler,
} from "../interfaces/IRevisePrThinkHandler.ts";
import {
  inspectWorkspaceAgentConfigBeforeTools,
  persistCompletedRevisePrThinkOutput,
  persistEmptyRevisePrThinkOutput,
  resolveAcceptanceCheckIndices,
  resolveAgentConfigGuardLogic,
} from "./agentConfigWorkspaceGuard.ts";

const toErrText = (e: unknown): string | null =>
  e === null ? null : e instanceof Error ? e.message : String(e);

/** RevisePrHandler.think() の実体。Claude による修正・品質ゲート・パッチ生成のみを担う。 */
@injectable()
export class RevisePrThinkHandler implements IRevisePrThinkHandler {
  private readonly agentConfigGuard: IAgentConfigGuardLogic =
    resolveAgentConfigGuardLogic();

  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.RevisionLogic)
    private readonly revisionLogic: IRevisionLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.ExecutionProfileLogic)
    @optional()
    private readonly executionProfileLogic?: IExecutionProfileLogic,
  ) {}

  private buildUsageCtx(ctx: RevisePrContextDto) {
    return buildPrClaudeUsageContext({
      stage: "Revise",
      pullRequestNumber: ctx.pullRequest.pullRequestNumber,
      headBranch: ctx.pullRequest.headBranch.getValue(),
      projectBasePattern: ctx.config.branches?.projectBase?.getValue(),
      linkedIssueNumber:
        ctx.linkedIssue?.issueNumber ?? ctx.pullRequest.linkedIssueNumber,
    });
  }

  private async runReviser(
    ctx: RevisePrContextDto,
    dec: { iteration: number; maxIterations: number; feedbackMarkdown: string },
    prepared: RevisePrPrepareDto,
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      anth = config.anthropic,
      cwd = ctx.cwd?.getValue(),
      decisionEnabled =
        config.guardrails?.decision?.enabled?.getValue() ?? true,
      hasDecide = Boolean(
        prepared.decidedFromGate?.getValue() || prepared.decidedTaskCategory,
      ),
      profile =
        this.executionProfileLogic && decisionEnabled && hasDecide
          ? this.executionProfileLogic.resolveReviseProfile({
              taskCategory: prepared.decidedTaskCategory ?? null,
              candidatePaths: prepared.decidedCandidatePaths,
              impact: prepared.decidedImpact ?? linkedIssue?.impact ?? null,
              severity:
                prepared.decidedSeverity ?? linkedIssue?.severity ?? null,
              iteration: prepared.iteration,
              routingEnabled: new FlagVo(true),
              configuredModel: anth?.models?.prReviser ?? null,
              configuredEffort: anth?.efforts?.prReviser ?? null,
            })
          : null,
      maxTurns = profile
        ? profile.maxTurns
        : new PositiveIntVo(CLAUDE_MAX_TURNS.PR_REVISER),
      model = new TextVo(
        profile?.model.getValue() ??
          anth?.models?.prReviser?.getValue() ??
          CLAUDE_DEFAULT_MODELS.prReviser,
      ),
      effort = profile?.effort.getValue()
        ? profile.effort
        : anth?.efforts?.prReviser;
    await this.claudeRepo.runAgent({
      promptFileName: new TextVo("pr-reviser.md"),
      usageContext: this.buildUsageCtx(ctx),
      allowedTools: new TextVo(CLAUDE_TOOLS_AGENT_WRITE),
      maxTurns,
      model,
      effort,
      maxBudgetUsd: anth?.maxBudgetUsd?.prReviser,
      oidcConfig: anth?.oidc,
      cwd: ctx.cwd,
      variables: TemplateVariablesVo.fromPlain({
        PR_NUMBER: pr.pullRequestNumber.getValue(),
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
        CURRENT_PR_DIFF: formatPromptDiff(
          this.git.diffAgainst(pr.baseBranch, Number.POSITIVE_INFINITY, {
            cwd,
          }),
          MAX_REVIEW_DIFF_CHARS,
        ),
        REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
        CMD_LINT: config.commands.lint.getValue(),
        CMD_TYPECHECK: config.commands.typecheck.getValue(),
        CMD_BUILD: config.commands.build.getValue(),
        CMD_TEST: config.commands.test.getValue(),
        OUTPUT_LANGUAGE: config.language.getValue(),
      }),
    });
  }

  async summarizeRevision(
    ctx: RevisePrContextDto,
    dec: { iteration: number; maxIterations: number; feedbackMarkdown: string },
    revisionDiff: string,
  ): Promise<RevisionSummaryDto> {
    const { pullRequest: pr, config } = ctx,
      m = getMessages(config.locale.getValue()),
      targetRev = this.resolveTargetReview(ctx),
      replyTargets =
        ctx.isCiFailureTrigger?.getValue() && !targetRev && !ctx.targetReviewId
          ? []
          : this.revisionLogic.selectRevisionReplyTargetComments(
              ctx.inlineComments,
              targetRev?.id ?? ctx.targetReviewId,
            );
    return this.claudeRepo
      .runJson<unknown>({
        promptFileName: new TextVo("revision-summarizer.md"),
        usageContext: this.buildUsageCtx(ctx),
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
  }

  resolveTargetReview(ctx: RevisePrContextDto) {
    if (ctx.isCiFailureTrigger?.getValue() && !ctx.targetReviewId)
      return undefined;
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
    failWithWait: RevisePrThinkFailHandler,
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
        throw new AppError(
          ErrorCode.ValidationError,
          "prepare did not record the PR head SHA.",
        );
      if (artifactDir) {
        const currentRemote = this.git.remoteBranchSha(
          ctx.pullRequest.headBranch,
          { cwd },
        );
        if (currentRemote && !currentRemote.equals(prepared.expectedRemote)) {
          return persistEmptyRevisePrThinkOutput(
            prepared.expectedRemote,
            ThinkResultStatusVo.Success,
            artifactDir,
          );
        }
        this.shell.setupPackageManager(
          {
            packageManager: ctx.config.packageManager.getValue(),
            commands: ctx.config.commands,
          },
          { cwd },
        );
      }
      const preReviserCheck = inspectWorkspaceAgentConfigBeforeTools({
        git: this.git,
        guard: this.agentConfigGuard,
        baseBranch: ctx.pullRequest.baseBranch,
        cwd,
        locale: ctx.config.locale.getValue(),
      });
      if (preReviserCheck.waitReason !== null) {
        if (artifactDir) {
          return persistEmptyRevisePrThinkOutput(
            prepared.expectedRemote,
            ThinkResultStatusVo.Failed,
            artifactDir,
            preReviserCheck.waitReason,
          );
        }
        throw new AppError(
          ErrorCode.ValidationError,
          preReviserCheck.waitReason,
        );
      }
      await this.runReviser(ctx, dec, prepared);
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
        throw new AppError(
          ErrorCode.ValidationError,
          "No code changes were produced to address the review feedback.",
        );
      }
      if (gateErr !== null && !artifactDir) throw gateErr;
      const artifact = this.git.exportPatch(prepared.expectedRemote, { cwd });
      if (artifactDir) {
        const patchSlice = formatPromptDiff(
            artifact.patch.getValue(),
            MAX_COMMIT_DIFF_CHARS,
          ),
          linkedIssue = ctx.linkedIssue,
          issueBodyStr = linkedIssue?.body.getValue() ?? "",
          unchecked = linkedIssue
            ? extractUncheckedChecklistItems(issueBodyStr)
            : [],
          exemptSet = new Set(
            unchecked
              .filter((i) =>
                isExemptAcceptanceCriterion(
                  i.text.getValue(),
                  i.details.getValue(),
                ),
              )
              .map((i) => i.index.getValue()),
          ),
          activeUnchecked = unchecked.filter(
            (i) => !exemptSet.has(i.index.getValue()),
          );
        let verifiedIndices: number[] = [],
          unmetIndices: number[] = [],
          agentErr: unknown = null;
        if (linkedIssue && activeUnchecked.length > 0 && gateErr === null) {
          const { config } = ctx,
            locale = config.locale.getValue(),
            m = getMessages(locale),
            anth = config.anthropic,
            decisionEnabled =
              config.guardrails.decision?.enabled?.getValue() ?? false,
            checkerTools = decisionEnabled
              ? CLAUDE_TOOLS_NONE
              : CLAUDE_TOOLS_JUDGE,
            checkerMaxTurns = decisionEnabled
              ? CLAUDE_MAX_TURNS_TOOLLESS
              : CLAUDE_MAX_TURNS.ACCEPTANCE_CHECKER;
          if (checkerTools !== CLAUDE_TOOLS_NONE) {
            const preCheckerCheck = inspectWorkspaceAgentConfigBeforeTools({
              git: this.git,
              guard: this.agentConfigGuard,
              baseBranch: ctx.pullRequest.baseBranch,
              cwd,
              locale,
            });
            if (preCheckerCheck.waitReason !== null) {
              return persistEmptyRevisePrThinkOutput(
                prepared.expectedRemote,
                ThinkResultStatusVo.Failed,
                artifactDir,
                preCheckerCheck.waitReason,
              );
            }
          }
          const fullPrDiff = formatPromptDiff(
            this.git.diffWorkingTreeAgainst(ctx.pullRequest.baseBranch, {
              cwd,
            }) || artifact.patch.getValue(),
            MAX_REVIEW_DIFF_CHARS,
          );
          try {
            const checkRaw = await this.claudeRepo.runJson<unknown>({
              promptFileName: new TextVo("acceptance-checker.md"),
              usageContext: this.buildUsageCtx(ctx),
              tools: new TextVo(checkerTools),
              allowedTools: new TextVo(checkerTools),
              maxTurns: new PositiveIntVo(checkerMaxTurns),
              model: new TextVo(
                anth?.models?.acceptanceChecker?.getValue() ??
                  CLAUDE_DEFAULT_MODELS.acceptanceChecker,
              ),
              effort: anth?.efforts?.acceptanceChecker,
              maxBudgetUsd: anth?.maxBudgetUsd?.acceptanceChecker,
              oidcConfig: anth?.oidc,
              cwd: ctx.cwd,
              variables: TemplateVariablesVo.fromPlain({
                ISSUE_NUMBER: linkedIssue.issueNumber.getValue(),
                ISSUE_TITLE: linkedIssue.title.getValue(),
                ISSUE_BODY: issueBodyStr,
                HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
                  ctx.linkedIssueComments ?? [],
                  undefined,
                  locale,
                ),
                CHECKLIST_ITEMS_JSON: stringifyWithVo(activeUnchecked),
                QUALITY_GATES_STATUS: m.allQualityGatesPassed,
                IMPLEMENTED_DIFF: fullPrDiff,
                OUTPUT_LANGUAGE: config.language.getValue(),
              }),
            });
            const resolved = resolveAcceptanceCheckIndices(
              checkRaw,
              activeUnchecked,
            );
            verifiedIndices = resolved.verifiedIndices;
            unmetIndices = resolved.unmetIndices;
          } catch (e) {
            agentErr = e;
          }
        }
        const revisionSummary =
          gateErr === null && agentErr === null && unmetIndices.length === 0
            ? await this.summarizeRevision(ctx, dec, patchSlice)
            : null;
        persistCompletedRevisePrThinkOutput({
          artifact,
          artifactDir,
          unchecked,
          exemptSet,
          verifiedIndices,
          unmetIndices,
          revisionSummary,
          qualityGateErrorMessage: toErrText(gateErr),
          agentErrorMessage: toErrText(agentErr),
        });
      }
      return ok(ErrorCode.Success, artifact);
    } catch (err) {
      if (artifactDir) {
        return fail(
          err instanceof AppError ? err.code : ErrorCode.ExternalServiceError,
          err instanceof Error ? err.message : String(err),
        );
      }
      return failWithWait(
        ctx,
        err,
        gateErr !== null ? formatQualityGateFailure(gateErr) : null,
      );
    }
  }
}
