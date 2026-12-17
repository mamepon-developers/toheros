import { inject, injectable, optional } from "inversify";
import {
  formatAgentExecutionFailureComment,
  formatUnmetAcceptanceComment,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementStageContextDto,
  ImplementThinkOutputDto,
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
} from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  GitAuthorVo,
  ImplementOutcomeVo,
  ImplementPrepareOutcomeVo,
  ItemStateVo,
  type KanbanStatus,
  TextVo,
  ThinkResultStatusVo,
  TrackerScopeVo,
  TransitionEventVo,
  TransitionGuardIdVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IImplementApplySupport } from "../interfaces/IImplementApplySupport.ts";
import type {
  IImplementApplyHandler,
  ImplementContextDto,
} from "../interfaces/IImplementHandler.ts";
import {
  configuredBoardOption,
  resolveUpwardRiskUpdate,
} from "./configuredBoardOption.ts";
import { ImplementApplySupport } from "./ImplementApplySupport.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

const VALID_WAIT_REASONS: ReadonlySet<string> = new Set(
  Object.values(WaitReasonCategory),
);

const resolveWaitReason = (
  raw: TextVo | null | undefined,
  fallback: WaitReasonCategory,
): WaitReasonCategory => {
  const val = raw?.getValue();
  return val && VALID_WAIT_REASONS.has(val)
    ? (val as WaitReasonCategory)
    : fallback;
};

@injectable()
export class ImplementApplyHandler implements IImplementApplyHandler {
  private readonly support: IImplementApplySupport;

