import { inject, injectable, optional } from "inversify";
import {
  formatUnmetAcceptanceComment,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  PatchArtifactDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  extractUnsatisfiedAcceptanceCriteria,
  type IShellExecutor,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  type CommitSha,
  FlagVo,
  IssueNumber,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  TextVo,
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAgentConfigGuardLogic } from "../../logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IReleasePromotionLogic } from "../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IPromoteReleaseApplyHandler,
  PromoteReleasePublisher,
} from "../interfaces/IPromoteReleaseApplyHandler.ts";
import type { IPromoteReleaseEffects } from "../interfaces/IPromoteReleaseEffects.ts";
import type {
  AnyPromoteContext,
  IPromoteReleaseSupport,
} from "../interfaces/IPromoteReleaseSupport.ts";
import type { IPromoteReleaseThinkHandler } from "../interfaces/IPromoteReleaseThinkHandler.ts";
import { resolveAgentConfigGuardLogic } from "./agentConfigWorkspaceGuard.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

/** PromoteReleaseHandler の apply 段階（直接マージ・Wait 退避・リベース済みパッチ検証と反映）。 */
@injectable()
export class PromoteReleaseApplyHandler implements IPromoteReleaseApplyHandler {
  private readonly agentConfigGuard: IAgentConfigGuardLogic =
    resolveAgentConfigGuardLogic();

  constructor(
    @inject(DI_TYPES.ReleasePromotionLogic)
    private readonly releasePromotionLogic: IReleasePromotionLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly workspace: IGitWorkspace,
    @inject(DI_TYPES.GitPublisher)
    @optional()
    private readonly publisher: PromoteReleasePublisher | undefined,
    @inject(DI_TYPES.PatchVerificationLogic)
    @optional()
    private readonly patchVerifier: IPatchVerificationLogic | undefined,
    @inject(DI_TYPES.PromoteReleaseSupport)
    private readonly support: IPromoteReleaseSupport,
    @inject(DI_TYPES.PromoteReleaseEffects)
    private readonly effects: IPromoteReleaseEffects,
    @inject(DI_TYPES.PromoteReleaseThinkHandler)
    private readonly thinkHandler: IPromoteReleaseThinkHandler,
  ) {}

