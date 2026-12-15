import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_NONE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import {
  emptyRevisionSummary,
  filterRevisionReplies,
  type PatchArtifactDto,
  parseRevisionSummary,
  type RevisePrContextDto,
  type RevisePrPrepareDto,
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
  buildPrClaudeUsageContext,
  formatQualityGateFailure,
  type IShellExecutor,
  resolveRevisePrArtifactPaths,
  withoutTestCommand,
} from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  PositiveIntVo,
  PullRequestReviewStateVo,
  TemplateVariablesVo,
  TextVo,
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IRevisePrThinkHandler,
  RevisePrThinkFailHandler,
} from "../interfaces/IRevisePrThinkHandler.ts";

/** RevisePrHandler.think() の実体。Claude による修正・品質ゲート・パッチ生成のみを担う。 */
@injectable()
export class RevisePrThinkHandler implements IRevisePrThinkHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
  ) {}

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
      usageContext: buildPrClaudeUsageContext({
        stage: "Revise",
        pullRequestNumber: ctx.pullRequest.pullRequestNumber,
        headBranch: ctx.pullRequest.headBranch.getValue(),
        projectBasePattern: ctx.config.branches?.projectBase?.getValue(),
        linkedIssueNumber:
          ctx.linkedIssue?.issueNumber ?? ctx.pullRequest.linkedIssueNumber,
      }),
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

  async summarizeRevision(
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
        usageContext: buildPrClaudeUsageContext({
          stage: "Revise",
          pullRequestNumber: ctx.pullRequest.pullRequestNumber,
          headBranch: ctx.pullRequest.headBranch.getValue(),
          projectBasePattern: ctx.config.branches?.projectBase?.getValue(),
          linkedIssueNumber:
            ctx.linkedIssue?.issueNumber ?? ctx.pullRequest.linkedIssueNumber,
        }),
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

  resolveTargetReview(ctx: RevisePrContextDto) {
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
      return failWithWait(
        ctx,
        err,
        gateErr !== null ? formatQualityGateFailure(gateErr) : null,
      );
    }
  }
}
