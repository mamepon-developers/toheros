import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import {
  formatUnmetAcceptanceComment,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import type {
  MergeEligibleOptionsDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  extractUnsatisfiedAcceptanceCriteria,
  type IShellExecutor,
  resolvePromoteReleaseArtifactPaths,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  CommitSha,
  FlagVo,
  IssueNumber,
  MergeConflictActionVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  stringifyWithVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAgentConfigGuardLogic } from "../../logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IReleasePromotionLogic } from "../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IOidcAuthProvider } from "../../repository/interfaces/IOidcAuthProvider.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IPromoteReleaseEffects } from "../interfaces/IPromoteReleaseEffects.ts";
import type { PromoteReleaseContextDto } from "../interfaces/IPromoteReleaseHandler.ts";
import type {
  IPromoteReleasePrepareHandler,
  PromoteReleaseFinishStages,
} from "../interfaces/IPromoteReleasePrepareHandler.ts";
import type {
  AnyPromoteContext,
  IPromoteReleaseSupport,
} from "../interfaces/IPromoteReleaseSupport.ts";
import {
  inspectWorkspaceAgentConfigBeforeTools,
  resolveAgentConfigGuardLogic,
} from "./agentConfigWorkspaceGuard.ts";

/** PromoteReleaseHandler の prepare 段階（昇格判定・直接マージ・rebase 試行と競合判定）。 */
@injectable()
export class PromoteReleasePrepareHandler
  implements IPromoteReleasePrepareHandler
{
  private readonly agentConfigGuard: IAgentConfigGuardLogic =
    resolveAgentConfigGuardLogic();

  constructor(
    @inject(DI_TYPES.ReleasePromotionLogic)
    private readonly releasePromotionLogic: IReleasePromotionLogic,
    @inject(DI_TYPES.OidcAuthProvider)
    private readonly oidcAuth: IOidcAuthProvider,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly workspace: IGitWorkspace,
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

  async prepareEligible(
    ctx: PromoteReleaseContextDto,
    opts: MergeEligibleOptionsDto = {},
    readOnly = false,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    const action = this.releasePromotionLogic.evaluateMergeConflictAction({
      mergeable: ctx.mergeable,
      mergeableState: ctx.mergeableState,
      autoRebaseOnConflict: config.guardrails.autoRebaseOnConflict,
      locale,
    });
    if (action.action.equals(MergeConflictActionVo.EscalateWait))
      return this.support.hold(
        ctx,
        action.reason.getValue(),
        readOnly,
        this.escalate,
      );
    // rebase / AI 競合解消 / 品質ゲートは PR ヘッドのコードを実行し得るため、禁止時は直接マージのみ許可する。
    const allowRebase = opts.allowRebase?.getValue() !== false;
    if (
      !allowRebase &&
      !action.action.equals(MergeConflictActionVo.MergeDirect)
    )
      return this.support.hold(
        ctx,
        action.reason.getValue(),
        readOnly,
        this.escalate,
      );
    let directMergeError = "";
    if (readOnly && action.action.equals(MergeConflictActionVo.MergeDirect))
      return this.support.terminal(
        {
          outcome: PromoteReleaseOutcomeVo.Merged,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        },
        {
          outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
          result: null,
          ...this.support.keysOf(ctx),
        },
      );
    if (action.action.equals(MergeConflictActionVo.MergeDirect)) {
      const isProjectIntegration = this.support.isProjectIntegrationPr(ctx),
        linkedBody =
          typeof linkedIssue?.body?.getValue === "function"
            ? linkedIssue.body.getValue()
            : typeof (linkedIssue as { body?: unknown } | null)?.body ===
                "string"
              ? String((linkedIssue as { body?: unknown }).body)
              : "",
        unsatisfied =
          !isProjectIntegration && linkedBody
            ? extractUnsatisfiedAcceptanceCriteria(linkedBody)
            : [];
      if (unsatisfied.length > 0) {
        const unmetReason = formatUnmetAcceptanceComment(
          unsatisfied.map((i) => i.index.getValue()),
          unsatisfied.map((i) => i.text.getValue()),
          config.locale,
        );
        return this.support.terminal(
          this.support.unwrap(
            await this.effects.escalateWait(ctx, unmetReason),
          ),
        );
      }
      try {
        await this.prPresenter.squashMerge(repo, prNum);
        return this.support.terminal(
          this.support.unwrap(await this.effects.finalizeMerged(ctx, false)),
        );
      } catch (err) {
        directMergeError = err instanceof Error ? err.message : String(err);
        if (!allowRebase || !config.guardrails.autoRebaseOnConflict.getValue())
          return this.support.terminal(
            this.support.unwrap(
              await this.effects.escalateWait(
                ctx,
                `${m.promoteDirectMergeFailedNoRebaseReason} (${directMergeError})`,
              ),
            ),
          );
      }
    }
    const base: PromoteReleasePrepareDto = {
      outcome: PromoteReleasePrepareOutcomeVo.Ready,
      directMergeError: new TextVo(directMergeError),
      rebaseClean: new FlagVo(true),
      conflictedFiles: [],
      baseSha: null,
      expectedRemote: null,
      result: null,
      contextJson: new TextVo("{}"),
    };
    const baseRef = pr.baseBranch.getValue(),
      headRef = pr.headBranch.getValue();
    try {
      const author = this.support.commitAuthorOf(ctx);
      this.shell.run(
        `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())}`,
        { cwd: ctx.cwd },
      );
      this.workspace.checkoutBranch(pr.baseBranch, pr.headBranch, "work", {
        cwd: ctx.cwd,
      });
      const expectedRemote = this.workspace.headSha({ cwd: ctx.cwd });
      const baseSha = CommitSha.of(
        this.shell
          .capture(`git rev-parse ${shellQuote(`origin/${baseRef}`)}`, {
            cwd: ctx.cwd,
          })
          .trim(),
      );
      let rebaseClean = true;
      try {
        this.shell.run(`git rebase ${shellQuote(`origin/${baseRef}`)}`, {
          cwd: ctx.cwd,
        });
      } catch {
        rebaseClean = false;
      }
      let conflicted: string[] = [];
      if (!rebaseClean) {
        const preCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: this.workspace,
          guard: this.agentConfigGuard,
          baseBranch: pr.baseBranch,
          cwd: ctx.cwd,
          head: expectedRemote,
          locale,
        });
        if (preCheck.waitReason !== null) {
          this.support.abortRebase(ctx);
          return this.support.hold(
            ctx,
            this.support.withDirectError(base, preCheck.waitReason),
            readOnly,
            this.escalate,
            { directMergeError: new TextVo(directMergeError) },
          );
        }
        conflicted = this.workspace.conflictedFiles({ cwd: ctx.cwd });
        const allow = this.releasePromotionLogic.canAttemptAiConflictResolution(
          {
            conflictedFiles: conflicted,
            protectedGlobs: config.guardrails.protectedGlobs,
            hasAnthropicAuth:
              ctx.hasAnthropicAuth ??
              this.oidcAuth.hasConfiguredAuth(
                undefined,
                config.anthropic?.oidc,
              ),
            locale,
          },
        );
        if (!allow.allowed) {
          this.support.abortRebase(ctx);
          return this.support.hold(
            ctx,
            this.support.withDirectError(base, allow.reason),
            readOnly,
            this.escalate,
            { directMergeError: new TextVo(directMergeError) },
          );
        }
      }
      const contextJson = stringifyWithVo({
        repository: repo.getValue(),
        prNumber: prNum.getValue(),
        prState: ctx.prState.getValue(),
        baseRef,
        headRef,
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
        config,
        defaultBranch: ctx.defaultBranch.getValue(),
        mergeable: ctx.mergeable ?? null,
        mergeableState: ctx.mergeableState ?? null,
        prMerged: ctx.prMerged ?? null,
        headCiState: ctx.headCiState ?? null,
        commitAuthor: ctx.commitAuthor ?? null,
        runUrl: ctx.runUrl ?? null,
        directMergeError,
        rebaseClean,
        conflictedFiles: conflicted,
        baseSha: baseSha.getValue(),
        headSha: expectedRemote.getValue(),
      });
      if (ctx.artifactDir) {
        if (!rebaseClean) this.support.abortRebase(ctx);
        mkdirSync(ctx.artifactDir, { recursive: true });
        writeFileSync(
          resolvePromoteReleaseArtifactPaths(ctx.artifactDir).contextPath,
          contextJson,
          "utf8",
        );
      }
      return ok(ErrorCode.Success, {
        ...base,
        rebaseClean: new FlagVo(rebaseClean),
        conflictedFiles: conflicted.map((f) => new TextVo(f)),
        baseSha,
        expectedRemote,
        contextJson: new TextVo(contextJson),
        ...(readOnly ? this.support.keysOf(ctx) : {}),
      });
    } catch (err) {
      this.support.abortRebase(ctx);
      return this.support.hold(
        ctx,
        this.support.withDirectError(
          base,
          err instanceof Error ? err.message : String(err),
        ),
        readOnly,
        this.escalate,
        { directMergeError: new TextVo(directMergeError) },
      );
    }
  }

  async finishPrepared(
    ctx: PromoteReleaseContextDto,
    prep: LogicResult<PromoteReleasePrepareDto>,
    stages: PromoteReleaseFinishStages,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const prepared = prep.success ? prep.data : undefined;
    if (!prepared) return fail(ErrorCode.InternalError, "prepare failed.");
    if (
      !prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.Ready) &&
      prepared.result
    )
      return ok(ErrorCode.Success, prepared.result);
    const escalated = ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.EscalatedWait,
      rebased: new FlagVo(false),
      explicitlyClosedIssue: new FlagVo(false),
      advancedParent: new FlagVo(false),
    });
    const thought = await stages.think(ctx, prepared);
    if (!thought.success) return escalated;
    const applied = await stages.apply(ctx, prepared, thought.data ?? null);
    return applied.success ? applied : escalated;
  }

  async prepare(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    const isManualMerged = this.support.isMergedNonDefaultBranchPr(ctx);
    if (isManualMerged) {
      return this.support.terminal(
        {
          outcome: PromoteReleaseOutcomeVo.Merged,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        },
        {
          outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
          result: null,
          ...this.support.keysOf(ctx),
        },
      );
    }
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      prNum = pr.pullRequestNumber;
    const promo = this.releasePromotionLogic.evaluateReleasePromotion({
      issueNumber:
        linkedIssue?.issueNumber ?? new IssueNumber(prNum.getValue()),
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      aiLabel: config.aiLabel,
      headCiState: ctx.headCiState ?? null,
      headBranch: pr.headBranch,
      tagPattern: config.branches?.tag,
      isProjectIntegrationPr: new FlagVo(
        this.support.isProjectIntegrationPr(ctx),
      ),
      isDraft: pr.draft,
      locale,
    });
    if (!promo.shouldPromote.getValue()) {
      const deferPendingCi =
          ctx.headCiState?.getValue() === "pending" &&
          promo.reason.getValue() !== "Skipped.",
        routeToApply = promo.escalateToWait.getValue() || deferPendingCi;
      return this.support.terminal(
        {
          outcome: routeToApply
            ? PromoteReleaseOutcomeVo.EscalatedWait
            : PromoteReleaseOutcomeVo.Skipped,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        },
        {
          ...this.support.keysOf(ctx),
          escalationReason: routeToApply ? promo.reason : null,
        },
      );
    }
    return this.prepareEligible(ctx, {}, true);
  }
}
