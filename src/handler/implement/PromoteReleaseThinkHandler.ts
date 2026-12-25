import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import {
  type PatchArtifactDto,
  type PromoteReleaseLatestStateDto,
  type PromoteReleasePrepareDto,
  type PromoteReleaseResultDto,
  serializePatchArtifact,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  resolvePromoteReleaseArtifactPaths,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  type CommitSha,
  FlagVo,
  ItemStateVo,
  PositiveIntVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  TemplateVariablesVo,
  TextVo,
  ThinkResultStatusVo,
  TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAgentConfigGuardLogic } from "../../logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IReleasePromotionLogic } from "../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IPromoteReleaseEffects } from "../interfaces/IPromoteReleaseEffects.ts";
import type { PromoteReleaseReloadableContext } from "../interfaces/IPromoteReleaseHandler.ts";
import type {
  AnyPromoteContext,
  IPromoteReleaseSupport,
} from "../interfaces/IPromoteReleaseSupport.ts";
import type { IPromoteReleaseThinkHandler } from "../interfaces/IPromoteReleaseThinkHandler.ts";
import {
  inspectWorkspaceAgentConfigBeforeTools,
  persistBlockedPromoteReleaseThinkOutput,
  resolveAgentConfigGuardLogic,
} from "./agentConfigWorkspaceGuard.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