  private readonly escalate = (
    ctx: AnyPromoteContext,
    reason: string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> =>
    this.effects.escalateWait(ctx, reason);

  /** ready_direct: 再読込 → 承認 commitId = head.sha 検証 → expectedHeadSha 付き squashMerge。 */
  private async applyDirect(
    ctx: AnyPromoteContext,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, config } = ctx,
      m = getMessages(config.locale.getValue()),
      latest = await this.thinkHandler.reloadLatest(ctx),
      isManualMerged = this.support.isMergedNonDefaultBranchPr(ctx, latest);
    if (isManualMerged) {
      return this.effects.finalizeMerged(
        {
          ...ctx,
          linkedIssue: latest?.linkedIssue ?? ctx.linkedIssue,
        },
        false,
      );
    }
    if (this.thinkHandler.isStale(latest))
      return this.thinkHandler.staleResult(ctx);
    const isProjectIntegration = this.support.isProjectIntegrationPr(ctx),
      effectiveLinked = latest?.linkedIssue ?? ctx.linkedIssue,
      linkedBody =
        typeof effectiveLinked?.body?.getValue === "function"
          ? effectiveLinked.body.getValue()
          : typeof (effectiveLinked as { body?: unknown } | null)?.body ===
              "string"
            ? String((effectiveLinked as { body?: unknown }).body)
            : "",
      unsatisfied =
        !isProjectIntegration && linkedBody
          ? extractUnsatisfiedAcceptanceCriteria(linkedBody)
          : [];
    if (unsatisfied.length > 0) {
      return this.effects.escalateWait(
        { ...ctx, linkedIssue: effectiveLinked },
        formatUnmetAcceptanceComment(
          unsatisfied.map((i) => i.index.getValue()),
          unsatisfied.map((i) => i.text.getValue()),
          ctx.config.locale,
        ),
      );
    }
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
    const isProjectIntegration = this.support.isProjectIntegrationPr(ctx),
      effectiveLinked = latest?.linkedIssue ?? ctx.linkedIssue,
      linkedBody =
        typeof effectiveLinked?.body?.getValue === "function"
          ? effectiveLinked.body.getValue()
          : typeof (effectiveLinked as { body?: unknown } | null)?.body ===
              "string"
            ? String((effectiveLinked as { body?: unknown }).body)
            : "",
      unsatisfied =
        !isProjectIntegration && linkedBody
          ? extractUnsatisfiedAcceptanceCriteria(linkedBody)
          : [];
    if (unsatisfied.length > 0) {
      return this.effects.escalateWait(
        { ...ctx, linkedIssue: effectiveLinked },
        formatUnmetAcceptanceComment(
          unsatisfied.map((i) => i.index.getValue()),
          unsatisfied.map((i) => i.text.getValue()),
          ctx.config.locale,
        ),
      );
    }
    const initialPromo = this.releasePromotionLogic.evaluateReleasePromotion({
      issueNumber:
        ctx.linkedIssue?.issueNumber ??
        new IssueNumber(ctx.pullRequest.pullRequestNumber.getValue()),
      prState: ctx.prState,
      prLabels: ctx.pullRequest.labels,
      linkedIssueLabels: ctx.linkedIssue?.labels,
      aiLabel: ctx.config.aiLabel,
      headCiState: ctx.headCiState ?? null,
      headBranch: ctx.pullRequest.headBranch,
      tagPattern: ctx.config.branches?.tag,
      isProjectIntegrationPr: new FlagVo(isProjectIntegration),
      locale: ctx.config.locale.getValue(),
    });
    // prepare 時点で既に昇格条件を満たしていた場合（競合解消不可・autoRebase 無効等での hold）は直接マージへバイパスしない。
    if (
      !initialPromo.shouldPromote.getValue() &&
      (latest?.prLabels !== undefined ||
        latest?.headCiState !== undefined ||
        ctx.headCiState !== undefined)
    ) {
      const effectiveLabels = latest?.prLabels ?? ctx.pullRequest.labels,
        linked = latest?.linkedIssue ?? ctx.linkedIssue,
        effectiveCiState =
          latest?.headCiState !== undefined
            ? latest.headCiState
            : (ctx.headCiState ?? null),
        promo = this.releasePromotionLogic.evaluateReleasePromotion({
          issueNumber:
            linked?.issueNumber ??
            new IssueNumber(ctx.pullRequest.pullRequestNumber.getValue()),
          prState: latest?.prState ?? ctx.prState,
          prLabels: effectiveLabels,
          linkedIssueLabels: linked?.labels,
          aiLabel: ctx.config.aiLabel,
          headCiState: effectiveCiState,
          headBranch: ctx.pullRequest.headBranch,
          tagPattern: ctx.config.branches?.tag,
          isProjectIntegrationPr: new FlagVo(isProjectIntegration),
          locale: ctx.config.locale.getValue(),
        });
      if (promo.shouldPromote.getValue()) {
        return this.applyDirect({
          ...ctx,
          pullRequest: { ...ctx.pullRequest, labels: effectiveLabels },
        });
      }
      if (!promo.escalateToWait.getValue()) {
        const locale = ctx.config.locale.getValue(),
          m = getMessages(locale),
          holdBody = m.promoteHoldWaitReason(
            ctx.pullRequest.pullRequestNumber.getValue(),
            promo.reason.getValue() || reason,
            m.runLogSuffix(optStr(ctx.runUrl)),
          );
        if (linked) {
          await this.issuePresenter.postComment(
            ctx.pullRequest.repository,
            linked.issueNumber,
            holdBody,
          );
        }
        return ok(ErrorCode.Success, {
          outcome: PromoteReleaseOutcomeVo.Skipped,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        });
      }
      return this.effects.escalateWait(ctx, promo.reason.getValue() || reason);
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
      if (!this.publisher)
        throw new AppError(
          ErrorCode.InternalError,
          "IGitPublisher is not available.",
        );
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
      const agentErrMsg =
        "agentErrorMessage" in ctx
          ? ctx.agentErrorMessage?.getValue()
          : undefined;
      if (agentErrMsg)
        throw new AppError(ErrorCode.ValidationError, agentErrMsg);
      if (!patch || !prepared.baseSha)
        throw new AppError(
          ErrorCode.ValidationError,
          "Rebased patch artifact is missing.",
        );
      if (this.patchVerifier && ctx.thinkResult) {
        const verified = this.patchVerifier.verify({
          expectedBaseSha: prepared.baseSha,
          artifact: patch,
          thinkResult: ctx.thinkResult,
          guardrails: config.guardrails,
          enforceAgentConfigGlobs: !rebaseClean,
        });
        if (!verified.success)
          throw new AppError(
            verified.code,
            verified.message ?? "Patch verification failed.",
          );
        if (
          !verified.data?.thinkResult.status.equals(ThinkResultStatusVo.Success)
        )
          throw new AppError(
            ErrorCode.ValidationError,
            "Think stage did not complete with success status.",
          );
      }
      if (!rebaseClean) {
        const blockedAgentPaths = this.agentConfigGuard.findAgentConfigPaths([
          ...patch.changedFiles.map((f) => f.getValue()),
          ...this.agentConfigGuard.extractDiffPaths(patch.patch.getValue()),
        ]);
        if (blockedAgentPaths.length > 0) {
          throw new AppError(
            ErrorCode.ValidationError,
            `Refusing to push changes to protected paths: ${blockedAgentPaths.join(", ")}`,
          );
        }
      }
      this.workspace.fetchBase(pr.baseBranch, { cwd });
      this.workspace.checkoutCommit(prepared.baseSha, pr.headBranch, {
        cwd,
      });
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
        throw new AppError(
          ErrorCode.ValidationError,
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
