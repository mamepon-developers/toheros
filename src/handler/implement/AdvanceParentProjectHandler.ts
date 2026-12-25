import { inject, injectable, optional } from "inversify";
import {
  getMessages,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  AdvanceParentProjectContextDto,
  AdvanceParentProjectResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import {
  getDecisionItemsText,
  SUPPORTED_LOCALES,
} from "../../../core/entities/i18n/index.ts";
import {
  AdvanceParentProjectActionVo,
  ProjectIntegrationActionVo,
  RepositoryHierarchyRoleVo,
  type RepositorySlug,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchNamingLogic } from "../../logic/interfaces/IBranchNamingLogic.ts";
import type { IHierarchyTermLogic } from "../../logic/interfaces/IHierarchyTermLogic.ts";
import type { IParentAggregationLogic } from "../../logic/interfaces/IParentAggregationLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { ISyncLogic } from "../../logic/interfaces/ISyncLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IAdvanceParentProjectHandler } from "../interfaces/IAdvanceParentProjectHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

@injectable()
export class AdvanceParentProjectHandler
  implements IAdvanceParentProjectHandler
{
  constructor(
    @inject(DI_TYPES.ParentAggregationLogic)
    private readonly parentAggregationLogic: IParentAggregationLogic,
    @inject(DI_TYPES.SyncLogic) private readonly syncLogic: ISyncLogic,
    @inject(DI_TYPES.BranchNamingLogic)
    private readonly branchNamingLogic: IBranchNamingLogic,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.HierarchyTermLogic)
    @optional()
    private readonly hierarchyTerm?: IHierarchyTermLogic,
  ) {}

  async handle(
    ctx: AdvanceParentProjectContextDto,
  ): Promise<LogicResult<AdvanceParentProjectResultDto>> {
    if (!ctx.hierarchy)
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.NoParent,
        integrationPrNumber: null,
      });
    const { parent, subIssues, integrationBranch } = ctx.hierarchy,
      locale = ctx.config.locale.getValue(),
      m = getMessages(locale),
      isPendingBody = (body: string): boolean => {
        const norm = body.replace(/\r\n/g, "\n");
        if (
          !norm.includes(UNIFIED_PR_SECTION_START_MARKER) &&
          !norm.includes(PROJECT_INTEGRATION_PR_LINE_MARKER)
        )
          return true;
        return SUPPORTED_LOCALES.some((loc) => {
          const pendingBlock = this.issuePresenter
              .formatProjectIntegrationPrLine(null, loc)
              .replace(/\r\n/g, "\n"),
            pendingText = getDecisionItemsText(loc).prSectionIntegrationPending;
          return (
            (pendingBlock.length > 0 && norm.includes(pendingBlock)) ||
            (pendingText.length > 0 && norm.includes(pendingText))
          );
        });
      };
    const parentRepository = ctx.parentRepository ?? ctx.repository,
      role =
        (this.hierarchyTerm
          ? this.hierarchyTerm.resolveRepositoryRole(ctx.config.repositories)
          : undefined) ??
        ctx.config.repositories?.role ??
        ((ctx.config.repositories?.children.length ?? 0) > 0
          ? RepositoryHierarchyRoleVo.Parent
          : RepositoryHierarchyRoleVo.Child),
      isCrossRepo = (s: { repository: RepositorySlug }): boolean =>
        !s.repository.equals(parentRepository),
      crossRepo =
        ctx.parentRepository !== undefined || subIssues.some(isCrossRepo),
      childrenOnlyInOtherRepositories =
        subIssues.length > 0 && subIssues.every(isCrossRepo),
      subSummaries = subIssues.map((s) => ({
        issueNumber: s.issueNumber,
        labels: s.labels,
        state: s.state,
        ...(isCrossRepo(s) ? { repository: s.repository } : {}),
      })),
      agg = this.parentAggregationLogic.aggregateParentStatus({
        parentLabels: parent.labels,
        parentEvents: ctx.parentEvents,
        parentBody: parent.body,
        subIssues: subSummaries,
        childrenOnlyInOtherRepositories,
      }),
      syncParent = async (st: NonNullable<typeof agg.status>) => {
        if (agg.currentStatus?.equals(st)) return;
        const from = agg.currentStatus;
        if (from && this.stateTransition)
          this.stateTransition.assertValidTransition(
            "advance-parent",
            from,
            st,
          );
        await this.kanbanPresenter.syncIssueLabels({
          repository: parentRepository,
          trackerScope: TrackerScopeVo.fromRepository(parentRepository),
          issueNumber: parent.issueNumber,
          ...configuredBoardOption(ctx.config.board),
          status: st,
        });
      },
      // 統合 PR 無しの完了更新（進捗リンク更新 + Done / Release 進行）。親は完了時にクローズされ、以降 completion が NotReady を返すため冪等。
      completeWithoutPr = async (): Promise<
        LogicResult<AdvanceParentProjectResultDto>
      > => {
        const nextBody = this.issuePresenter.upsertSubIssueProgressLinks(
          parent.body.getValue(),
          subIssues.map((s) => ({
            issueNumber: s.issueNumber.getValue(),
            title: s.title.getValue(),
            ...(isCrossRepo(s) ? { repository: s.repository.getValue() } : {}),
          })),
        );
        if (nextBody !== parent.body.getValue())
          await this.issuePresenter.updateIssueBody(
            parentRepository,
            parent.issueNumber,
            nextBody,
            TrackerScopeVo.fromRepository(parentRepository),
          );
        await this.kanbanPresenter.syncIssueLabels({
          repository: parentRepository,
          trackerScope: TrackerScopeVo.fromRepository(parentRepository),
          issueNumber: parent.issueNumber,
          ...configuredBoardOption(ctx.config.board),
          status:
            agg.status ??
            this.parentAggregationLogic.resolveTerminalStatus({
              currentLabels: parent.labels,
              subIssueCount: subIssues.length,
              childrenOnlyInOtherRepositories,
            }),
        });
        if (parent.state.getValue().trim().toLowerCase() !== "closed") {
          await this.issuePresenter
            .closeIssue(
              parentRepository,
              parent.issueNumber,
              TrackerScopeVo.fromRepository(parentRepository),
            )
            .catch(() => {});
        }
        return ok(ErrorCode.Success, {
          action: AdvanceParentProjectActionVo.CompletedWithoutIntegrationPr,
          integrationPrNumber: null,
        });
      };
    if (this.stateTransition) {
      this.stateTransition.getRulesForStage("advance-parent");
    }
    if (
      this.syncLogic.isSyncParentIssue({
        parentLabels: parent.labels,
        parentEvents: ctx.parentEvents,
        parentBody: parent.body,
      })
    ) {
      const syncCompletion = this.syncLogic.evaluateSyncParentCompletion({
        parentRepository,
        parentState: parent.state,
        parentLabels: parent.labels,
        parentEvents: ctx.parentEvents,
        parentBody: parent.body,
        subIssues: subSummaries,
      });
      if (!syncCompletion.shouldComplete) {
        return ok(ErrorCode.Success, {
          action: AdvanceParentProjectActionVo.NotReady,
          integrationPrNumber: null,
        });
      }
      const terminalStatus = this.parentAggregationLogic.resolveTerminalStatus({
          currentLabels: parent.labels,
          issueEvents: ctx.parentEvents,
          issueBody: parent.body,
          subIssueCount: subIssues.length,
          childrenOnlyInOtherRepositories,
        }),
        parentScope = TrackerScopeVo.fromRepository(parentRepository),
        nextBody = this.issuePresenter.upsertSubIssueProgressLinks(
          parent.body.getValue(),
          subIssues.map((s) => ({
            issueNumber: s.issueNumber.getValue(),
            title: s.title.getValue(),
            ...(isCrossRepo(s) ? { repository: s.repository.getValue() } : {}),
          })),
        );
      if (nextBody !== parent.body.getValue())
        await this.issuePresenter.updateIssueBody(
          parentRepository,
          parent.issueNumber,
          nextBody,
          parentScope,
        );
      if (
        agg.currentStatus &&
        !agg.currentStatus.equals(terminalStatus) &&
        this.stateTransition
      ) {
        this.stateTransition.assertValidTransition(
          "advance-parent",
          agg.currentStatus,
          terminalStatus,
        );
      }
      await this.kanbanPresenter.syncIssueLabels({
        repository: parentRepository,
        trackerScope: parentScope,
        issueNumber: parent.issueNumber,
        ...configuredBoardOption(ctx.config.board),
        status: terminalStatus,
      });
      await this.issuePresenter.closeIssue(
        parentRepository,
        parent.issueNumber,
        parentScope,
      );
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.CompletedWithoutIntegrationPr,
        integrationPrNumber: null,
      });
    }
    const completion =
      this.parentAggregationLogic.evaluateParentProjectCompletion({
        parentState: parent.state,
        parentLabels: parent.labels,
        parentEvents: ctx.parentEvents,
        parentBody: parent.body,
        subIssues: subSummaries,
        childrenOnlyInOtherRepositories,
      });
    if (!completion.shouldComplete) {
      const open = parent.state.getValue().trim().toLowerCase() !== "closed";
      if (open && !agg.isTerminalParent.getValue() && agg.status)
        await syncParent(agg.status);
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.NotReady,
        integrationPrNumber: null,
      });
    }

    const expectedBranch = this.branchNamingLogic.buildProjectBaseBranch(
      parent.issueNumber,
      ctx.config.branches.projectBase,
    );
    const projectBranchExists =
      integrationBranch?.equals(expectedBranch) ?? false;
    const decision =
      this.parentAggregationLogic.evaluateProjectIntegrationAction({
        projectBranchExists,
        existingIntegrationPrNumber: ctx.existingIntegrationPrNumber,
        ...(crossRepo || !agg.isGroupParent.getValue()
          ? { completeWithoutIntegrationBranch: true }
          : {}),
      });

    if (
      decision.action.equals(
        ProjectIntegrationActionVo.CompleteWithoutIntegrationBranch,
      )
    )
      return completeWithoutPr();

    if (
      decision.action.equals(ProjectIntegrationActionVo.SkipNoIntegrationBranch)
    ) {
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.SkipNoIntegrationBranch,
        integrationPrNumber: null,
      });
    }
    if (decision.action.equals(ProjectIntegrationActionVo.AlreadyOpen)) {
      if (agg.integrationPrStatus) await syncParent(agg.integrationPrStatus);
      const prNum = ctx.existingIntegrationPrNumber ?? null;
      if (prNum && isPendingBody(parent.body.getValue())) {
        const nextBody = this.issuePresenter.upsertProjectIntegrationPrLine(
          parent.body.getValue(),
          { number: prNum.getValue() },
          locale,
        );
        if (nextBody !== parent.body.getValue())
          await this.issuePresenter.updateIssueBody(
            ctx.repository,
            parent.issueNumber,
            nextBody,
            TrackerScopeVo.fromRepository(ctx.repository),
          );
      }
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.AlreadyOpen,
        integrationPrNumber: prNum,
      });
    }

    // 最終統合 PR の base は親 Issue の version:* に対応する feature/tag-<x.y.z>。
    const tag = await resolveTagBaseBranch({
        versionLogic: this.versionLogic,
        prPresenter: this.prPresenter,
        repository: ctx.repository,
        labels: parent.labels,
        defaultBranch: ctx.defaultBranch,
        tagPattern: ctx.config.branches.tag,
      }),
      integrationBase = tag?.baseBranch ?? ctx.defaultBranch;
    const rendered = this.prPresenter.renderProjectIntegrationPr({
      parentIssueNumber: parent.issueNumber,
      parentTitle: parent.title,
      parentBody: parent.body,
      subIssues: subIssues.map((s) => ({
        issueNumber: s.issueNumber,
        title: s.title,
        body: s.body,
      })),
      headBranch: expectedBranch,
      baseBranch: integrationBase,
      template: ctx.config.pullRequest.projectIntegration,
      ...(ctx.repoRoot ? { repoRoot: ctx.repoRoot } : {}),
      locale: ctx.config.locale,
      issueKeyPrefix: ctx.config.issueKeyPrefix,
      repositoryRole: role,
    });
    let prRes: Awaited<
      ReturnType<IPullRequestPresenter["createOrUpdatePullRequest"]>
    >;
    try {
      prRes = await this.prPresenter.createOrUpdatePullRequest(ctx.repository, {
        headBranch: expectedBranch,
        baseBranch: integrationBase,
        title: rendered.title,
        body: rendered.body,
        skipExistingLookup: true,
      });
    } catch (err) {
      // 空の統合ブランチ（base との差分 0 件）は 422 にせず、統合 PR 無しの完了更新として扱う。
      if (
        /no commits between/i.test(
          err instanceof Error ? err.message : String(err),
        )
      )
        return completeWithoutPr();
      throw err;
    }
    const pr = prRes.pullRequest;
    if (!pr) throw new Error("Integration pull request was not returned.");
    const prUrl = pr.htmlUrl.getValue();
    if (agg.integrationPrStatus) await syncParent(agg.integrationPrStatus);
    if (!prRes.created.getValue()) {
      if (isPendingBody(parent.body.getValue())) {
        const nextBody = this.issuePresenter.upsertProjectIntegrationPrLine(
          parent.body.getValue(),
          {
            number: pr.pullRequestNumber.getValue(),
            htmlUrl: prUrl || null,
          },
          locale,
        );
        if (nextBody !== parent.body.getValue())
          await this.issuePresenter.updateIssueBody(
            ctx.repository,
            parent.issueNumber,
            nextBody,
            TrackerScopeVo.fromRepository(ctx.repository),
          );
      }
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.AlreadyOpen,
        integrationPrNumber: pr.pullRequestNumber,
      });
    }
    const parentHasAiLabel = parent.labels.some(
      (l) =>
        l.getValue().trim().toLowerCase() ===
        ctx.config.aiLabel.getValue().trim().toLowerCase(),
    );
    if (parentHasAiLabel)
      await this.prPresenter
        .addLabels(ctx.repository, pr.pullRequestNumber, [ctx.config.aiLabel])
        .catch(() => {});
    if (tag)
      await this.prPresenter
        .syncVersionLabel(ctx.repository, pr.pullRequestNumber, tag.bump)
        .catch(() => {});
    if (ctx.config.reviewers.length > 0)
      await this.prPresenter.requestReviewers(
        ctx.repository,
        pr.pullRequestNumber,
        ctx.config.reviewers.map((r) => r.getValue()),
      );
    const createdPr = {
        number: pr.pullRequestNumber.getValue(),
        htmlUrl: prUrl,
      },
      // 同じ PR ブロックが既に記録済みなら、本文を書き換えない（不要な PATCH を避ける）。
      normParentBody = parent.body.getValue().replace(/\r\n/g, "\n"),
      alreadyRecorded = (() => {
        if (
          !normParentBody.includes(UNIFIED_PR_SECTION_START_MARKER) &&
          !normParentBody.includes(PROJECT_INTEGRATION_PR_LINE_MARKER)
        )
          return false;
        const formatted = this.issuePresenter
          .formatProjectIntegrationPrLine(createdPr, locale)
          .replace(/\r\n/g, "\n");
        return formatted.length > 0 && normParentBody.includes(formatted);
      })(),
      nextBody = alreadyRecorded
        ? parent.body.getValue()
        : this.issuePresenter.upsertProjectIntegrationPrLine(
            parent.body.getValue(),
            createdPr,
            locale,
          );
    if (nextBody !== parent.body.getValue())
      await this.issuePresenter.updateIssueBody(
        ctx.repository,
        parent.issueNumber,
        nextBody,
        TrackerScopeVo.fromRepository(ctx.repository),
      );
    await this.issuePresenter.postComment(
      ctx.repository,
      parent.issueNumber,
      role.localizeTerms(
        m.advanceIntegrationPrOpenedComment(
          prUrl || `#${pr.pullRequestNumber.getValue()}`,
          expectedBranch.getValue(),
          integrationBase.getValue(),
        ),
      ),
      TrackerScopeVo.fromRepository(ctx.repository),
    );
    return ok(ErrorCode.Success, {
      action: AdvanceParentProjectActionVo.OpenedIntegrationPr,
      integrationPrNumber: pr.pullRequestNumber,
    });
  }
}
