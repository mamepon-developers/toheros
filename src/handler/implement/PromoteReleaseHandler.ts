import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type MergeEligibleOptionsDto,
  type PatchArtifactDto,
  type PromoteReleaseLatestStateDto,
  type PromoteReleasePrepareDto,
  type PromoteReleaseResultDto,
  type PromoteReleaseStageContextDto,
  serializePatchArtifact,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import {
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
  GitAuthorVo,
  IssueNumber,
  ItemStateVo,
  MergeConflictActionVo,
  PositiveIntVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  stringifyWithVo,
  TemplateVariablesVo,
  TextVo,
  ThinkResultStatusVo,
  TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../../repository/interfaces/IOidcAuthProvider.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IPromoteReleaseEffects } from "../interfaces/IPromoteReleaseEffects.ts";
import type {
  IPromoteReleaseHandler,
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../interfaces/IPromoteReleaseHandler.ts";
import type { IPromoteReleasePrepareHandler } from "../interfaces/IPromoteReleasePrepareHandler.ts";
import type {
  AnyPromoteContext,
  IPromoteReleaseSupport,
} from "../interfaces/IPromoteReleaseSupport.ts";
import type { IPromoteReleaseThinkHandler } from "../interfaces/IPromoteReleaseThinkHandler.ts";
import { PromoteReleaseEffects } from "./PromoteReleaseEffects.ts";
import { PromoteReleasePrepareHandler } from "./PromoteReleasePrepareHandler.ts";
import { PromoteReleaseSupport } from "./PromoteReleaseSupport.ts";
import { PromoteReleaseThinkHandler } from "./PromoteReleaseThinkHandler.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

@injectable()
export class PromoteReleaseHandler implements IPromoteReleaseHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.OidcAuthProvider)
    oidcAuth: IOidcAuthProvider,
    @inject(DI_TYPES.ClaudeRepository)
    claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly workspace: IGitWorkspace,
    @inject(DI_TYPES.GitPublisher)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    private readonly publisher: IGitPublisher | undefined,
    @inject(DI_TYPES.PatchVerificationLogic)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    private readonly patchVerifier: IPatchVerificationLogic | undefined,
    @inject(DI_TYPES.VersionLogic)
    versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.BranchLogic)
    branchLogic: IBranchLogic,
    @inject(DI_TYPES.PromoteReleaseSupport)
    @optional()
    support?: IPromoteReleaseSupport,
    @inject(DI_TYPES.PromoteReleaseEffects)
    @optional()
    effects?: IPromoteReleaseEffects,
    @inject(DI_TYPES.PromoteReleasePrepareHandler)
    @optional()
    prepareHandler?: IPromoteReleasePrepareHandler,
    @inject(DI_TYPES.PromoteReleaseThinkHandler)
    @optional()
    thinkHandler?: IPromoteReleaseThinkHandler,
  ) {
    // 未注入（直接 new）の場合は自身の依存から共通ヘルパーを組み立てる。
    this.support =
      support ?? new PromoteReleaseSupport(shell, stateTransition, branchLogic);
    this.effects =
      effects ??
      new PromoteReleaseEffects(
        prMergeLogic,
        issuePresenter,
        prPresenter,
        kanbanPresenter,
        versionLogic,
        this.support,
      );
    this.prepareHandler =
      prepareHandler ??
      new PromoteReleasePrepareHandler(
        prMergeLogic,
        oidcAuth,
        prPresenter,
        shell,
        workspace,
        this.support,
        this.effects,
      );
    this.thinkHandler =
      thinkHandler ??
      new PromoteReleaseThinkHandler(
        configLogic,
        prMergeLogic,
        claudeRepo,
        issuePresenter,
        shell,
        workspace,
        stateTransition,
        this.support,
        this.effects,
      );
  }

  private readonly prepareHandler: IPromoteReleasePrepareHandler;
  private readonly thinkHandler: IPromoteReleaseThinkHandler;

  async prepare(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    return this.prepareHandler.prepare(ctx);
  }

  private readonly support: IPromoteReleaseSupport;
  private readonly effects: IPromoteReleaseEffects;

  private readonly escalate = (
    ctx: AnyPromoteContext,
    reason: string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> =>
    this.effects.escalateWait(ctx, reason);

  /**
   * 昇格可否判定済みの PR をマージして Release へ進める（人間 Approve 経路と Gate 3 自動マージで共有）。
   */
  async mergeEligible(
    ctx: PromoteReleaseContextDto,
    opts: MergeEligibleOptionsDto = {},
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    return this.prepareHandler.finishPrepared(
      ctx,
      await this.prepareHandler.prepareEligible(ctx, opts),
      {
        think: (c, prepared) => this.think(c, prepared),
        apply: (c, prepared, patch) => this.apply(c, prepared, patch),
      },
    );
  }

  /** 競合ファイルの解消のみ Claude で行いパッチ化する（think 段階は PromoteReleaseThinkHandler へ委譲）。 */
  async think(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>> {
    return this.thinkHandler.think(ctx, prepared);
  }

  /** ready_direct: 再読込 → 承認 commitId = head.sha 検証 → expectedHeadSha 付き squashMerge。 */
  private async applyDirect(
    ctx: AnyPromoteContext,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, config } = ctx,
      m = getMessages(config.locale.getValue()),
      latest = await this.thinkHandler.reloadLatest(ctx);
    if (this.support.isMergedProjectIntegrationOnTag(ctx, latest)) {
      await this.effects.upsertReleaseCandidatePr(ctx, {
        closesLinkedIssue: true,
      });
      return ok(ErrorCode.Success, {
        outcome: PromoteReleaseOutcomeVo.Merged,
        rebased: new FlagVo(false),
        explicitlyClosedIssue: new FlagVo(false),
        advancedParent: new FlagVo(false),
        parentIssueNumber: null,
      });
    }
    if (this.thinkHandler.isStale(latest))
      return this.thinkHandler.staleResult(ctx);
    let expectedHeadSha: CommitSha | undefined;
    if (latest) {
      const approved = latest.approvedCommitId;
      if (!approved) return this.thinkHandler.staleResult(ctx);
      if (!latest.headSha || !approved.equals(latest.headSha))
        return this.thinkHandler.skipApprovedShaMismatch(ctx, approved);
      expectedHeadSha = approved;
    }
    try {
      await this.prPresenter.squashMerge(
        pr.repository,
        pr.pullRequestNumber,
        undefined,
        expectedHeadSha,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (expectedHeadSha && /409|sha|head branch was modified/i.test(msg))
        return this.thinkHandler.staleResult(ctx);
      if (!ctx.linkedIssue) return fail(ErrorCode.ExternalServiceError, msg);
      await this.effects.escalateWait(
        ctx,
        `${m.promoteDirectMergeFailedNoRebaseReason} (${msg})`,
      );
      return fail(ErrorCode.ExternalServiceError, msg);
    }
    return this.effects.finalizeMerged(ctx, false);
  }

  /** prepare が escalate_wait を返した場合に、最新状態を再確認したうえで Wait 退避する（待機中に Gate 2 が合格済みの場合は直接マージへ進む）。 */
  private async applyEscalation(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const reason = prepared.escalationReason?.getValue();
    if (!reason) return this.resultOrFail(prepared);
    const latest = await this.thinkHandler.reloadLatest(ctx);
    if (this.thinkHandler.isStale(latest))
      return this.thinkHandler.staleResult(ctx);
    if (latest?.prLabels) {
      const linked = latest.linkedIssue ?? ctx.linkedIssue,
        promo = this.prMergeLogic.evaluateReleasePromotion({
          issueNumber:
            linked?.issueNumber ??
            new IssueNumber(ctx.pullRequest.pullRequestNumber.getValue()),
          prState: latest.prState,
          prLabels: latest.prLabels,
          linkedIssueLabels: linked?.labels,
          aiLabel: ctx.config.aiLabel,
          locale: ctx.config.locale.getValue(),
        });
      if (promo.shouldPromote.getValue()) {
        return this.applyDirect(ctx);
      }
    }
    return this.effects.escalateWait(ctx, reason);
  }

  private resultOrFail(
    prepared: PromoteReleasePrepareDto,
  ): LogicResult<PromoteReleaseResultDto> {
    return prepared.result
      ? ok(ErrorCode.Success, prepared.result)
      : fail(ErrorCode.ValidationError, "prepare is not ready.");
  }

  /** 検証（パッチ適用検証・品質ゲート・guardrails）に通った場合のみ push / merge する。 */
  async apply(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    if (prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.ReadyDirect))
      return this.applyDirect(ctx);
    if (prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.EscalatedWait))
      return this.applyEscalation(ctx, prepared);
    if (
      !prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.Ready) ||
      !prepared.expectedRemote
    )
      return this.resultOrFail(prepared);
    const { pullRequest: pr, linkedIssue, config } = ctx,
      m = getMessages(config.locale.getValue()),
      baseRef = pr.baseBranch.getValue(),
      cwd = optStr(ctx.cwd),
      artifactDir = optStr(ctx.artifactDir),
      rebaseClean = prepared.rebaseClean.getValue();
    // Apply は書き込みトークンを持つため、リポジトリコードを実行しうる非 artifact 経路は非破壊で拒否する。
    if (!artifactDir)
      return fail(
        ErrorCode.ValidationError,
        "apply requires a verified patch artifact; non-artifact apply is rejected.",
      );
    try {
      if (!this.publisher) throw new Error("IGitPublisher is not available.");
      const latest = await this.thinkHandler.reloadLatest(ctx);
      if (this.thinkHandler.isStale(latest))
        return this.thinkHandler.staleResult(ctx);
      if (latest) {
        if (latest.headSha && !latest.headSha.equals(prepared.expectedRemote))
          return this.thinkHandler.staleResult(ctx);
        // 承認対象コミットと prepare 時点の PR ヘッドが一致しなければ自動マージを見送る。
        if (!latest.approvedCommitId?.equals(prepared.expectedRemote))
          return this.thinkHandler.skipApprovedShaMismatch(
            ctx,
            latest.approvedCommitId,
          );
      }
      const author = this.support.commitAuthorOf(ctx);
      this.support.abortRebase(ctx);
      this.shell.run(
        `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())}`,
        { cwd },
      );
      if (!patch || !prepared.baseSha)
        throw new Error("Rebased patch artifact is missing.");
      if (this.patchVerifier && ctx.thinkResult) {
        const verified = this.patchVerifier.verify({
          expectedBaseSha: prepared.baseSha,
          artifact: patch,
          thinkResult: ctx.thinkResult,
          guardrails: config.guardrails,
        });
        if (!verified.success)
          throw new Error(verified.message ?? "Patch verification failed.");
        if (
          !verified.data?.thinkResult.status.equals(ThinkResultStatusVo.Success)
        )
          throw new Error("Think stage did not complete with success status.");
      }
      this.workspace.fetchBase(pr.baseBranch, { cwd });
      if (this.workspace.checkoutCommit) {
        this.workspace.checkoutCommit(prepared.baseSha, pr.headBranch, {
          cwd,
        });
      } else {
        this.workspace.checkoutBranch(pr.baseBranch, pr.headBranch, "base", {
          cwd,
        });
      }
      this.publisher.applyVerified(patch, prepared.baseSha, {
        cwd,
        author,
        message: rebaseClean
          ? `chore: rebase #${pr.pullRequestNumber.getValue()} onto ${baseRef}`
          : `fix: resolve merge conflicts with ${baseRef} on #${pr.pullRequestNumber.getValue()}`,
      });
      const gr = this.diffGuardrailLogic.evaluate({
        numstatOutput: this.workspace.numstatAgainst(pr.baseBranch, {
          cwd,
        }),
        rawDiffOutput: this.workspace.diffAgainst(
          pr.baseBranch,
          Number.POSITIVE_INFINITY,
          { cwd },
        ),
        guardrails: config.guardrails,
      });
      if (!gr.passed.getValue())
        throw new Error(
          `Post-rebase diff violated guardrails: ${gr.violations.map((v) => v.getValue()).join("; ")}`,
        );
      try {
        this.publisher.push(pr.headBranch, prepared.expectedRemote, { cwd });
      } catch (pushErr) {
        // lease 不一致（他者による更新）は現在状態を維持して非破壊終了する。
        if (/stale info|force-with-lease|\[rejected\]/i.test(String(pushErr)))
          return this.thinkHandler.staleResult(ctx);
        throw pushErr;
      }
      const newHeadSha = this.workspace.headSha({ cwd });
      await this.prPresenter.squashMerge(
        pr.repository,
        pr.pullRequestNumber,
        undefined,
        newHeadSha,
      );
      if (linkedIssue)
        await this.issuePresenter.postComment(
          pr.repository,
          linkedIssue.issueNumber,
          m.promoteAutoRebaseMergedComment(
            pr.pullRequestNumber.getValue(),
            baseRef,
          ),
        );
      return this.effects.finalizeMerged(ctx, true);
    } catch (err) {
      this.support.abortRebase(ctx);
      return this.support.failWithWait(ctx, prepared, err, this.escalate);
    }
  }

  async failThink(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const msg = reason instanceof TextVo ? reason.getValue() : reason;
    return this.support.failWithWait(
      ctx,
      prepared,
      new Error(msg),
      this.escalate,
    );
  }
}
