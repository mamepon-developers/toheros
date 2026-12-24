import type {
  AdvanceParentProjectContextDto,
  IssueContextDto,
} from "../../../core/entities/dto/index.ts";
import type { KanbanStatus } from "../../../core/entities/vo/index.ts";
import { TrackerScopeVo } from "../../../core/entities/vo/index.ts";
import type { IBranchNamingLogic } from "../../logic/interfaces/IBranchNamingLogic.ts";
import type { IParentAggregationLogic } from "../../logic/interfaces/IParentAggregationLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { SyncKanbanContextDto } from "../interfaces/ISyncKanbanHandler.ts";
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

export interface SyncKanbanSupportDeps {
  readonly stateTransition: IStateTransitionLogic;
  readonly prPresenter?: IPullRequestPresenter;
  readonly branchNamingLogic?: IBranchNamingLogic;
  readonly parentAggregationLogic?: IParentAggregationLogic;
  readonly versionLogic?: IVersionLogic;
  readonly issuePresenter?: IIssuePresenter;
}

const resolveParentContext = async (
  ctx: SyncKanbanContextDto,
  cached?: AdvanceParentProjectContextDto | null,
): Promise<AdvanceParentProjectContextDto | null> => {
  if (cached !== undefined) return cached;
  if (ctx.parentAdvanceContext !== undefined) return ctx.parentAdvanceContext;
  return ctx.loadParentAdvanceContext
    ? await ctx.loadParentAdvanceContext().catch(() => null)
    : null;
};

/**
 * Policy 1 & 2: AI ラベル有無を問わず
 * - 親グループ化（TaskGroup / ProjectGroup）時に統合ブランチ `branches.projectBase` を未作成なら自動作成
 * - 単体 Issue / 子 Issue の `status:ready` 着手時に未作成の親統合ブランチおよび `branches.tag` ブランチを自動作成
 */
export async function ensureKanbanAutoBranches(
  deps: SyncKanbanSupportDeps,
  input: {
    readonly ctx: SyncKanbanContextDto;
    readonly latest: IssueContextDto;
    readonly targetStatus: KanbanStatus | null;
  },
): Promise<AdvanceParentProjectContextDto | null | undefined> {
  const {
      prPresenter,
      branchNamingLogic,
      parentAggregationLogic,
      versionLogic,
      stateTransition,
    } = deps,
    { ctx, latest, targetStatus } = input;
  if (
    !targetStatus ||
    !prPresenter ||
    !branchNamingLogic ||
    !parentAggregationLogic ||
    typeof prPresenter.createRemoteBranchFromBase !== "function"
  ) {
    return undefined;
  }
  const readyStatuses = stateTransition.resolveRule("implementer").from,
    isGroupTarget = targetStatus.isGroup(),
    isReadyTarget = readyStatuses.some((s) => targetStatus.equals(s));
  if (!isGroupTarget && !isReadyTarget) return undefined;

  const defaultBranch =
    ctx.defaultBranch ??
    (ctx.loadDefaultBranch
      ? await ctx.loadDefaultBranch().catch(() => null)
      : null);
  if (!defaultBranch) return undefined;

  const crossRepoParent =
      latest.parentInDifferentRepository?.getValue() ??
      ctx.issue.parentInDifferentRepository?.getValue() ??
      false,
    sameRepoChild = Boolean(ctx.hasParent) && !crossRepoParent,
    repo = latest.repository;

  if (isGroupTarget && !sameRepoChild) {
    const projectBranch = branchNamingLogic.buildProjectBaseBranch(
      latest.issueNumber,
      ctx.config.branches.projectBase,
    );
    await prPresenter
      .createRemoteBranchFromBase(repo, projectBranch, defaultBranch)
      .catch(() => {});
    return undefined;
  }

  if (isReadyTarget) {
    let parentCtx: AdvanceParentProjectContextDto | null | undefined;
    if (sameRepoChild) {
      parentCtx = await resolveParentContext(ctx);
      const parent = parentCtx?.hierarchy?.parent ?? null;
      if (parent) {
        const agg = parentAggregationLogic.aggregateParentStatus({
          parentLabels: parent.labels,
          parentEvents: parentCtx?.parentEvents,
          parentBody: parent.body,
          subIssues: [],
        });
        if (
          agg.isGroupParent.getValue() &&
          !agg.isTerminalParent.getValue() &&
          parent.state.getValue().trim().toLowerCase() !== "closed"
        ) {
          const projectBranch = branchNamingLogic.buildProjectBaseBranch(
            parent.issueNumber,
            ctx.config.branches.projectBase,
          );
          await prPresenter
            .createRemoteBranchFromBase(repo, projectBranch, defaultBranch)
            .catch(() => {});
          await resolveTagBaseBranch({
            versionLogic,
            prPresenter,
            repository: repo,
            labels: [...parent.labels, ...latest.labels],
            defaultBranch,
            tagPattern: ctx.config.branches.tag,
          }).catch(() => {});
          return parentCtx;
        }
      }
    }
    await resolveTagBaseBranch({
      versionLogic,
      prPresenter,
      repository: repo,
      labels: latest.labels,
      defaultBranch,
      tagPattern: ctx.config.branches.tag,
    }).catch(() => {});
    return parentCtx;
  }
  return undefined;
}

/**
 * Policy 6: 人間手動 PR 作成・編集時（`pull_request.opened` / `pull_request.edited`）に
 * 紐づく Issue（および親 Issue）の `## Pull Request` セクションへリンクを自動反映する。
 */
export async function syncPullRequestLinkOnIssue(
  deps: SyncKanbanSupportDeps,
  ctx: SyncKanbanContextDto,
  latest: IssueContextDto,
  cachedParent?: AdvanceParentProjectContextDto | null,
): Promise<AdvanceParentProjectContextDto | null | undefined> {
  const { issuePresenter } = deps,
    link = ctx.pullRequestLink;
  if (!link || !issuePresenter) return cachedParent;
  const repo = latest.repository,
    scope = TrackerScopeVo.fromRepository(repo),
    locale = ctx.config.locale.getValue(),
    curBody = latest.body.getValue(),
    prNum = link.pullRequestNumber.getValue();

  if (link.isProjectIntegrationPr) {
    const nextBody = issuePresenter.upsertProjectIntegrationPrLine(
      curBody,
      {
        number: prNum,
        htmlUrl: link.htmlUrl || null,
        title: link.title || null,
      },
      locale,
    );
    if (nextBody !== curBody) {
      await issuePresenter
        .updateIssueBody(repo, latest.issueNumber, nextBody, scope)
        .catch(() => {});
    }
    return cachedParent;
  }

  const nextBody = issuePresenter.upsertPullRequestSection(
    curBody,
    link.htmlUrl,
    link.title,
    prNum,
  );
  if (nextBody !== curBody) {
    await issuePresenter
      .updateIssueBody(repo, latest.issueNumber, nextBody, scope)
      .catch(() => {});
  }
  const crossRepoParent =
    latest.parentInDifferentRepository?.getValue() ??
    ctx.issue.parentInDifferentRepository?.getValue() ??
    false;
  if (ctx.hasParent && !crossRepoParent) {
    const parentCtx = await resolveParentContext(ctx, cachedParent),
      parent = parentCtx?.hierarchy?.parent ?? null;
    if (parent) {
      await issuePresenter
        .linkChildPullRequestToParent(
          repo,
          parent.issueNumber,
          latest.issueNumber,
          link.htmlUrl,
          link.title,
          prNum,
          scope,
          locale,
        )
        .catch(() => {});
    }
    return parentCtx;
  }
  return cachedParent;
}
