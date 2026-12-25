import { inject, injectable } from "inversify";
import type {
  CrossRepoParentTargetDto,
  SyncKanbanResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import { toOptionalLabelName } from "../../../core/entities/utility/index.ts";
import type { IssueNumber } from "../../../core/entities/vo/index.ts";
import { FlagVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchNamingLogic } from "../../logic/interfaces/IBranchNamingLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IParentAggregationLogic } from "../../logic/interfaces/IParentAggregationLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type {
  ISyncKanbanHandler,
  SyncKanbanContextDto,
} from "../interfaces/ISyncKanbanHandler.ts";
import {
  ensureKanbanAutoBranches,
  syncPullRequestLinkOnIssue,
} from "./SyncKanbanBranchSupport.ts";

@injectable()
export class SyncKanbanHandler implements ISyncKanbanHandler {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter?: IPullRequestPresenter,
    @inject(DI_TYPES.BranchNamingLogic)
    private readonly branchNamingLogic?: IBranchNamingLogic,
    @inject(DI_TYPES.ParentAggregationLogic)
    private readonly parentAggregationLogic?: IParentAggregationLogic,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic?: IVersionLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter?: IIssuePresenter,
  ) {}

  async handle(
    ctx: SyncKanbanContextDto,
  ): Promise<LogicResult<SyncKanbanResultDto>> {
    if (ctx.dispatchAdvanceParentTarget) {
      return ok(ErrorCode.Success, {
        synced: new FlagVo(false),
        status: null,
        advancedParent: new FlagVo(false),
        parentIssueNumber: ctx.dispatchAdvanceParentTarget.parentIssueNumber,
        parentRepository: ctx.dispatchAdvanceParentTarget.parentRepository,
      });
    }
    // 書き込み直前に最新状態を再読込し、最新ラベルへ収束させる（取得失敗時は起動時点の状態）。
    const latest = ctx.loadLatestIssue
        ? await ctx.loadLatestIssue().catch(() => ctx.issue)
        : ctx.issue,
      waitStatus = this.stateTransition.resolveFailureStatus("implementer"),
      triggerLabelVo = toOptionalLabelName(ctx.triggerLabel),
      latestStatus = this.kanbanLogic.resolveLatestStatus(
        latest.labels,
        ctx.issueEvents,
        triggerLabelVo,
      ),
      linkedPullRequestMerged =
        ctx.linkedPullRequestMerged ??
        (latestStatus?.equals(waitStatus) && ctx.checkLinkedPullRequestMerged
          ? await ctx.checkLinkedPullRequestMerged(latest).catch(() => false)
          : false);
    const syncStaleWaitMergedIssues = async (
      skipPrimary: boolean,
    ): Promise<IssueNumber[]> => {
      if (!ctx.loadStaleWaitMergedIssues) return [];
      const staleItems = await ctx
        .loadStaleWaitMergedIssues()
        .catch(() => [] as const);
      const syncedNums: IssueNumber[] = [];
      for (const item of staleItems) {
        if (skipPrimary && item.issue.issueNumber.equals(ctx.issue.issueNumber))
          continue;
        const itemIntent = this.kanbanLogic.resolveKanbanSyncIntent({
          eventAction: "pull_request.closed",
          currentLabels: item.issue.labels,
          hasParent: item.hasParent.getValue(),
          subIssueCount: item.subIssueCount.getValue(),
          parentInDifferentRepository:
            item.issue.parentInDifferentRepository?.getValue() ?? false,
          linkedPullRequestMerged: true,
          issueBody: item.issue.body,
        });
        if (!itemIntent.shouldSync || !itemIntent.status) continue;
        this.stateTransition.assertValidTransition(
          "kanban-sync",
          waitStatus,
          itemIntent.status,
        );
        await this.kanbanPresenter.syncIssueKanban({
          repository: item.issue.repository,
          issueNumber: item.issue.issueNumber,
          board: ctx.config.board,
          status: itemIntent.status,
          impact: itemIntent.impact,
          severity: itemIntent.severity,
        });
        syncedNums.push(item.issue.issueNumber);
      }
      return syncedNums;
    };
    const intent = this.kanbanLogic.resolveKanbanSyncIntent({
      eventAction: ctx.eventAction,
      triggerLabel: triggerLabelVo,
      currentLabels: latest.labels,
      issueEvents: ctx.issueEvents,
      hasParent: ctx.hasParent,
      subIssueCount: ctx.subIssueCount,
      parentInDifferentRepository:
        latest.parentInDifferentRepository?.getValue() ??
        ctx.issue.parentInDifferentRepository?.getValue() ??
        false,
      linkedPullRequestMerged,
      issueBody: latest.body,
      childrenOnlyInOtherRepositories: ctx.childrenOnlyInOtherRepositories,
    });
    if (!intent.shouldSync) {
      await syncPullRequestLinkOnIssue(
        {
          stateTransition: this.stateTransition,
          prPresenter: this.prPresenter,
          branchNamingLogic: this.branchNamingLogic,
          parentAggregationLogic: this.parentAggregationLogic,
          versionLogic: this.versionLogic,
          issuePresenter: this.issuePresenter,
        },
        ctx,
        latest,
      );
      const staleSynced = await syncStaleWaitMergedIssues(false);
      return ok(ErrorCode.Success, {
        synced: new FlagVo(
          staleSynced.length > 0 || Boolean(ctx.pullRequestLink),
        ),
        status: null,
        advancedParent: new FlagVo(false),
        ...(staleSynced.length > 0
          ? { syncedWaitMergedIssueNumbers: staleSynced }
          : {}),
      });
    }

    if (
      linkedPullRequestMerged &&
      latestStatus?.equals(waitStatus) &&
      intent.status
    ) {
      this.stateTransition.assertValidTransition(
        "kanban-sync",
        waitStatus,
        intent.status,
      );
    }
    const parentTriggerStatus =
        this.stateTransition.resolveTargetStatus("approve-release"),
      projectDoneStatus = this.stateTransition.resolveTargetStatus(
        "kanban-sync",
        this.stateTransition.resolveTargetStatus("project-decomposer"),
      ),
      inProgressStatus =
        this.stateTransition.resolveInProgressStatus("implementer"),
      inReviewStatus = this.stateTransition.resolveTargetStatus("implementer");
    await this.kanbanPresenter.syncIssueKanban({
      repository: ctx.issue.repository,
      issueNumber: ctx.issue.issueNumber,
      board: ctx.config.board,
      status: intent.status,
      impact: intent.impact,
      severity: intent.severity,
    });
    const supportDeps = {
      stateTransition: this.stateTransition,
      prPresenter: this.prPresenter,
      branchNamingLogic: this.branchNamingLogic,
      parentAggregationLogic: this.parentAggregationLogic,
      versionLogic: this.versionLogic,
      issuePresenter: this.issuePresenter,
    };
    const branchParentCtx = await ensureKanbanAutoBranches(supportDeps, {
      ctx,
      latest,
      targetStatus: intent.status,
    });
    const syncedParentCtx = await syncPullRequestLinkOnIssue(
      supportDeps,
      ctx,
      latest,
      branchParentCtx,
    );
    const syncedWaitMerged: IssueNumber[] = [];
    if (linkedPullRequestMerged && latestStatus?.equals(waitStatus)) {
      syncedWaitMerged.push(ctx.issue.issueNumber);
    }
    syncedWaitMerged.push(...(await syncStaleWaitMergedIssues(true)));

    // 親統合はインプロセスで行わず、親 Issue 番号のみを返す（advance-parent ステージが担う）。
    let parentIssueNumber: IssueNumber | null = null;
    if (intent.status?.equals(parentTriggerStatus)) {
      const parentCtx =
        syncedParentCtx ??
        ctx.parentAdvanceContext ??
        (ctx.loadParentAdvanceContext
          ? await ctx.loadParentAdvanceContext()
          : null);
      parentIssueNumber = parentCtx?.hierarchy?.parent.issueNumber ?? null;
    }
    const crossParent =
        latest.parentInDifferentRepository?.getValue() ??
        ctx.issue.parentInDifferentRepository?.getValue() ??
        false,
      crossTriggers = crossParent
        ? [inProgressStatus, inReviewStatus, waitStatus]
        : [],
      shouldDispatchCross = [
        parentTriggerStatus,
        projectDoneStatus,
        ...crossTriggers,
      ].some((s) => intent.status?.equals(s));
    let crossRepoParentTarget: CrossRepoParentTargetDto | null = null;
    if (
      !parentIssueNumber &&
      ctx.loadCrossRepoParentTarget &&
      shouldDispatchCross
    ) {
      crossRepoParentTarget = await ctx.loadCrossRepoParentTarget();
    }
    return ok(ErrorCode.Success, {
      synced: new FlagVo(true),
      status: intent.status,
      advancedParent: new FlagVo(false),
      parentIssueNumber,
      ...(crossRepoParentTarget ? { crossRepoParentTarget } : {}),
      ...(syncedWaitMerged.length > 0
        ? { syncedWaitMergedIssueNumbers: syncedWaitMerged }
        : {}),
    });
  }
}
