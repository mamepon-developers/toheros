import { inject, injectable, optional } from "inversify";
import type {
  AiLoopConfigDto,
  WorkflowAcceptanceDto,
} from "../../../../core/entities/dto/index.ts";
import {
  IssueNumber,
  KanbanStatus,
  type LabelName,
  type TransitionEventVo,
} from "../../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { IBranchLogic } from "../../../logic/interfaces/IBranchLogic.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IStateTransitionLogic } from "../../../logic/interfaces/IStateTransitionLogic.ts";
import type { IAcceptanceContextLoader } from "../../interfaces/IAcceptanceContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../../interfaces/shared/ITrustPolicy.ts";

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
    @inject(DI_TYPES.ProcessEnv) @optional() env?: NodeJS.ProcessEnv,
  ) {
    this.env = env ?? {};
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
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "",
      prNumRaw = Number(
        this.env.STAGE_PR_NUMBER ||
          ev?.pullRequest?.pullRequestNumber.getValue() ||
          (ev?.issue?.isPullRequest.getValue()
            ? ev.issue.issueNumber.getValue()
            : 0),
      );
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
    const actorTrusted = ev?.sender
      ? await this.trustPolicy.isTrustedActor(repo, ev.sender)
      : internal;
    const resolvedStatus = this.kanbanLogic.resolveLatestStatus(
      labels,
      [],
      triggerLabel,
    );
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