  constructor(
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.PatchVerificationLogic)
    private readonly patchVerifier: IPatchVerificationLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.GitPublisher) private readonly publisher: IGitPublisher,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.RiskLogic)
    private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.ImplementApplySupport)
    @optional()
    support?: IImplementApplySupport,
  ) {
    // 個別バインドのみのコンテナ（手動構成）でも動くよう、未バインド時は既定実装を組み立てる。
    this.support =
      support ??
      new ImplementApplySupport(
        prMergeLogic,
        issuePresenter,
        prPresenter,
        stateTransition,
      );
  }

  private targetStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveTargetStatus("implementer");
  }

  private failureStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveFailureStatus("implementer");
  }

  private inProgressStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveInProgressStatus("implementer");
  }

  private staleResult(): LogicResult<ImplementResultDto> {
    return ok(ErrorCode.Success, {
      outcome: ImplementOutcomeVo.SkippedStaleState,
      pullRequestNumber: null,
      workingBranch: null,
      baseBranch: null,
    });
  }

  async escalateWait(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      repo = issue.repository,
      num = issue.issueNumber,
      ticketScope = TrackerScopeVo.fromRepository(repo);
    if ((await this.support.inspectLatestState(ctx, false)).stale)
      return this.staleResult();
    await this.support.releaseAutoGate(ctx, prepared);
    await this.kanbanPresenter.syncIssueLabels({
      repository: repo,
      trackerScope: ticketScope,
      issueNumber: num,
      ...configuredBoardOption(config.board),
      status: prepared.escalationStatus ?? this.failureStatus(),
    });
    await this.issuePresenter.postWaitComment(
      repo,
      num,
      prepared.escalationReason?.getValue() ?? "",
      locale,
      resolveWaitReason(
        prepared.escalationWaitReason,
        WaitReasonCategory.GateRejected,
      ),
      config.aiLabel,
      ticketScope,
    );
    return ok(ErrorCode.Success, {
      outcome: ImplementOutcomeVo.EscalatedWait,
      pullRequestNumber: null,
      workingBranch: null,
      baseBranch: null,
    });
  }

  async apply(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber,
      ticketScope = TrackerScopeVo.fromRepository(repo),
      cwd = optStr(ctx.cwd),
      runUrl = optStr(ctx.runUrl),
      repoRoot = optStr(ctx.repoRoot);
    if (prepared.outcome.equals(ImplementPrepareOutcomeVo.EscalatedWait))
      return this.escalateWait(ctx, prepared);
    let createdPrNumber: number | null = null,
      prFailureNotice: string | null = null;
    const retreatWait = async (extra = "") => {
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: num,
          ...configuredBoardOption(config.board),
          status: this.failureStatus(),
        })
        .catch(() => {});
      await this.issuePresenter
        .postWaitComment(
          repo,
          num,
          `${m.implementErrorWaitReason(m.runLogSuffix(runUrl))}${extra}`,
          locale,
          WaitReasonCategory.ExecutionError,
          config.aiLabel,
        )
        .catch(() => {});
    };
    try {
      const latestCheck = await this.support.inspectLatestState(ctx, true);
      if (latestCheck.stale) return this.staleResult();
      if (
        thought.artifact.changedFiles.length === 0 &&
        thought.artifact.patch.getValue() === ""
      )
        return this.staleResult();
      if (!prepared.workingBranch || !prepared.baseBranch || !prepared.baseSha)
        throw new Error("prepare result is incomplete.");
      const verified = this.patchVerifier.verify({
        expectedBaseSha: prepared.baseSha,
        artifact: thought.artifact,
        thinkResult: thought.thinkResult,
        guardrails: config.guardrails,
      });
      if (!verified.success) {
        const reason = verified.message ?? "Patch verification failed.";
        await this.support.releaseAutoGate(ctx, prepared, reason);
        await retreatWait(`\n\n${reason}`);
        return fail(verified.code, reason);
      }
      const currentIssueBodyStr = prepared.currentIssueBody.getValue(),
        workingBody = this.issuePresenter.applyVerifiedChecklist(
          currentIssueBodyStr,
          (thought.verifiedChecklistIndices ?? []).map((n) => n.getValue()),
        ),
        unmet = (thought.unmetRequiredIndices ?? []).map((n) => n.getValue()),
        acceptanceUnmet =
          unmet.length > 0 ||
          Boolean(
            verified.data?.thinkResult.status.equals(ThinkResultStatusVo.Wait),
          );
      const workingBranch = prepared.workingBranch,
        baseBranch = prepared.baseBranch,
        isProjectBranch = prepared.isProjectBranch.getValue(),
        resume = prepared.resume;
      if (!resume && this.git.checkoutCommit) {
        this.git.fetchBase(baseBranch, { cwd });
        this.git.checkoutCommit(prepared.baseSha, workingBranch, {
          cwd,
        });
      } else {
        this.git.checkoutBranch(
          baseBranch,
          workingBranch,
          resume ? "work" : "base",
          { cwd },
        );
      }
      const commitSha = this.publisher.applyVerified(
        thought.artifact,
        thought.artifact.baseSha,
        {
          cwd,
          author: ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT,
          message: resume
            ? `fix: address review feedback on #${resume.pullRequestNumber.getValue()} (resumed from Wait)`
            : `feat: implement #${num.getValue()} (${issue.title.getValue()})`,
        },
      );
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        this.git.changedFiles(baseBranch, { cwd }).join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
        );
      if (resume)
        await this.prPresenter
          .clearAutoReleaseGateLabels(repo, resume.pullRequestNumber)
          .catch(() => {});
      try {
        this.publisher.push(workingBranch, prepared.expectedRemote, {
          cwd,
          expectNewBranch: !resume && prepared.expectedRemote === null,
        });
      } catch (pushErr) {
        // lease 不一致（他者による更新）は現在状態を維持して非破壊終了する。
        if (/stale info|force-with-lease|\[rejected\]/i.test(String(pushErr)))
          return this.staleResult();
        throw pushErr;
      }
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        trackerScope: ticketScope,
        issueNumber: num,
        status: this.inProgressStatus(),
      });
      const agentFailedMsg = thought.agentErrorMessage?.getValue() || null,
        gateFailedMsg = thought.qualityGateErrorMessage?.getValue() || null,
        agentFailed = Boolean(agentFailedMsg),
        gateFailed =
          Boolean(gateFailedMsg) ||
          (!agentFailed &&
            Boolean(
              verified.data?.thinkResult.status.equals(
                ThinkResultStatusVo.Failed,
              ),
            )),
        hasFailure = agentFailed || gateFailed || acceptanceUnmet;
      if (resume && !hasFailure)
        await this.support.postRevisionFeedback({
          ctx,
          resume,
          thought,
          commitSha,
          changedFiles:
            verified.data?.changedFiles.map((f) => f.getValue()) ?? [],
        });
      const rendered = this.prPresenter.renderIssuePr({
        issueNumber: num,
        issueTitle: issue.title,
        headBranch: workingBranch,
        baseBranch,
        parentProjectIssueNumber: isProjectBranch
          ? ctx.parentIssueNumber
          : null,
        template: config.pullRequest.issue,
        ...(repoRoot ? { repoRoot: new TextVo(repoRoot) } : {}),
        locale: config.locale,
        issueKeyPrefix: config.issueKeyPrefix,
      });
      const prRes = await this.prPresenter.createOrUpdatePullRequest(repo, {
          headBranch: workingBranch,
          baseBranch,
          title: rendered.title,
          body: rendered.body,
        }),
        pr = prRes.pullRequest;
      if (!pr) throw new Error("Pull request was not returned.");
      const prUrl = pr.htmlUrl.getValue();
      createdPrNumber = pr.pullRequestNumber.getValue();
      await this.prPresenter.addLabels(repo, pr.pullRequestNumber, [
        config.aiLabel,
      ]);
      // Issue の version:* ラベルを PR へ引き継ぐ（未指定は minor）。
      if (
        this.versionLogic &&
        typeof this.prPresenter.syncVersionLabel === "function"
      )
        await this.prPresenter
          .syncVersionLabel(
            repo,
            pr.pullRequestNumber,
            this.versionLogic.resolveVersionBumpFromLabels(issue.labels),
          )
          .catch(() => {});
      if (hasFailure) {
        if (workingBody !== currentIssueBodyStr) {
          await this.issuePresenter
            .updateIssueBody(repo, num, workingBody)
            .catch(() => {});
        }
        const failure = this.support.buildFailureNotice({
          agentFailedMsg,
          gateFailedMsg,
          agentFailed,
          gateFailed,
          acceptanceUnmet,
          unmet,
          currentIssueBody: currentIssueBodyStr,
          thinkResult: thought.thinkResult,
          locale: config.locale,
        });
        prFailureNotice = failure.notice;
        await this.prPresenter
          .postComment(repo, pr.pullRequestNumber, prFailureNotice)
          .catch(() => {});
        throw new Error(failure.thrownMessage);
      }
      const resumeLogin = resume?.targetReview.user?.login?.getValue();
      const reviewers = [
        ...(resumeLogin ? [resumeLogin] : []),
        ...config.reviewers.map((r) => r.getValue()),
      ].filter(Boolean);
      if (reviewers.length > 0)
        await this.prPresenter.requestReviewers(
          repo,
          pr.pullRequestNumber,
          reviewers,
        );
      const nextBody = this.issuePresenter.upsertPullRequestSection(
        workingBody,
        prUrl,
        rendered.title.getValue(),
        pr.pullRequestNumber.getValue(),
      );
      if (nextBody !== currentIssueBodyStr)
        await this.issuePresenter.updateIssueBody(
          repo,
          num,
          nextBody,
          ticketScope,
        );
      if (isProjectBranch && ctx.parentIssueNumber)
        await this.issuePresenter
          .linkChildPullRequestToParent(
            repo,
            ctx.parentIssueNumber,
            num,
            prUrl,
            rendered.title.getValue(),
            pr.pullRequestNumber.getValue(),
            ticketScope,
          )
          .catch(() => {});
      const elevation = resolveUpwardRiskUpdate({
        riskLogic: this.riskLogic,
        currentLabels: latestCheck.latestLabels,
        decidedImpact: prepared.decidedImpact,
        decidedSeverity: prepared.decidedSeverity,
        reason: prepared.decidedRiskReason,
        candidatePaths: prepared.decidedCandidatePaths,
        locale,
      });
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        trackerScope: ticketScope,
        issueNumber: num,
        ...configuredBoardOption(config.board),
        status: this.targetStatus(),
        ...(elevation.impact ? { impact: elevation.impact } : {}),
        ...(elevation.severity ? { severity: elevation.severity } : {}),
      });
      if (elevation.elevated && elevation.comment) {
        await this.issuePresenter.postComment(
          repo,
          num,
          elevation.comment,
          ticketScope,
        );
      }
      return ok(ErrorCode.Success, {
        outcome: ImplementOutcomeVo.Implemented,
        pullRequestNumber: pr.pullRequestNumber,
        workingBranch,
        baseBranch,
        resumedFromWait: new FlagVo(Boolean(resume)),
        commitSha,
      });
    } catch (err) {
      const protectedReason = extractProtectedPathFailureReason(err);
      if (protectedReason !== null)
        await this.support.releaseAutoGate(ctx, prepared, protectedReason);
      const suffix =
        createdPrNumber !== null && prFailureNotice !== null
          ? `\n\nPR: #${createdPrNumber}\n\n${prFailureNotice}`
          : protectedReason !== null
            ? `\n\n${protectedReason}`
            : "";
      await retreatWait(suffix);
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async failThink(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<ImplementResultDto>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber,
      runUrl = optStr(ctx.runUrl);
    await this.support.releaseAutoGate(ctx, prepared);
    await this.kanbanPresenter
      .syncIssueLabels({
        repository: repo,
        issueNumber: num,
        ...configuredBoardOption(config.board),
        status: this.failureStatus(),
      })
      .catch(() => {});
    await this.issuePresenter
      .postWaitComment(
        repo,
        num,
        m.implementErrorWaitReason(m.runLogSuffix(runUrl)),
        locale,
        WaitReasonCategory.ExecutionError,
        config.aiLabel,
      )
      .catch(() => {});
    return fail(ErrorCode.ExternalServiceError, reason);
  }
}
