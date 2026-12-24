import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type DecisionItemDto,
  type DecomposeProjectLatestStateDto,
  type DecomposeProjectResultDto,
  type ProjectSyncOutputDto,
  parseProjectSyncOutput,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import {
  buildSyncChildMarker,
  buildSyncedParentSection,
  getSyncMessages,
  renderSyncAssessmentBlock,
  renderSyncedChildIssueBody,
  stripProjectSyncedSection,
} from "../../../core/entities/i18n/index.ts";
import {
  buildClaudeUsageContext,
  type ILogger,
  toOptionalLabelName,
} from "../../../core/entities/utility/index.ts";
import type { IssueNumber } from "../../../core/entities/vo/index.ts";
import {
  DecomposeProjectOutcomeVo,
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDecompositionLogic } from "../../logic/interfaces/IDecompositionLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type {
  ExistingSyncedIssue,
  ISyncLogic,
  RawSyncTargetInput,
} from "../../logic/interfaces/ISyncLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { DecomposeProjectContextDto } from "../interfaces/IDecomposeProjectHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

export type ProjectSyncDependencies = {
  readonly configLogic: IConfigLogic;
  readonly syncLogic: ISyncLogic;
  readonly decompositionLogic: IDecompositionLogic;
  readonly kanbanLogic: IKanbanLogic;
  readonly claudeRepo: IClaudeRepository;
  readonly issuePresenter: IIssuePresenter;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly stateTransition: IStateTransitionLogic;
  readonly logger: ILogger;
};

export const toRawSyncTargets = (
  targets: ProjectSyncOutputDto["targets"],
): RawSyncTargetInput[] =>
  targets.map((t) => ({
    target_repository: t.targetRepository.getValue(),
    title: t.title.getValue(),
    impact: t.impact?.getValue(),
    severity: t.severity?.getValue(),
    version_bump: t.versionBump?.getValue(),
    overview: t.overview?.getValue(),
    acceptance_criteria: t.acceptanceCriteria?.getValue(),
  }));

export function formatSyncedChildLine(input: {
  readonly index: number;
  readonly repository: string;
  readonly issueNumber: number;
  readonly title: string;
  readonly badge?: string;
}): string {
  const ref = `${input.repository.trim().toLowerCase()}#${input.issueNumber}`,
    marker = buildSyncChildMarker(ref),
    titlePart = input.title.trim() ? ` ${input.title.trim()}` : "",
    badgePart = input.badge ? ` — ${input.badge}` : "";
  return `${input.index + 1}. ${ref}${titlePart}${badgePart} ${marker}`;
}

export function buildMergedSyncedChildLines(input: {
  readonly existing: readonly ExistingSyncedIssue[];
  readonly created: readonly {
    readonly repository: string;
    readonly issueNumber: number;
    readonly title: string;
    readonly impact: string;
    readonly severity: string;
  }[];
  readonly humanHandledBadge: string;
}): {
  readonly allLines: readonly string[];
  readonly newLines: readonly string[];
} {
  const entries: Array<{
    readonly repository: string;
    readonly issueNumber: number;
    readonly title: string;
    readonly badge?: string;
  }> = [
    ...input.existing.map((e) => ({
      repository: e.repository,
      issueNumber: e.issueNumber,
      title: e.title,
    })),
    ...input.created.map((c) => ({
      repository: c.repository,
      issueNumber: c.issueNumber,
      title: c.title,
      badge: `${input.humanHandledBadge} (\`${c.impact} × ${c.severity}\`, Status: \`Backlog\`)`,
    })),
  ];
  return {
    allLines: entries.map((entry, idx) =>
      formatSyncedChildLine({
        index: idx,
        repository: entry.repository,
        issueNumber: entry.issueNumber,
        title: entry.title,
        badge: entry.badge,
      }),
    ),
    newLines: input.created.map((entry, idx) =>
      formatSyncedChildLine({
        index: idx,
        repository: entry.repository,
        issueNumber: entry.issueNumber,
        title: entry.title,
        badge: `${input.humanHandledBadge} (\`${entry.impact} × ${entry.severity}\`, Status: \`Backlog\`)`,
      }),
    ),
  };
}

const diffRepo = (flag?: { getValue(): boolean }): boolean =>
  flag?.getValue() ?? false;

