import {
  getMessages,
  LABEL_PREFIX_STATUS,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  DecomposeProjectResultDto,
  ParentSplitRecordDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import { getParentSplitMessages } from "../../../core/entities/i18n/index.ts";
import {
  type ILogger,
  toBodyVo,
  toOptionalLabelName,
} from "../../../core/entities/utility/index.ts";
import type {
  IssueNumber,
  KanbanStatus,
} from "../../../core/entities/vo/index.ts";
import {
  DecomposeProjectOutcomeVo,
  ItemStateVo,
} from "../../../core/entities/vo/index.ts";
import type { IDecompositionLogic } from "../../logic/interfaces/IDecompositionLogic.ts";
import type { IParentSplitLogic } from "../../logic/interfaces/IParentSplitLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { DecomposeProjectContextDto } from "../interfaces/IDecomposeProjectHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";
import { decomposeResult } from "./DecomposeProjectSupport.ts";

export type ParentProjectSplitDependencies = {
  readonly parentSplitLogic: IParentSplitLogic;
  readonly decompositionLogic: IDecompositionLogic;
  readonly issuePresenter: IIssuePresenter;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly stateTransition: IStateTransitionLogic;
  readonly logger: ILogger;
};

/**
 * 親 Issue 本文の分割単位ごとに、同一リポジトリへ Backlog の子 Issue を作成してリンクする。
 * Claude の呼び出しと統合ブランチの作成は行わない。
 */
export async function executeParentProjectSplit(
  deps: ParentProjectSplitDependencies,
  ctx: DecomposeProjectContextDto,
): Promise<LogicResult<DecomposeProjectResultDto>> {
  const { config } = ctx,
    locale = config.locale.getValue(),
    msg = getMessages(locale),
    splitMsg = getParentSplitMessages(locale),
    repo = ctx.issue.repository,
    num = ctx.issue.issueNumber;
  if (ctx.triggerActorTrusted === false) {
    deps.logger.warn(
      `[split-parent-project] Skipping split #${num.getValue()}: untrusted label actor.`,
    );
    return decomposeResult(DecomposeProjectOutcomeVo.Skipped);
  }
  const latest = ctx.reloadLatestState ? await ctx.reloadLatestState() : null,
    issue = latest?.issue ?? ctx.issue,
    issueEvents = latest?.issueEvents ?? ctx.issueEvents,
    eligibility = deps.parentSplitLogic.evaluateParentSplitEligibility({
      issueState: issue.state,
      currentLabels: issue.labels,
      issueEvents,
      triggerLabel: toOptionalLabelName(ctx.triggerLabel),
      aiLabel: config.aiLabel,
      hasParent: latest ? latest.hasParent.getValue() : ctx.hasParent,
      parentInDifferentRepository: (
        latest?.parentInDifferentRepository ?? issue.parentInDifferentRepository
      )?.getValue(),
    });
  if (!eligibility.eligible) {
    deps.logger.info(
      `[decompose-project] Skipping split #${num.getValue()}: ${eligibility.reason}`,
    );
    return decomposeResult(DecomposeProjectOutcomeVo.Skipped);
  }

  // 親は ProjectGroup、子は spec-writer の対象（Backlog）を遷移表から解決する
  const groupStatus =
      deps.stateTransition.resolveTargetStatus("project-decomposer"),
    backlogStatus = deps.stateTransition.resolveTargetStatus("spec-writer");
  const syncParentStatus = (status: KanbanStatus): Promise<void> =>
      deps.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
        ...configuredBoardOption(config.board),
        status,
      }),
    failureStatus = (): KanbanStatus =>
      deps.stateTransition.resolveFailureStatus(
        "project-decomposer",
        groupStatus,
      ),
    units = deps.parentSplitLogic.parseParentSplitUnits(issue.body);
  if (units.length === 0) {
    await syncParentStatus(failureStatus());
    await deps.issuePresenter.postWaitComment(
      repo,
      num,
      splitMsg.emptyUnitsWaitReason(config.aiLabel.getValue()),
      locale,
      WaitReasonCategory.HumanDecisionRequired,
      config.aiLabel,
      undefined,
      { resumeStatusLabel: `status:${groupStatus.getValue()}` },
    );
    return decomposeResult(DecomposeProjectOutcomeVo.EscalatedWait);
  }

  const parentSlug = repo.getValue().toLowerCase(),
    subIssues = latest?.existingSubIssues ?? ctx.existingSubIssues ?? [],
    plan = deps.parentSplitLogic.planParentSplit({
      units,
      parentRepository: repo,
      parentBody: issue.body,
      existingSubIssues: subIssues,
    });

  const parentNodeId = latest?.issueNodeId?.getValue() ?? ctx.issueNodeId,
    createdChildNumbers: IssueNumber[] = [],
    createdChildRefs: string[] = [],
    lines: string[] = [],
    records: ParentSplitRecordDto[] = [];
  let parentBody = issue.body.getValue();

  const refOf = (issueNumber: IssueNumber): string =>
    deps.decompositionLogic.formatIssueReference(
      issueNumber,
      parentSlug,
      parentSlug,
    );
  const syncBacklog = (issueNumber: IssueNumber): Promise<void> =>
    deps.kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber,
      ...configuredBoardOption(config.board),
      status: backlogStatus,
    });
  // 前回の同期漏れを補正する対象。人が先へ進めた子やクローズ済みの子は巻き戻さない
  const backlogLabel = `${LABEL_PREFIX_STATUS}${backlogStatus.getValue()}`,
    needsBacklogSync = (issueNumber: IssueNumber): boolean => {
      const child = subIssues.find(
        (s) =>
          s.repository.getValue().toLowerCase() === parentSlug &&
          s.issueNumber.getValue() === issueNumber.getValue(),
      );
      return (
        !!child?.state.equals(ItemStateVo.Open) &&
        child.labels
          .map((l) => l.getValue())
          .every(
            (l) => !l.startsWith(LABEL_PREFIX_STATUS) || l === backlogLabel,
          )
      );
    };

  try {
    for (const { issueNumber } of plan.skipped) {
      if (needsBacklogSync(issueNumber)) await syncBacklog(issueNumber);
    }
    if (plan.toCreate.length === 0 && plan.toLink.length === 0) {
      deps.logger.info(
        `[decompose-project] Skipping split #${num.getValue()}: all split units already have child issues.`,
      );
      return decomposeResult(DecomposeProjectOutcomeVo.Skipped);
    }
    // 前回の実行で記録済み・未リンクの子は、作り直さずにリンクする
    for (const { unit, issueNumber } of plan.toLink) {
      await deps.issuePresenter.linkSubIssue(repo, {
        parentIssueNumber: num,
        parentNodeId,
        childIssueNumber: issueNumber,
      });
      await syncBacklog(issueNumber);
      lines.push(`- ${refOf(issueNumber)} ${unit.title.getValue()}`);
    }
    for (const unit of plan.toCreate) {
      const child = await deps.issuePresenter.createIssue(repo, {
        title: unit.title.getValue(),
        body: splitMsg.childIssueBody({
          parentRef: `#${num.getValue()}`,
          title: unit.title.getValue(),
          content: unit.body.getValue(),
        }),
        labels: [`status:${backlogStatus.getValue()}`],
      });
      createdChildNumbers.push(child.issueNumber);
      createdChildRefs.push(refOf(child.issueNumber));
      // 以降の処理が失敗しても再実行で重複作成しないよう、リンクより先に記録する
      records.push({ key: unit.key, issueNumber: child.issueNumber });
      const link = (): Promise<void> =>
        deps.issuePresenter.linkSubIssue(repo, {
          parentIssueNumber: num,
          parentNodeId,
          childIssueNumber: child.issueNumber,
          childNodeId: child.nodeId,
          childDatabaseId: child.id,
        });
      try {
        if (ctx.reloadParentBody) parentBody = await ctx.reloadParentBody();
        parentBody = deps.parentSplitLogic
          .writeParentSplitRecords(toBodyVo(parentBody), records)
          .getValue();
        await deps.issuePresenter.updateIssueBody(repo, num, parentBody);
      } catch (err) {
        // 記録できなくても、リンクできれば再実行時にタイトルで対応付けられる
        await link().catch(() => {});
        throw err;
      }
      await link();
      await syncBacklog(child.issueNumber);
      lines.push(`- ${refOf(child.issueNumber)} ${unit.title.getValue()}`);
    }
    await deps.issuePresenter.postComment(
      repo,
      num,
      splitMsg.splitCompleteComment(
        createdChildNumbers.length,
        lines.join("\n"),
      ),
    );
    return decomposeResult(
      DecomposeProjectOutcomeVo.Decomposed,
      createdChildNumbers,
    );
  } catch (err) {
    // 前回までの実行で作成した子も含めて通知する
    const childRefs = [
        ...[...plan.skipped, ...plan.toLink].map((m) => refOf(m.issueNumber)),
        ...createdChildRefs,
      ],
      partial =
        childRefs.length > 0
          ? msg.decomposePartialChildrenNote(childRefs.join(", "))
          : "";
    await Promise.resolve()
      .then(() => syncParentStatus(failureStatus()))
      .catch(() => {});
    await deps.issuePresenter
      .postWaitComment(
        repo,
        num,
        splitMsg.splitErrorWaitReason(msg.runLogSuffix(ctx.runUrl), partial),
        locale,
        WaitReasonCategory.ExecutionError,
        config.aiLabel,
      )
      .catch(() => {});
    return fail(
      ErrorCode.ExternalServiceError,
      err instanceof Error ? err.message : String(err),
    );
  }
}
