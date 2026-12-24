import { inject, injectable } from "inversify";
import { getMessages } from "../../../core/entities/constants/index.ts";
import type { AutoMergeGate3ResultDto } from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  AutoMergeGate3OutcomeVo,
  FlagVo,
  Gate3ReasonCodeVo,
  ItemStateVo,
  PromoteReleaseOutcomeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IReleasePromotionLogic } from "../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type {
  AutoMergeGate3ContextDto,
  IAutoMergeGate3Handler,
} from "../interfaces/IAutoMergeGate3Handler.ts";
import type { IPromoteReleaseHandler } from "../interfaces/IPromoteReleaseHandler.ts";

@injectable()
export class AutoMergeGate3Handler implements IAutoMergeGate3Handler {
  constructor(
    @inject(DI_TYPES.ReleasePromotionLogic)
    private readonly releasePromotionLogic: IReleasePromotionLogic,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.PromoteReleaseHandler)
    private readonly promoteRelease: IPromoteReleaseHandler,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
  ) {}
  async handle(
    ctx: AutoMergeGate3ContextDto,
  ): Promise<LogicResult<AutoMergeGate3ResultDto>> {
    const { pullRequest: pr, config } = ctx,
      gate3 = config.guardrails.gate3,
      m = getMessages(config.locale);
    this.stateTransition.getRulesForStage("auto-merge-gate3");
    if (gate3?.enabled.getValue() !== true)
      return ok(ErrorCode.Success, {
        outcome: AutoMergeGate3OutcomeVo.Skipped,
        reasonCode: Gate3ReasonCodeVo.Disabled,
      });
    if (!ctx.prState.equals(ItemStateVo.Open))
      return ok(ErrorCode.Success, {
        outcome: AutoMergeGate3OutcomeVo.Skipped,
        reasonCode: Gate3ReasonCodeVo.Ok,
      });
    const decision = this.releasePromotionLogic.evaluateGate3AutoMerge({
      gate3: {
        enabled: gate3.enabled,
        riskMatrix: gate3.riskMatrix,
        maxChangedFiles: gate3.maxChangedFiles?.getValue() ?? 0,
        maxChangedLines: gate3.maxChangedLines?.getValue() ?? 0,
        excludeProjectChildPr: gate3.excludeProjectChildPr,
      },
      prLabels: pr.labels,
      linkedIssueLabels: ctx.linkedIssue?.labels ?? [],
      changedFiles: ctx.changedFiles,
      changedLines: ctx.changedLines,
      changedFileStats: ctx.changedFileStats,
      testDirs: config.guardrails.testDirs,
      riskFloors: config.guardrails.riskFloors,
      protectedPathChanged: ctx.protectedPathChanged,
      mergeable: ctx.mergeable ?? null,
      mergeableState: ctx.mergeableState,
      ciSucceeded: ctx.ciSucceeded,
      unresolvedReviewComments: ctx.unresolvedReviewComments,
      isParentProjectPr: ctx.isParentProjectPr,
      isProjectChildPr: ctx.isProjectChildPr,
      headBranch: pr.headBranch.getValue(),
      tagPattern: config.branches.tag,
      aiLabel: config.aiLabel.getValue(),
      isDraft: pr.draft,
    });
    const prNum = pr.pullRequestNumber;
    if (!decision.shouldMerge.getValue()) {
      if (
        ctx.isCiCompletionTrigger === true &&
        (decision.reasonCode.equals(Gate3ReasonCodeVo.MissingEligibleLabel) ||
          decision.reasonCode.equals(Gate3ReasonCodeVo.MissingAiLabel))
      ) {
        return ok(ErrorCode.Success, {
          outcome: AutoMergeGate3OutcomeVo.Skipped,
          reasonCode: decision.reasonCode,
        });
      }
      // Policy 7: Gate 3 条件外は正常な人間レビュー待ち（InReview）のため PR コメントは投稿せずラベルで管理する。
      return ok(ErrorCode.Success, {
        outcome: AutoMergeGate3OutcomeVo.Held,
        reasonCode: decision.reasonCode,
      });
    }
    const merged = await this.promoteRelease.mergeEligible(ctx, {
        // Gate 3 は人間レビューなしで動くため、PR ヘッドのコードを実行する rebase 経路は使わない。
        allowRebase: new FlagVo(false),
      }),
      release = merged.success ? merged.data : undefined,
      isMerged = Boolean(
        release?.outcome.equals(PromoteReleaseOutcomeVo.Merged),
      );
    if (isMerged)
      await this.prPresenter.postComment(
        pr.repository,
        prNum,
        m.gate3MergedComment(prNum.getValue()),
      );
    return ok(ErrorCode.Success, {
      outcome: isMerged
        ? AutoMergeGate3OutcomeVo.Merged
        : AutoMergeGate3OutcomeVo.EscalatedWait,
      reasonCode: decision.reasonCode,
      release,
    });
  }
}
