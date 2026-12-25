import { inject, injectable } from "inversify";
import type {
  ParentStatusAggregationDto,
  ProjectIntegrationActionDto,
} from "../../../core/entities/dto/index.ts";
import {
  FlagVo,
  KanbanStatus,
  ProjectIntegrationActionVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  IParentAggregationLogic,
  ParentProjectCompletionDecisionDto,
} from "../interfaces/IParentAggregationLogic.ts";
import type { ISyncLogic } from "../interfaces/ISyncLogic.ts";
import { isCrossRepoOnlyParent } from "./CrossRepoParentClassification.ts";
import { isGroupParentIssue } from "./GroupParentClassification.ts";

@injectable()
export class ParentAggregationLogic implements IParentAggregationLogic {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.SyncLogic) private readonly syncLogic: ISyncLogic,
  ) {}
  isProjectIssue({
    currentLabels,
    issueEvents = [],
    issueBody,
    hasParent = false,
    subIssueCount = 0,
    parentInDifferentRepository = false,
  }: Parameters<IParentAggregationLogic["isProjectIssue"]>[0]): boolean {
    const parentExcludes = hasParent && !parentInDifferentRepository;
    const latest = !parentExcludes
      ? this.kanbanLogic.resolveLatestStatus(currentLabels, issueEvents)
      : null;
    return (
      !parentExcludes &&
      Boolean(
        latest?.isGroup() ||
          latest?.isSync() ||
          latest?.equals(KanbanStatus.Done) ||
          subIssueCount > 0 ||
          (issueBody !== undefined &&
            issueBody !== null &&
            (isGroupParentIssue(
              this.kanbanLogic,
              currentLabels,
              issueEvents,
              issueBody,
            ) ||
              this.syncLogic.isSyncParentIssue({
                parentLabels: currentLabels,
                parentEvents: issueEvents,
                parentBody: issueBody,
              }))),
      )
    );
  }
  resolveTerminalStatus({
    currentLabels,
    issueEvents = [],
    issueBody,
    hasParent = false,
    subIssueCount = 0,
    parentInDifferentRepository = false,
    childrenOnlyInOtherRepositories,
  }: Parameters<
    IParentAggregationLogic["resolveTerminalStatus"]
  >[0]): KanbanStatus {
    return this.isProjectIssue({
      currentLabels,
      issueEvents,
      issueBody,
      hasParent,
      subIssueCount,
      parentInDifferentRepository,
    }) &&
      !isCrossRepoOnlyParent({
        currentStatus: this.kanbanLogic.resolveLatestStatus(
          currentLabels,
          issueEvents,
        ),
        body: issueBody,
        childrenOnlyInOtherRepositories,
      })
      ? KanbanStatus.Done
      : KanbanStatus.Release;
  }
  aggregateParentStatus(
    inp: Parameters<IParentAggregationLogic["aggregateParentStatus"]>[0],
  ): ParentStatusAggregationDto {
    const {
        parentLabels,
        parentEvents = [],
        parentBody,
        subIssues,
        childrenOnlyInOtherRepositories = false,
      } = inp,
      S = KanbanStatus,
      cur = this.kanbanLogic.resolveLatestStatus(parentLabels, parentEvents),
      grp = isGroupParentIssue(
        this.kanbanLogic,
        parentLabels,
        parentEvents,
        parentBody,
      ),
      // 親の完了ステータスが `Done` になるのは、同一リポジトリに子を持つグループ親だけ。
      doneTarget = grp && !childrenOnlyInOtherRepositories,
      term = Boolean(
        cur?.equals(S.Done) || (!doneTarget && cur?.equals(S.Release)),
      ),
      prSt =
        cur && !cur.isGroup() && !cur.equals(S.InReview) && !term
          ? S.InReview
          : null,
      res = (status: KanbanStatus | null, reason: string) => ({
        status,
        currentStatus: cur,
        isGroupParent: new FlagVo(grp),
        isTerminalParent: new FlagVo(term),
        integrationPrStatus: prSt,
        reason: new TextVo(reason),
      });
    if (subIssues.length === 0) return res(null, "No sub-issues.");
    const subs = subIssues.map((c) =>
        this.kanbanLogic.resolveLatestStatus(c.labels),
      ),
      has = (t: KanbanStatus) => (s: KanbanStatus | null) =>
        Boolean(s?.equals(t)),
      done = (s: KanbanStatus | null) => has(S.Release)(s) || has(S.Done)(s),
      rev = (s: KanbanStatus | null) => done(s) || has(S.InReview)(s);
    if (subs.some(has(S.Wait))) return res(S.Wait, "Wait.");
    if (subs.every(done))
      return res(doneTarget ? S.Done : S.Release, "Completed.");
    if (subs.every(rev)) return res(S.InReview, "InReview.");
    if (subs.some((s) => rev(s) || has(S.InProgress)(s)))
      return res(S.InProgress, "InProgress.");
    return res(null, "Unstarted.");
  }
  evaluateParentProjectCompletion({
    parentState,
    parentLabels,
    parentEvents = [],
    parentBody,
    subIssues,
    childrenOnlyInOtherRepositories,
  }: Parameters<
    IParentAggregationLogic["evaluateParentProjectCompletion"]
  >[0]): ParentProjectCompletionDecisionDto {
    if (subIssues.length === 0)
      return { shouldComplete: false, reason: "No sub-issues." };
    if (parentState.getValue().trim().toLowerCase() === "closed")
      return { shouldComplete: false, reason: "Parent issue is closed." };
    const agg = this.aggregateParentStatus({
      parentLabels,
      parentEvents,
      parentBody,
      subIssues,
      childrenOnlyInOtherRepositories,
    });
    if (!agg.currentStatus || agg.isTerminalParent.getValue())
      return {
        shouldComplete: false,
        reason: `Parent status is "${agg.currentStatus?.getValue() ?? "unset"}".`,
      };
    const pending = subIssues.filter(
      (c) =>
        ![KanbanStatus.Release, KanbanStatus.Done].some((s) =>
          this.kanbanLogic.resolveLatestStatus(c.labels)?.equals(s),
        ),
    );
    return pending.length > 0
      ? {
          shouldComplete: false,
          reason: `Pending: ${pending.map((c) => `${c.repository ? c.repository.getValue() : ""}#${c.issueNumber.getValue()}`).join(", ")}.`,
        }
      : {
          shouldComplete: true,
          reason: `All ${subIssues.length} sub-issue(s) released or done (state="${parentState.getValue()}").`,
        };
  }
  evaluateProjectIntegrationAction({
    projectBranchExists,
    existingIntegrationPrNumber,
    completeWithoutIntegrationBranch = false,
  }: Parameters<
    IParentAggregationLogic["evaluateProjectIntegrationAction"]
  >[0]): ProjectIntegrationActionDto {
    return !projectBranchExists && completeWithoutIntegrationBranch
      ? {
          action: ProjectIntegrationActionVo.CompleteWithoutIntegrationBranch,
          reason: new TextVo(
            "No Project integration branch exists; skip the integration PR and proceed to complete the parent issue.",
          ),
        }
      : !projectBranchExists
        ? {
            action: ProjectIntegrationActionVo.SkipNoIntegrationBranch,
            reason: new TextVo(
              "No Project integration branch exists; parent Project stays open until it is closed manually or an integration PR is merged.",
            ),
          }
        : existingIntegrationPrNumber?.isValid()
          ? {
              action: ProjectIntegrationActionVo.AlreadyOpen,
              reason: new TextVo(
                `PR #${existingIntegrationPrNumber.getValue()} already open.`,
              ),
            }
          : {
              action: ProjectIntegrationActionVo.OpenIntegrationPr,
              reason: new TextVo("Ready to open integration PR."),
            };
  }
}
