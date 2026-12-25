import { inject, injectable, optional } from "inversify";
import { getMessages } from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementStageContextDto,
  ImplementThinkOutputDto,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { extractProtectedPathFailureReason } from "../../../core/entities/utility/index.ts";
import {
  GitAuthorVo,
  ImplementOutcomeVo,
  ImplementPrepareOutcomeVo,
  type KanbanStatus,
  TextVo,
  ThinkResultStatusVo,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAgentConfigGuardLogic } from "../../logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IProtectedPathLogic } from "../../logic/interfaces/IProtectedPathLogic.ts";
import type { IRevisionLogic } from "../../logic/interfaces/IRevisionLogic.ts";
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
import { resolveAgentConfigGuardLogic } from "./agentConfigWorkspaceGuard.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";
import {
  finalizeMetaPathDraftPullRequest,
  finalizeStandardImplementPullRequest,
  handleMetaPathPushFailure,
  handlePreCommitImplementGuards,
  ImplementApplySupport,
  performImplementEscalationWait,
} from "./ImplementApplySupport.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

@injectable()
export class ImplementApplyHandler implements IImplementApplyHandler {
  private readonly support: IImplementApplySupport;
  private readonly agentConfigGuard: IAgentConfigGuardLogic =
    resolveAgentConfigGuardLogic();

  constructor(
    @inject(DI_TYPES.ProtectedPathLogic)
    private readonly protectedPathLogic: IProtectedPathLogic,
    @inject(DI_TYPES.RevisionLogic) revisionLogic: IRevisionLogic,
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
        revisionLogic,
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
    if (!this.stateTransition)
      throw new Error("IStateTransitionLogic is required.");
    return this.stateTransition.resolveFailureStatus("implementer");
  }

  private staleResult(): LogicResult<ImplementResultDto> {
    return ok(ErrorCode.Success, {
      outcome: ImplementOutcomeVo.SkippedStaleState,
      pullRequestNumber: null,
      workingBranch: null,
      baseBranch: null,
    });
  }

