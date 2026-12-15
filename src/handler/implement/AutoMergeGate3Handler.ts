import { inject, injectable } from "inversify";
import {
  getMessages,
  type MessageCatalog,
} from "../../../core/entities/constants/index.ts";
import type { AutoMergeGate3ResultDto } from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  AutoMergeGate3OutcomeVo,
  FlagVo,
  type Gate3ReasonCodeValue,
  Gate3ReasonCodeVo,
  ItemStateVo,
  PromoteReleaseOutcomeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type {
  AutoMergeGate3ContextDto,
  IAutoMergeGate3Handler,
} from "../interfaces/IAutoMergeGate3Handler.ts";
import type { IPromoteReleaseHandler } from "../interfaces/IPromoteReleaseHandler.ts";

const reasonText = (m: MessageCatalog, code: Gate3ReasonCodeValue): string => {
  switch (code) {
    case "ok":
      return m.gate3ReasonOk;
    case "disabled":
      return m.gate3ReasonDisabled;
    case "missing_ai_label":
      return m.gate3ReasonMissingAiLabel;
    case "missing_eligible_label":
      return m.gate3ReasonMissingEligibleLabel;
    case "blocked_label":
      return m.gate3ReasonBlockedLabel;
    case "wait_label":
      return m.gate3ReasonWaitLabel;
    case "missing_risk_labels":
      return m.gate3ReasonMissingRiskLabels;
    case "risk_not_allowed":
      return m.gate3ReasonRiskNotAllowed;
    case "too_many_files":
      return m.gate3ReasonTooManyFiles;
    case "too_many_lines":
      return m.gate3ReasonTooManyLines;
    case "protected_path_changed":
      return m.gate3ReasonProtectedPathChanged;
    case "ci_not_success":
      return m.gate3ReasonCiNotSuccess;
    case "not_mergeable":
      return m.gate3ReasonNotMergeable;
    case "dirty":
      return m.gate3ReasonDirty;
    case "unresolved_review_comments":
      return m.gate3ReasonUnresolvedReviewComments;
    case "release_candidate_pr":
      return m.gate3ReasonReleaseCandidatePr;
    case "parent_project_pr":
      return m.gate3ReasonParentProjectPr;
    case "project_child_pr":
      return m.gate3ReasonProjectChildPr;
  }
};

@injectable()
export class AutoMergeGate3Handler implements IAutoMergeGate3Handler {
  constructor(
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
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
    const decision = this.prMergeLogic.evaluateGate3AutoMerge({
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
      const suppressPendingCiComment =
        ctx.ciPending === true &&
        decision.reasonCode.equals(Gate3ReasonCodeVo.CiNotSuccess);
      if (!suppressPendingCiComment) {
        await this.prPresenter.postComment(
          pr.repository,
          prNum,
          m.gate3NotAllowedComment(
            prNum.getValue(),
            reasonText(m, decision.reasonCode.getValue()),
          ),
        );
      }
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
