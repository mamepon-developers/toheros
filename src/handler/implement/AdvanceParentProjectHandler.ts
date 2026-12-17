import { inject, injectable, optional } from "inversify";
import {
  getMessages,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  AdvanceParentProjectContextDto,
  AdvanceParentProjectResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import {
  AdvanceParentProjectActionVo,
  ProjectIntegrationActionVo,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IProjectLogic } from "../../logic/interfaces/IProjectLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IAdvanceParentProjectHandler } from "../interfaces/IAdvanceParentProjectHandler.ts";
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

@injectable()
export class AdvanceParentProjectHandler
  implements IAdvanceParentProjectHandler
{
  constructor(
    @inject(DI_TYPES.ProjectLogic) private readonly projectLogic: IProjectLogic,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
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
      isPendingBody = (body: string): boolean =>
        !body.includes(PROJECT_INTEGRATION_PR_LINE_MARKER) ||
        body.includes(
          this.issuePresenter.formatProjectIntegrationPrLine(null, "ja"),
        ) ||
        body.includes(
          this.issuePresenter.formatProjectIntegrationPrLine(null, "en"),
        );
    this.stateTransition?.getRulesForStage("advance-parent");
    const completion = this.projectLogic.evaluateParentProjectCompletion({
      parentState: parent.state,
      parentLabels: parent.labels,
      parentEvents: ctx.parentEvents,
      subIssues: subIssues.map((s) => ({
        issueNumber: s.issueNumber,
        labels: s.labels,
      })),
    });
    if (!completion.shouldComplete)
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.NotReady,
        integrationPrNumber: null,
      });

    const expectedBranch = this.projectLogic.buildProjectBaseBranch(
      parent.issueNumber,
      ctx.config.branches.projectBase,
    );
    const projectBranchExists =
      integrationBranch?.equals(expectedBranch) ?? false;
    const decision = this.projectLogic.evaluateProjectIntegrationAction({
      projectBranchExists,
      existingIntegrationPrNumber: ctx.existingIntegrationPrNumber,
    });

    if (
      decision.action.equals(ProjectIntegrationActionVo.SkipNoIntegrationBranch)
    ) {
      return ok(ErrorCode.Success, {
        action: AdvanceParentProjectActionVo.SkipNoIntegrationBranch,
        integrationPrNumber: null,
      });
    }
    if (decision.action.equals(ProjectIntegrationActionVo.AlreadyOpen)) {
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
      })),
      headBranch: expectedBranch,
      baseBranch: integrationBase,
      template: ctx.config.pullRequest.projectIntegration,
      ...(ctx.repoRoot ? { repoRoot: ctx.repoRoot } : {}),
      locale: ctx.config.locale,
      issueKeyPrefix: ctx.config.issueKeyPrefix,
    });
    const prRes = await this.prPresenter.createOrUpdatePullRequest(
        ctx.repository,
        {
          headBranch: expectedBranch,
          baseBranch: integrationBase,
          title: rendered.title,
          body: rendered.body,
          skipExistingLookup: true,
        },
      ),
      pr = prRes.pullRequest;
    if (!pr) throw new Error("Integration pull request was not returned.");
    const prUrl = pr.htmlUrl.getValue();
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
      // 同じ PR 行が既に記録済みなら、本文を書き換えない（不要な PATCH を避ける）。
      alreadyRecorded =
        parent.body.getValue().includes(PROJECT_INTEGRATION_PR_LINE_MARKER) &&
        parent.body
          .getValue()
          .includes(
            this.issuePresenter.formatProjectIntegrationPrLine(
              createdPr,
              locale,
            ),
          ),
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
      m.advanceIntegrationPrOpenedComment(
        prUrl || `#${pr.pullRequestNumber.getValue()}`,
        expectedBranch.getValue(),
        integrationBase.getValue(),
      ),
      TrackerScopeVo.fromRepository(ctx.repository),
    );
    return ok(ErrorCode.Success, {
      action: AdvanceParentProjectActionVo.OpenedIntegrationPr,
      integrationPrNumber: pr.pullRequestNumber,
    });
  }
}