  private async retreatExecutionWait(
    ctx: ImplementContextDto | ImplementStageContextDto,
    ticketScope: TrackerScopeVo,
    extra = "",
    pullRequestNumber: number | null = null,
  ): Promise<void> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale);
    await this.kanbanPresenter
      .syncIssueLabels({
        repository: issue.repository,
        trackerScope: ticketScope,
        issueNumber: issue.issueNumber,
        ...configuredBoardOption(config.board),
        status: this.failureStatus(),
      })
      .catch(() => {});
    await this.issuePresenter
      .postWaitComment(
        issue.repository,
        issue.issueNumber,
        `${m.implementErrorWaitReason(m.runLogSuffix(optStr(ctx.runUrl)))}${extra}`,
        locale,
        WaitReasonCategory.ExecutionError,
        config.aiLabel,
        ticketScope,
        pullRequestNumber !== null ? { pullRequestNumber } : undefined,
      )
      .catch(() => {});
  }

  async escalateWait(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    return performImplementEscalationWait({
      ctx,
      prepared,
      support: this.support,
      kanbanPresenter: this.kanbanPresenter,
      issuePresenter: this.issuePresenter,
      prPresenter: this.prPresenter,
      failureStatus: this.failureStatus(),
    });
  }

  async apply(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    const { issue, config } = ctx,
      repo = issue.repository,
      num = issue.issueNumber,
      ticketScope = TrackerScopeVo.fromRepository(repo),
      cwd = optStr(ctx.cwd),
      repoRoot = optStr(ctx.repoRoot);
    if (prepared.outcome.equals(ImplementPrepareOutcomeVo.EscalatedWait))
      return this.escalateWait(ctx, prepared);
    let createdPrNumber: number | null = null,
      prFailureNotice: string | null = null;
    try {
      const latestCheck = await this.support.inspectLatestState(ctx, true);
      if (latestCheck.stale) return this.staleResult();
      const emptyCheck = await handlePreCommitImplementGuards({
        ctx,
        prepared,
        thought,
        metaMatches: [],
        blockedExecPaths: [],
        secretFindings: [],
        hasFailure: false,
        support: this.support,
        kanbanPresenter: this.kanbanPresenter,
        issuePresenter: this.issuePresenter,
        prPresenter: this.prPresenter,
        failureStatus: this.failureStatus(),
        ticketScope,
        retreatExecutionWait: (extra) =>
          this.retreatExecutionWait(ctx, ticketScope, extra),
      });
      if (emptyCheck) return emptyCheck;
      if (!prepared.workingBranch || !prepared.baseBranch || !prepared.baseSha)
        throw new Error("prepare result is incomplete.");
      const verified = this.patchVerifier.verify({
        expectedBaseSha: prepared.baseSha,
        artifact: thought.artifact,
        thinkResult: thought.thinkResult,
        guardrails: config.guardrails,
        allowProtectedMetaPaths: true,
      });
      if (!verified.success) {
        const reason = verified.message ?? "Patch verification failed.";
        await this.support.releaseAutoGate(ctx, prepared, reason);
        await this.retreatExecutionWait(ctx, ticketScope, `\n\n${reason}`);
        return fail(verified.code, reason);
      }
      const metaMatches = verified.data?.metaPathMatches ?? [],
        blockedExecPaths = (verified.data?.blockedExecutionPaths ?? []).map(
          (p) => p.getValue(),
        ),
        secretFindings = verified.data?.secretFindings ?? [],
        currentIssueBodyStr = prepared.currentIssueBody.getValue(),
        workingBody = this.issuePresenter.applyVerifiedChecklist(
          currentIssueBodyStr,
          (thought.verifiedChecklistIndices ?? []).map((n) => n.getValue()),
        ),
        unmet = (thought.unmetRequiredIndices ?? []).map((n) => n.getValue()),
        acceptanceUnmet = this.support.isAcceptanceUnmet(
          unmet.length > 0 ||
            Boolean(
              verified.data?.thinkResult.status.equals(
                ThinkResultStatusVo.Wait,
              ),
            ),
        ),
        agentFailedMsg = thought.agentErrorMessage?.getValue() || null,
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
      const preCommitGuard = await handlePreCommitImplementGuards({
        ctx,
        prepared,
        thought,
        metaMatches,
        blockedExecPaths,
        secretFindings,
        hasFailure,
        support: this.support,
        kanbanPresenter: this.kanbanPresenter,
        issuePresenter: this.issuePresenter,
        prPresenter: this.prPresenter,
        failureStatus: this.failureStatus(),
        ticketScope,
        retreatExecutionWait: (extra) =>
          this.retreatExecutionWait(ctx, ticketScope, extra),
      });
      if (preCommitGuard) return preCommitGuard;
      const workingBranch = prepared.workingBranch,
        baseBranch = prepared.baseBranch,
        isProjectBranch = prepared.isProjectBranch.getValue(),
        resume = prepared.resume,
        continuingWorkBranch =
          Boolean(resume) ||
          Boolean(
            prepared.expectedRemote &&
              prepared.baseSha &&
              prepared.expectedRemote.equals(prepared.baseSha),
          );
      if (!continuingWorkBranch) {
        this.git.fetchBase(baseBranch, { cwd });
        this.git.checkoutCommit(prepared.baseSha, workingBranch, { cwd });
      } else {
        this.git.checkoutBranch(baseBranch, workingBranch, "work", { cwd });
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
      const currentDiffFiles = continuingWorkBranch
          ? this.git.changedFilesInLastCommit({ cwd })
          : this.git.changedFiles(baseBranch, { cwd }),
        verifiedMetaSet = new Set(
          metaMatches.map((m) => m.filePath.getValue()),
        ),
        unverifiedProtected = [
          ...new Set([
            ...this.protectedPathLogic
              .findProtectedPathChanges(
                currentDiffFiles.join("\n"),
                config.guardrails.protectedGlobs,
              )
              .filter(
                (p) =>
                  !verifiedMetaSet.has(p) ||
                  this.patchVerifier.isExecutionDefinitionPath(p),
              ),
            ...this.agentConfigGuard.findAgentConfigPaths(currentDiffFiles),
          ]),
        ];
      if (unverifiedProtected.length > 0)
        throw new AppError(
          ErrorCode.ValidationError,
          `Refusing to push changes to protected paths: ${unverifiedProtected.join(", ")}`,
        );
      const branchProtectedChanges =
        this.protectedPathLogic.findProtectedPathChanges(
          this.git.changedFiles(baseBranch, { cwd }).join("\n"),
          config.guardrails.protectedGlobs,
        );
      if (resume)
        await this.prPresenter
          .clearAutoReleaseGateLabels(repo, resume.pullRequestNumber)
          .catch(() => {});
      const metaEntries = metaMatches.map(
        (m) =>
          `\`${m.filePath.getValue()}\` (matches \`${m.matchedGlobs.map((g) => g.getValue()).join(", ")}\`)`,
      );
      try {
        this.publisher.push(workingBranch, prepared.expectedRemote, {
          cwd,
          expectNewBranch:
            !continuingWorkBranch && prepared.expectedRemote === null,
        });
      } catch (pushErr) {
        if (/stale info|force-with-lease|\[rejected\]/i.test(String(pushErr)))
          return this.staleResult();
        if (metaMatches.length > 0) {
          return handleMetaPathPushFailure({
            ctx,
            prepared,
            pushErr,
            metaMatches,
            metaEntries,
            support: this.support,
            kanbanPresenter: this.kanbanPresenter,
            issuePresenter: this.issuePresenter,
            failureStatus: this.failureStatus(),
            ticketScope,
          });
        }
        throw pushErr;
      }
      if (metaMatches.length > 0) {
        return finalizeMetaPathDraftPullRequest({
          ctx,
          prepared,
          kanbanPresenter: this.kanbanPresenter,
          issuePresenter: this.issuePresenter,
          prPresenter: this.prPresenter,
          versionLogic: this.versionLogic,
          support: this.support,
          failureStatus: this.failureStatus(),
          ticketScope,
          workingBody,
          currentIssueBodyStr,
          workingBranch,
          baseBranch,
          isProjectBranch,
          commitSha,
          metaEntries,
          repoRoot,
        });
      }
      return await finalizeStandardImplementPullRequest({
        ctx,
        prepared,
        thought,
        changedFiles:
          verified.data?.changedFiles.map((f) => f.getValue()) ?? [],
        latestLabels: latestCheck.latestLabels,
        workingBody,
        currentIssueBodyStr,
        workingBranch,
        baseBranch,
        isProjectBranch,
        commitSha,
        continuingWorkBranch,
        branchProtectedChanges,
        failureInput: {
          hasFailure,
          agentFailedMsg,
          gateFailedMsg,
          agentFailed,
          gateFailed,
          acceptanceUnmet,
          unmet,
          currentIssueBody: currentIssueBodyStr,
          thinkResult: thought.thinkResult,
          locale: config.locale,
        },
        ticketScope,
        inProgressStatus:
          this.stateTransition.resolveInProgressStatus("implementer"),
        targetStatus: this.targetStatus(),
        repoRoot,
        support: this.support,
        prPresenter: this.prPresenter,
        issuePresenter: this.issuePresenter,
        kanbanPresenter: this.kanbanPresenter,
        versionLogic: this.versionLogic,
        riskLogic: this.riskLogic,
        onPrCreated: (n) => {
          createdPrNumber = n;
        },
        onPrFailureNotice: (notice) => {
          prFailureNotice = notice;
        },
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
      await this.retreatExecutionWait(
        ctx,
        ticketScope,
        suffix,
        createdPrNumber ??
          prepared.pullRequestNumber?.getValue() ??
          prepared.resume?.pullRequestNumber.getValue() ??
          null,
      );
      return fail(
        err instanceof AppError ? err.code : ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  async failThink(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<ImplementResultDto>> {
    const reasonStr = reason instanceof TextVo ? reason.getValue() : reason;
    await this.support.releaseAutoGate(ctx, prepared);
    await this.retreatExecutionWait(
      ctx,
      TrackerScopeVo.fromRepository(ctx.issue.repository),
      reasonStr.trim() ? `\n\n${reasonStr.trim()}` : "",
    );
    return fail(ErrorCode.ExternalServiceError, reason);
  }
}