/** PromoteReleaseHandler の think 段階（競合解消パッチ生成）と stale 判定ヘルパー。 */
@injectable()
export class PromoteReleaseThinkHandler implements IPromoteReleaseThinkHandler {
  private readonly agentConfigGuard: IAgentConfigGuardLogic =
    resolveAgentConfigGuardLogic();

  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.ReleasePromotionLogic)
    private readonly releasePromotionLogic: IReleasePromotionLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly workspace: IGitWorkspace,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.PromoteReleaseSupport)
    private readonly support: IPromoteReleaseSupport,
    @inject(DI_TYPES.PromoteReleaseEffects)
    private readonly effects: IPromoteReleaseEffects,
  ) {}

  private readonly escalate = (
    ctx: AnyPromoteContext,
    reason: string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> =>
    this.effects.escalateWait(ctx, reason);

  /** 競合ファイルの解消のみ Claude で行いパッチ化する。rebase 完了 / commit / push / GitHub 書き込みは行わない。 */
  async think(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>> {
    const cwd = optStr(ctx.cwd),
      artifactDir = optStr(ctx.artifactDir),
      rebaseClean = prepared.rebaseClean.getValue();
    if (!prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.Ready))
      return ok(ErrorCode.Success, null);
    if (rebaseClean && !artifactDir) return ok(ErrorCode.Success, null);
    const { pullRequest: pr, linkedIssue, config } = ctx;
    try {
      if (!prepared.baseSha)
        throw new AppError(
          ErrorCode.ValidationError,
          "prepare did not record base SHA.",
        );
      let conflicted = prepared.conflictedFiles.map((f) => f.getValue());
      if (artifactDir) {
        if (!prepared.expectedRemote)
          throw new AppError(
            ErrorCode.ValidationError,
            "prepare did not record PR head SHA.",
          );
        const author = this.support.commitAuthorOf(ctx);
        this.shell.run(
          `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())}`,
          { cwd },
        );
        this.workspace.checkoutCommit(prepared.expectedRemote, pr.headBranch, {
          cwd,
        });
        let clean = true;
        try {
          this.shell.run(
            `git rebase ${shellQuote(prepared.baseSha.getValue())}`,
            { cwd },
          );
        } catch {
          clean = false;
        }
        if (!clean) {
          conflicted = this.workspace.conflictedFiles({ cwd });
        }
      }
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd },
      );
      if (!rebaseClean || conflicted.length > 0) {
        const preAgentCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: this.workspace,
          guard: this.agentConfigGuard,
          baseBranch: pr.baseBranch,
          cwd,
          head: prepared.expectedRemote,
          locale: config.locale.getValue(),
        });
        if (preAgentCheck.waitReason !== null) {
          this.support.abortRebase(ctx);
          if (artifactDir) {
            return persistBlockedPromoteReleaseThinkOutput(
              prepared.baseSha,
              preAgentCheck.waitReason,
              artifactDir,
            );
          }
          throw new AppError(
            ErrorCode.ValidationError,
            preAgentCheck.waitReason,
          );
        }
        await this.claudeRepo.runAgent({
          promptFileName: new TextVo("conflict-resolver.md"),
          allowedTools: new TextVo(CLAUDE_TOOLS_AGENT_WRITE),
          maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.CONFLICT_RESOLVER),
          model: new TextVo(
            config.anthropic?.models?.conflictResolver?.getValue() ??
              CLAUDE_DEFAULT_MODELS.conflictResolver,
          ),
          effort: config.anthropic?.efforts?.conflictResolver,
          maxBudgetUsd: config.anthropic?.maxBudgetUsd?.conflictResolver,
          oidcConfig: config.anthropic?.oidc,
          cwd: cwd !== undefined ? new TextVo(cwd) : undefined,
          variables: TemplateVariablesVo.fromPlain({
            PR_NUMBER: pr.pullRequestNumber.getValue(),
            BASE_BRANCH: pr.baseBranch.getValue(),
            ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
            ISSUE_TITLE: linkedIssue?.title.getValue() || pr.title.getValue(),
            ISSUE_BODY: linkedIssue?.body.getValue() || "",
            CONFLICTED_FILES_LIST: conflicted
              .map((f) => `- \`${f}\``)
              .join("\n"),
            REPO_CONFIG_JSON:
              this.configLogic.buildPromptRepoConfigJson(config),
            OUTPUT_LANGUAGE: config.language.getValue(),
          }),
        });
        const readFn =
          ("readWorkspaceFile" in ctx ? ctx.readWorkspaceFile : undefined) ??
          ((p: string) => readFileSync(p, "utf8"));
        for (const f of conflicted)
          if (
            this.releasePromotionLogic.hasUnresolvedConflictMarkers(readFn(f))
          )
            throw new AppError(
              ErrorCode.Conflict,
              `Unresolved conflict markers in "${f}".`,
            );
      }
      if (artifactDir) {
        this.shell.runQualityGates(config.commands, { cwd });
      }
      this.shell.run("git add -A", { cwd });
      const artifact = this.workspace.exportPatch(prepared.baseSha, {
        cwd,
      });
      if (artifactDir) {
        this.support.abortRebase(ctx);
        const thinkResult: ThinkResultDto = {
            schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
            status: ThinkResultStatusVo.Success,
            qualityGates: [
              { name: new TextVo("quality-gates"), passed: new FlagVo(true) },
            ],
            acceptanceCriteria: [],
          },
          paths = resolvePromoteReleaseArtifactPaths(artifactDir);
        mkdirSync(artifactDir, { recursive: true });
        writeFileSync(
          paths.patchPath,
          serializePatchArtifact(artifact),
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
      this.support.abortRebase(ctx);
      if (artifactDir) {
        return fail(
          err instanceof AppError ? err.code : ErrorCode.ExternalServiceError,
          err instanceof Error ? err.message : String(err),
        );
      }
      return this.support.failWithWait(ctx, prepared, err, this.escalate);
    }
  }

  staleResult(ctx: AnyPromoteContext): LogicResult<PromoteReleaseResultDto> {
    return ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.SkippedStaleState,
      rebased: new FlagVo(false),
      explicitlyClosedIssue: new FlagVo(false),
      advancedParent: new FlagVo(false),
      parentIssueNumber: ctx.linkedIssue?.issueNumber ?? null,
    });
  }

  /** 前提（PR Open・Issue Open かつ InReview）が崩れていれば true。再読込手段が無い場合は検証しない。 */
  isStale(latest: PromoteReleaseLatestStateDto | null): boolean {
    if (!latest) return false;
    if (!latest.prState.equals(ItemStateVo.Open)) return true;
    if (latest.linkedIssue) {
      if (!latest.linkedIssue.state.equals(ItemStateVo.Open)) return true;
      if (!this.stateTransition) {
        throw new AppError(
          ErrorCode.InternalError,
          "IStateTransitionLogic is required.",
        );
      }
      if (
        !this.stateTransition.isAllowedFromStatus(
          "approve-release",
          latest.linkedIssue.status,
          { event: new TransitionEventVo("pull_request_review.submitted") },
        )
      )
        return true;
    }
    return false;
  }

  async reloadLatest(
    ctx: AnyPromoteContext,
  ): Promise<PromoteReleaseLatestStateDto | null> {
    const reload = (ctx as AnyPromoteContext & PromoteReleaseReloadableContext)
      .reloadLatestState;
    return reload ? reload() : null;
  }

  /** 承認 SHA 不一致: Wait へ落とさず InReview を維持し、通知コメントのみ投稿して正常終了する。 */
  async skipApprovedShaMismatch(
    ctx: AnyPromoteContext,
    approved: CommitSha | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    if (ctx.linkedIssue && approved) {
      const m = getMessages(ctx.config.locale.getValue());
      await this.issuePresenter.postComment(
        ctx.pullRequest.repository,
        ctx.linkedIssue.issueNumber,
        m.promoteApprovedShaStaleComment(
          ctx.pullRequest.pullRequestNumber.getValue(),
          approved.getValue().slice(0, 7),
        ),
      );
    }
    return this.staleResult(ctx);
  }
}