export async function executeProjectSync(
  deps: ProjectSyncDependencies,
  ctx: DecomposeProjectContextDto,
  latest: DecomposeProjectLatestStateDto | null,
): Promise<LogicResult<DecomposeProjectResultDto>> {
  const { config } = ctx,
    locale = config.locale.getValue(),
    msg = getMessages(locale),
    syncMsg = getSyncMessages(locale),
    repo = ctx.issue.repository,
    num = ctx.issue.issueNumber,
    issue = latest?.issue ?? ctx.issue,
    initialNodeId = latest?.issueNodeId?.getValue() ?? ctx.issueNodeId,
    triggerLabelVo = toOptionalLabelName(ctx.triggerLabel),
    waitStatus =
      deps.stateTransition.resolveFailureStatus("project-decomposer"),
    eligibility = deps.syncLogic.evaluateSyncEligibility({
      issueState: issue.state,
      currentLabels: issue.labels,
      issueEvents: latest?.issueEvents ?? ctx.issueEvents,
      triggerLabel: triggerLabelVo,
      hasParent: latest ? latest.hasParent.getValue() : ctx.hasParent,
      parentInDifferentRepository: diffRepo(
        latest?.parentInDifferentRepository ??
          issue.parentInDifferentRepository,
      ),
    });
  if (!eligibility.eligible) {
    deps.logger.info(
      `[decompose-project] Skipping sync #${num.getValue()}: ${eligibility.reason}`,
    );
    return ok(ErrorCode.Success, {
      outcome: DecomposeProjectOutcomeVo.Skipped,
      createdChildNumbers: [],
      integrationBranch: null,
    });
  }
  const escalateWait = async (
    reason: string,
    decisionItems?: readonly DecisionItemDto[],
  ): Promise<LogicResult<DecomposeProjectResultDto>> => {
    await deps.kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber: num,
      ...configuredBoardOption(config.board),
      status: waitStatus,
    });
    await deps.issuePresenter.postWaitComment(
      repo,
      num,
      reason,
      locale,
      WaitReasonCategory.HumanDecisionRequired,
      config.aiLabel,
      undefined,
      {
        decisionItems,
        resumeStatusLabel: "status:sync",
      },
    );
    return ok(ErrorCode.Success, {
      outcome: DecomposeProjectOutcomeVo.EscalatedWait,
      createdChildNumbers: [],
      integrationBranch: null,
    });
  };
  const parentSlug = repo.getValue().toLowerCase(),
    configuredChildren = deps.syncLogic.normalizeSyncChildRepositories(
      parentSlug,
      ctx.childRepositories ??
        config.repositories?.children.map((c) => c.slug.getValue()) ??
        [],
    );
  if (configuredChildren.length === 0) {
    return escalateWait(syncMsg.emptyChildrenWaitReason);
  }
  const initialExisting = deps.syncLogic.extractExistingSyncedIssues({
    parentRepository: parentSlug,
    parentBody: issue.body,
    existingSubIssues: latest?.existingSubIssues ?? ctx.existingSubIssues,
    configuredChildren,
  });
  if (
    initialExisting.length >= configuredChildren.length &&
    configuredChildren.every((c) =>
      initialExisting.some((e) => e.repository === c),
    )
  ) {
    deps.logger.info(
      `[decompose-project] Skipping sync #${num.getValue()}: all configured child repositories already have synced issues.`,
    );
    return ok(ErrorCode.Success, {
      outcome: DecomposeProjectOutcomeVo.Skipped,
      createdChildNumbers: [],
      integrationBranch: null,
    });
  }
  const createdChildNumbers: IssueNumber[] = [],
    createdChildRefs: string[] = [];
  try {
    const outRaw = await deps.claudeRepo.runJson<unknown>({
      promptFileName: new TextVo("project-sync.md"),
      usageContext: buildClaudeUsageContext({
        stage: "Decompose",
        issue: num,
      }),
      tools: new TextVo(CLAUDE_TOOLS_READONLY),
      allowedTools: new TextVo(CLAUDE_TOOLS_READONLY),
      maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.PROJECT_DECOMPOSER),
      model: new TextVo(
        config.anthropic?.models?.projectDecomposer?.getValue() ??
          CLAUDE_DEFAULT_MODELS.projectDecomposer,
      ),
      effort: config.anthropic?.efforts?.projectDecomposer,
      maxBudgetUsd: config.anthropic?.maxBudgetUsd?.projectDecomposer,
      oidcConfig: config.anthropic?.oidc,
      variables: TemplateVariablesVo.fromPlain({
        ISSUE_TITLE: issue.title.getValue(),
        ISSUE_BODY: issue.body.getValue().trim() || msg.noBody,
        HUMAN_COMMENTS: deps.kanbanLogic.formatHumanIssueComments(
          ctx.issueComments ?? [],
          undefined,
          locale,
        ),
        REPO_CONFIG_JSON: deps.configLogic.buildPromptRepoConfigJson(config),
        OUTPUT_LANGUAGE: config.language.getValue(),
      }),
    });
    const parsedOut = unwrapParsed(parseProjectSyncOutput(outRaw));
    if (parsedOut.needsHumanDecision.getValue()) {
      return escalateWait(
        syncMsg.needsDecisionWaitReason(parsedOut.decisionReason?.getValue()),
        parsedOut.decisionItems,
      );
    }
    let parentNodeId = initialNodeId,
      parentSnapshot = issue,
      existingSynced = initialExisting;
    if (ctx.reloadLatestState) {
      const preWrite = await ctx.reloadLatestState(),
        recheck = deps.syncLogic.evaluateSyncEligibility({
          issueState: preWrite.issue.state,
          currentLabels: preWrite.issue.labels,
          issueEvents: preWrite.issueEvents,
          triggerLabel: triggerLabelVo,
          hasParent: preWrite.hasParent.getValue(),
          parentInDifferentRepository: diffRepo(
            preWrite.parentInDifferentRepository ??
              preWrite.issue.parentInDifferentRepository,
          ),
        });
      if (!recheck.eligible) {
        deps.logger.info(
          `[decompose-project] Aborting sync child creation for #${num.getValue()}: ${recheck.reason}`,
        );
        return ok(ErrorCode.Success, {
          outcome: DecomposeProjectOutcomeVo.SkippedStaleState,
          createdChildNumbers: [],
          integrationBranch: null,
        });
      }
      parentNodeId = preWrite.issueNodeId?.getValue() ?? parentNodeId;
      parentSnapshot = preWrite.issue;
      existingSynced = deps.syncLogic.extractExistingSyncedIssues({
        parentRepository: parentSlug,
        parentBody: preWrite.issue.body,
        existingSubIssues: preWrite.existingSubIssues ?? ctx.existingSubIssues,
        configuredChildren,
      });
    }
    const plan = deps.syncLogic.planSyncTargetIssues({
      rawTargets: toRawSyncTargets(parsedOut.targets),
      parentRepository: parentSlug,
      configuredChildren,
      alreadySyncedRepositories: existingSynced.map((e) => e.repository),
    });
    if (plan.toCreate.length === 0) {
      if (plan.skippedExistingRepositories.length > 0) {
        deps.logger.info(
          `[decompose-project] Skipping sync #${num.getValue()}: impacted repositories (${plan.skippedExistingRepositories.join(", ")}) already have synced issues.`,
        );
        return ok(ErrorCode.Success, {
          outcome: DecomposeProjectOutcomeVo.Skipped,
          createdChildNumbers: [],
          integrationBranch: null,
        });
      }
      const detailParts = [
        parsedOut.decisionReason?.getValue()?.trim() ||
          parsedOut.syncSummary?.getValue()?.trim() ||
          "",
        plan.ignoredUnregisteredRepositories.length > 0
          ? syncMsg.unregisteredIgnoredWarning(
              plan.ignoredUnregisteredRepositories,
            )
          : "",
      ].filter(Boolean);
      return escalateWait(
        syncMsg.noImpactedReposWaitReason(detailParts.join("\n\n")),
        parsedOut.decisionItems,
      );
    }
    const parentRef = `${parentSlug}#${num.getValue()}`,
      // 親の version ラベルを AI 判定値へ付け替える前に、全子 Issue 共通の値を解決する
      assessmentBlock = renderSyncAssessmentBlock({
        assessment: deps.syncLogic.resolveSyncParentAssessment({
          parentBody: parentSnapshot.body,
          parentLabels: parentSnapshot.labels,
        }),
        aiLabel: config.aiLabel.getValue(),
        locale,
      }),
      createdMeta: Array<{
        readonly repository: string;
        readonly issueNumber: number;
        readonly title: string;
        readonly impact: string;
        readonly severity: string;
      }> = [];
    for (const item of plan.toCreate) {
      const target = item.targetRepository,
        targetSlug = target.getValue().toLowerCase(),
        initialChildStatus =
          deps.decompositionLogic.normalizeDecomposedChildTask(
            {
              title: item.title.getValue(),
              impact: item.impact.getValue(),
              severity: item.severity.getValue(),
              ai_eligible: false,
            },
            config.guardrails.gate1.riskMatrix,
          ).initialStatus,
        childBody = renderSyncedChildIssueBody({
          parentRef,
          overview: item.overview,
          acceptanceCriteria:
            item.acceptanceCriteria ||
            msg.defaultAcceptanceCriteriaLine(
              config.commands.typecheck.getValue(),
              config.commands.test.getValue(),
            ),
          msg,
          assessmentBlock,
        }),
        child = await deps.issuePresenter.createIssue(target, {
          title: item.title.getValue(),
          body: childBody,
        });
      createdChildNumbers.push(child.issueNumber);
      createdChildRefs.push(`${targetSlug}#${child.issueNumber.getValue()}`);
      await deps.issuePresenter.linkSubIssue(repo, {
        parentIssueNumber: num,
        parentNodeId,
        childIssueNumber: child.issueNumber,
        childNodeId: child.nodeId,
        childDatabaseId: child.id,
        childRepository: target,
      });
      const childBoard = config.board
        ? { ...config.board, projectNumber: null }
        : config.board;
      await deps.kanbanPresenter.syncIssueLabels({
        repository: target,
        issueNumber: child.issueNumber,
        ...configuredBoardOption(childBoard),
        status: initialChildStatus,
        impact: item.impact,
        severity: item.severity,
      });
      await deps.kanbanPresenter.syncVersionLabel(
        target,
        child.issueNumber,
        item.versionBump,
      );
      createdMeta.push({
        repository: targetSlug,
        issueNumber: child.issueNumber.getValue(),
        title: item.title.getValue(),
        impact: item.impact.getValue(),
        severity: item.severity.getValue(),
      });
    }
    const rawParentBody = ctx.reloadParentBody
        ? await ctx.reloadParentBody()
        : issue.body.getValue(),
      baseBody = stripProjectSyncedSection(rawParentBody),
      summary = parsedOut.syncSummary?.getValue().trim() ?? "",
      parentBump = VersionBumpVo.fromValue(parsedOut.versionBump?.getValue());
    await deps.kanbanPresenter.syncVersionLabel(repo, num, parentBump);
    const { allLines, newLines } = buildMergedSyncedChildLines({
        existing: existingSynced,
        created: createdMeta,
        humanHandledBadge: msg.humanHandledBadge,
      }),
      section = buildSyncedParentSection({
        parentBump,
        summary,
        lines: allLines,
        syncMsg,
      });
    await deps.issuePresenter.updateIssueBody(
      repo,
      num,
      baseBody ? `${baseBody}\n\n---\n\n${section}\n` : `${section}\n`,
    );
    const unregisteredNote =
      plan.ignoredUnregisteredRepositories.length > 0
        ? `\n\n${syncMsg.unregisteredIgnoredWarning(plan.ignoredUnregisteredRepositories)}`
        : "";
    await deps.issuePresenter.postComment(
      repo,
      num,
      syncMsg.syncCompleteComment(
        newLines.length,
        summary,
        newLines.join("\n"),
      ) + unregisteredNote,
    );
    return ok(ErrorCode.Success, {
      outcome: DecomposeProjectOutcomeVo.Decomposed,
      createdChildNumbers,
      integrationBranch: null,
    });
  } catch (err) {
    const partial =
      createdChildRefs.length > 0
        ? msg.decomposePartialChildrenNote(createdChildRefs.join(", "))
        : "";
    await deps.kanbanPresenter
      .syncIssueLabels({
        repository: repo,
        issueNumber: num,
        ...configuredBoardOption(config.board),
        status: waitStatus,
      })
      .catch(() => {});
    await deps.issuePresenter
      .postWaitComment(
        repo,
        num,
        syncMsg.syncErrorWaitReason(msg.runLogSuffix(ctx.runUrl), partial),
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
