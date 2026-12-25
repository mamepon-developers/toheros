import { inject, injectable } from "inversify";
import {
  getMessages,
  LABEL_AUTO_RELEASE_BLOCKED,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type { PromoteReleaseResultDto } from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { isAgentConfigToolGuardReason } from "../../../core/entities/i18n/index.ts";
import { extractProtectedPathFailureReason } from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  ItemStateVo,
  PromoteReleaseOutcomeVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IReleasePromotionLogic } from "../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IPromoteReleaseEffects } from "../interfaces/IPromoteReleaseEffects.ts";
import type {
  AnyPromoteContext,
  IPromoteReleaseSupport,
} from "../interfaces/IPromoteReleaseSupport.ts";
import {
  hasAgentConfigProtectedPathFailure,
  postPullRequestWaitComment,
} from "./agentConfigWorkspaceGuard.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

/** PromoteReleaseHandler の副作用ヘルパー（RC PR 更新・Wait 退避・マージ完了処理）。 */
@injectable()
export class PromoteReleaseEffects implements IPromoteReleaseEffects {
  constructor(
    @inject(DI_TYPES.ReleasePromotionLogic)
    private readonly releasePromotionLogic: IReleasePromotionLogic,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic: IVersionLogic,
    @inject(DI_TYPES.PromoteReleaseSupport)
    private readonly support: IPromoteReleaseSupport,
  ) {}

  /**
   * feature/issue-* / feature/base-issue-* が feature/tag-<x.y.z> にマージされた際、
   * feature/tag-<x.y.z> → デフォルトブランチのリリース候補 PR を作成／更新する（best-effort）。
   * develop へのマージ自体は Gate 3 で自動マージ禁止とし、必ず人間が判断する。
   */
  async upsertReleaseCandidatePr(
    ctx: AnyPromoteContext,
    options?: { readonly closesLinkedIssue?: boolean },
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      tagPattern = config.branches?.tag,
      version = tagPattern?.extractVersion(pr.baseBranch.getValue());
    if (
      !tagPattern ||
      !version ||
      tagPattern.extractVersion(pr.headBranch.getValue()) !== null ||
      !this.versionLogic ||
      typeof this.prPresenter.createOrUpdateReleaseCandidatePr !== "function"
    )
      return;
    try {
      const bump = this.versionLogic.resolveVersionBumpFromLabels([
        ...pr.labels,
        ...(linkedIssue?.labels ?? []),
      ]);
      await this.prPresenter.createOrUpdateReleaseCandidatePr(pr.repository, {
        version: version.replace(/^v/, ""),
        bump,
        headBranch: pr.baseBranch,
        baseBranch: ctx.defaultBranch,
        includedPullRequests: [
          {
            number: pr.pullRequestNumber.getValue(),
            title: pr.title.getValue(),
          },
        ],
        ...(options?.closesLinkedIssue && linkedIssue
          ? { closesIssueNumbers: [linkedIssue.issueNumber.getValue()] }
          : {}),
        locale: config.locale.getValue(),
        reviewers: config.reviewers.map((r) => r.getValue()).filter(Boolean),
      });
    } catch {
      /* リリース候補 PR の作成失敗はマージ結果に影響させない */
    }
  }

  async escalateWait(
    ctx: AnyPromoteContext,
    reason: string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const isProjectIntegration = this.support.isProjectIntegrationPr(ctx);
    await this.prPresenter
      .setAutoReleaseGateLabel(
        ctx.pullRequest.repository,
        ctx.pullRequest.pullRequestNumber,
        false,
      )
      .catch(() => {});
    const locale = ctx.config.locale.getValue(),
      m = getMessages(locale),
      holdBody = m.promoteHoldWaitReason(
        ctx.pullRequest.pullRequestNumber.getValue(),
        reason,
        m.runLogSuffix(optStr(ctx.runUrl)),
      );
    if (
      isAgentConfigToolGuardReason(reason) ||
      hasAgentConfigProtectedPathFailure(
        extractProtectedPathFailureReason(reason),
      )
    ) {
      await postPullRequestWaitComment({
        prPresenter: this.prPresenter,
        repository: ctx.pullRequest.repository,
        pullRequestNumber: ctx.pullRequest.pullRequestNumber,
        reason: holdBody,
        locale,
        category: WaitReasonCategory.ReleaseHold,
        aiLabel: ctx.config.aiLabel,
      });
    }
    if (ctx.linkedIssue) {
      if (!isProjectIntegration) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: ctx.pullRequest.repository,
          issueNumber: ctx.linkedIssue.issueNumber,
          ...configuredBoardOption(ctx.config.board),
          status: this.support.failureStatus(),
        });
      }
      await this.issuePresenter.postWaitComment(
        ctx.pullRequest.repository,
        ctx.linkedIssue.issueNumber,
        holdBody,
        locale,
        WaitReasonCategory.ReleaseHold,
        ctx.config.aiLabel,
        undefined,
        {
          pullRequestNumber: ctx.pullRequest.pullRequestNumber.getValue(),
          ...(isProjectIntegration && ctx.linkedIssue.status
            ? { statusLabel: ctx.linkedIssue.status.toDisplayName() }
            : {}),
        },
      );
    }
    return ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.EscalatedWait,
      rebased: new FlagVo(false),
      explicitlyClosedIssue: new FlagVo(false),
      advancedParent: new FlagVo(false),
    });
  }

  async finalizeMerged(
    ctx: AnyPromoteContext,
    rebased: boolean,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, linkedIssue } = ctx,
      repo = pr.repository,
      isProjectIntegration = this.support.isProjectIntegrationPr(ctx);
    let explicitlyClosedIssue = false;
    if (
      pr.labels.some(
        (l) =>
          l.getValue().trim().toLowerCase() ===
          LABEL_AUTO_RELEASE_BLOCKED.toLowerCase(),
      )
    ) {
      await this.prPresenter.setAutoReleaseGateLabel(
        repo,
        pr.pullRequestNumber,
        true,
      );
    }
    // Policy 5: 親 Issue も tag ブランチマージ直後に即 Close するため、RC PR には Closes を付与しない。
    await this.upsertReleaseCandidatePr(ctx);
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(ctx.config.board),
        status: this.support.targetStatus(
          linkedIssue.status,
          isProjectIntegration,
        ),
      });
      if (
        this.releasePromotionLogic.shouldExplicitlyCloseLinkedIssueAfterMerge({
          baseBranch: pr.baseBranch,
          defaultBranch: ctx.defaultBranch,
          tagPattern: ctx.config.branches?.tag,
        }) &&
        linkedIssue.state.equals(ItemStateVo.Open) &&
        typeof this.issuePresenter.closeIssue === "function"
      ) {
        await this.issuePresenter.closeIssue(repo, linkedIssue.issueNumber);
        explicitlyClosedIssue = true;
      }
    }
    return ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.Merged,
      rebased: new FlagVo(rebased),
      explicitlyClosedIssue: new FlagVo(explicitlyClosedIssue),
      advancedParent: new FlagVo(false),
      parentIssueNumber: isProjectIntegration
        ? null
        : (linkedIssue?.issueNumber ?? null),
    });
  }
}
