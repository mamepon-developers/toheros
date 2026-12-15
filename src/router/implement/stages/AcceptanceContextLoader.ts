import { inject, injectable } from "inversify";
import {
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../../../../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  WorkflowAcceptanceDto,
} from "../../../../core/entities/dto/index.ts";
import {
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  type LabelName,
  TextVo,
  TransitionEvaluationOutcomeVo,
  type TransitionEventVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { IBranchLogic } from "../../../logic/interfaces/IBranchLogic.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IStateTransitionLogic } from "../../../logic/interfaces/IStateTransitionLogic.ts";
import type { IAcceptanceContextLoader } from "../../interfaces/IAcceptanceContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../../interfaces/shared/ITrustPolicy.ts";

const skip = (
  o: "skipped_unmatched" | "skipped_untrusted",
  lockKey = new TextVo(""),
): WorkflowAcceptanceDto => ({
  lockKey,
  outcome: new TransitionEvaluationOutcomeVo(o),
});
const hasLabelCI = (list: readonly (LabelName | string)[], t: string) =>
  list.some(
    (l) =>
      (typeof l === "string" ? l : l.getValue()).trim().toLowerCase() ===
      t.toLowerCase(),
  );

/** resolve-lock ステージの lockKey 解決と事前受付判定（Read-Only）。 */
@injectable()
export class AcceptanceContextLoader implements IAcceptanceContextLoader {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransitionLogic: IStateTransitionLogic,
    @inject(DI_TYPES.TrustPolicy) private readonly trustPolicy: ITrustPolicy,
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.PrBundleLoader)
    private readonly prBundleLoader: IPrBundleLoader,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
  ) {
    this.env = env;
  }
  /** `branches.*` の各パターンに一致するブランチから Issue 番号を取り出す。 */
  private extractIssueFromBranch(
    config: AiLoopConfigDto,
    branch: string,
  ): IssueNumber | null {
    return this.branchLogic.extractIssueNumberFromBranch(branch, [
      config.branches.issue.getValue(),
      config.branches.childIssue.getValue(),
      config.branches.projectBase.getValue(),
    ]);
  }
  async resolveAcceptance(input: {
    readonly stage: string;
    readonly event: TransitionEventVo;
  }): Promise<WorkflowAcceptanceDto> {
    const repo = this.configSource.repo(),
      ev = this.configSource.readEventPayload(),
      isWorkflowRunCompleted =
        input.event.getValue() === "workflow_run.completed",
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    if (isWorkflowRunCompleted && input.stage === "auto-merge-gate3") {
      const rejected = await this.trustPolicy.rejectUntrustedLabelTrigger(
        repo,
        ev,
        this.prApi,
      );
      if (rejected) return skip("skipped_untrusted");
    }
    let prNumRaw = Number(
      this.env.STAGE_PR_NUMBER ||
        ev?.pullRequest?.pullRequestNumber.getValue() ||
        ev?.workflowRun?.pullRequestNumbers[0]?.getValue() ||
        (ev?.issue?.isPullRequest.getValue()
          ? ev.issue.issueNumber.getValue()
          : 0),
    );
    if (
      (!Number.isSafeInteger(prNumRaw) || prNumRaw <= 0) &&
      ev?.workflowRun?.headBranch &&
      this.prApi
    ) {
      const found = await this.prApi.findOpenByHead(
        repo,
        ev.workflowRun.headBranch,
      );
      prNumRaw = found?.pullRequestNumber.getValue() ?? 0;
    }
    if (
      isWorkflowRunCompleted &&
      (!Number.isSafeInteger(prNumRaw) || prNumRaw <= 0)
    )
      return skip("skipped_unmatched");
    let issueNum: IssueNumber | null = null,
      prNum: number | null = null,
      labels: readonly (LabelName | string)[] = [];
    if (Number.isSafeInteger(prNumRaw) && prNumRaw > 0) {
      prNum = prNumRaw;
      const config = await this.configSource.loadPrStageConfig(repo, ev),
        b = await this.prBundleLoader.resolvePrBundle(
          repo,
          ev,
          config.issueKeyPrefix,
          { includeLinkedComments: false },
        );
      if (isWorkflowRunCompleted && input.stage === "auto-merge-gate3") {
        const hasEligible = b.pr.labels.some(
            (l) => l.getValue() === LABEL_AUTO_RELEASE_ELIGIBLE,
          ),
          isAiPr =
            hasLabelCI(b.pr.labels, config.aiLabel.getValue()) ||
            b.pr.headBranch.getValue().startsWith("ai/issue-");
        if (!b.prState.equals(ItemStateVo.Open) || !hasEligible || !isAiPr)
          return skip("skipped_unmatched");
      }
      issueNum =
        b.linkedIssue?.issueNumber ??
        this.extractIssueFromBranch(config, b.pr.headBranch.getValue());
      labels = b.linkedIssue?.labels ?? [];
      if (issueNum && !b.linkedIssue)
        labels = (await this.issueResolver.fetchIssue(repo, issueNum)).dto
          .labels;
    } else {
      const n = Number(
        this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
      );
      if (!Number.isSafeInteger(n) || n <= 0)
        throw new Error("lockKey を解決できません（Issue / PR 番号が不明）。");
      issueNum = new IssueNumber(n);
      labels =
        ev?.issue?.issueNumber.equals(issueNum) && ev.issue.labels.length > 0
          ? ev.issue.labels
          : (await this.issueResolver.fetchIssue(repo, issueNum)).dto.labels;
    }
    const lockKey = this.stateTransitionLogic.resolveLockKey({
      stage: input.stage,
      repository: repo,
      issueNumber: issueNum,
      pullRequestNumber: prNum,
    });
    const internal =
      input.event.getValue() === "workflow_dispatch" ||
      input.event.getValue() === "push" ||
      input.event.getValue().startsWith("internal.");
    const actorTrusted = isWorkflowRunCompleted
      ? (await this.trustPolicy.rejectUntrustedLabelTrigger(
          repo,
          ev,
          this.prApi,
        )) === null
      : ev?.sender
        ? await this.trustPolicy.isTrustedActor(repo, ev.sender)
        : internal;
    const resolvedStatus = this.kanbanLogic.resolveLatestStatus(
      labels,
      [],
      triggerLabel,
    );
    if (
      (input.stage === "review-gate" || input.stage === "revise-pr") &&
      resolvedStatus?.equals(KanbanStatus.Wait) &&
      hasLabelCI(labels, LABEL_HUMAN_DECISION_REQUIRED)
    )
      return skip("skipped_unmatched", lockKey);
    const result = this.stateTransitionLogic.evaluateTransition({
      stage: input.stage,
      event: input.event,
      currentStatus:
        resolvedStatus ??
        (input.stage === "spec-writer" ? KanbanStatus.Backlog : null),
      actorTrusted,
    });
    return { lockKey, outcome: result.outcome };
  }
}
