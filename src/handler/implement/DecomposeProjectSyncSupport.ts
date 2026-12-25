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
  appendSyncSupplement,
  buildSyncChildMarker,
  buildSyncedParentSection,
  getSyncMessages,
  renderSyncAssessmentBlock,
  renderSyncedChildIssueBody,
  renderVerbatimSyncedChildIssueBody,
  stripProjectSyncedSection,
} from "../../../core/entities/i18n/index.ts";
import {
  buildClaudeUsageContext,
  type ILogger,
  toOptionalLabelName,
} from "../../../core/entities/utility/index.ts";
import type {
  IssueNumber,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
import {
  DecomposeProjectOutcomeVo,
  PositiveIntVo,
  RepositorySlug,
  TemplateVariablesVo,
  TextVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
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
import {
  determineSyncImpact,
  summarizeSyncSupplement,
} from "./DecomposeProjectSyncAi.ts";

export type ProjectSyncDependencies = {
  readonly configLogic: IConfigLogic;
  readonly syncLogic: ISyncLogic;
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
    backlogStatus = deps.stateTransition.resolveTargetStatus("spec-writer"),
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
  const skipAlreadySynced = (
    repositories: readonly string[],
  ): LogicResult<DecomposeProjectResultDto> => {
    deps.logger.info(
      `[decompose-project] Skipping sync #${num.getValue()}: impacted repositories (${repositories.join(", ")}) already have synced issues.`,
    );
    return ok(ErrorCode.Success, {
      outcome: DecomposeProjectOutcomeVo.Skipped,
      createdChildNumbers: [],
      integrationBranch: null,
    });
  };
  const escalateNoImpact = (
    out: ProjectSyncOutputDto,
    ignored: readonly string[],
  ): Promise<LogicResult<DecomposeProjectResultDto>> =>
    escalateWait(
      syncMsg.noImpactedReposWaitReason(
        [
          out.decisionReason?.getValue()?.trim() ||
            out.syncSummary?.getValue()?.trim() ||
            "",
          ignored.length > 0 ? syncMsg.unregisteredIgnoredWarning(ignored) : "",
        ]
          .filter(Boolean)
          .join("\n\n"),
      ),
      out.decisionItems,
    );
  const escalateDecision = (
    out: ProjectSyncOutputDto,
  ): Promise<LogicResult<DecomposeProjectResultDto>> =>
    escalateWait(
      syncMsg.needsDecisionWaitReason(out.decisionReason?.getValue()),
      out.decisionItems,
    );
  const planTargets = (
    out: ProjectSyncOutputDto,
    alreadySynced: readonly string[],
  ) =>
    deps.syncLogic.planSyncTargetIssues({
      rawTargets: toRawSyncTargets(out.targets),
      parentRepository: parentSlug,
      configuredChildren,
      alreadySyncedRepositories: alreadySynced,
    });
  try {
    const humanComments = deps.kanbanLogic.formatHumanIssueComments(
        ctx.issueComments ?? [],
        undefined,
        locale,
      ),
      variables = {
        ISSUE_TITLE: issue.title.getValue(),
        ISSUE_BODY: issue.body.getValue().trim() || msg.noBody,
        HUMAN_COMMENTS: humanComments,
        REPO_CONFIG_JSON: deps.configLogic.buildPromptRepoConfigJson(config),
      },
      haikuInput = (repositories: readonly string[]) => ({
        claudeRepo: deps.claudeRepo,
        config,
        issueNumber: num,
        variables: {
          ...variables,
          CHILD_REPOSITORIES: repositories.join(", "),
        },
      });
    let impacted = configuredChildren,
      triage: ProjectSyncOutputDto | null = null,
      ignoredUnregistered: readonly string[] = [];
    if (configuredChildren.length > 1) {
      triage = await determineSyncImpact(haikuInput(configuredChildren));
      if (triage.needsHumanDecision.getValue()) return escalateDecision(triage);
      const triaged = planTargets(triage, []);
      ignoredUnregistered = triaged.ignoredUnregisteredRepositories;
      impacted = triaged.toCreate.map((t) => t.targetRepository.getValue());
      if (impacted.length === 0)
        return escalateNoImpact(triage, ignoredUnregistered);
      if (
        impacted.every((r) => initialExisting.some((e) => e.repository === r))
      )
        return skipAlreadySynced(impacted);
    }
    // 起票先が 1 つなら分割・再要約をせず、親の内容をそのまま引き継ぐ
    let split: ProjectSyncOutputDto | null = null;
    if (impacted.length > 1) {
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
          ...variables,
          HUMAN_COMMENTS: `${humanComments}\n\n${syncMsg.splitPreservationRules(impacted)}`,
          OUTPUT_LANGUAGE: config.language.getValue(),
        }),
      });
      split = unwrapParsed(parseProjectSyncOutput(outRaw));
      if (split.needsHumanDecision.getValue()) return escalateDecision(split);
    }
    const supplement =
      humanComments === msg.noSupplementalComments
        ? ""
        : await summarizeSyncSupplement(haikuInput(impacted));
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
    const parentRef = `${parentSlug}#${num.getValue()}`,
      // 親の version ラベルを AI 判定値へ付け替える前に、全子 Issue 共通の値を解決する
      assessment = deps.syncLogic.resolveSyncParentAssessment({
        parentBody: parentSnapshot.body,
        parentLabels: parentSnapshot.labels,
      }),
      assessmentBlock = renderSyncAssessmentBlock({
        assessment,
        aiLabel: config.aiLabel.getValue(),
        locale,
      }),
      syncedRepositories = existingSynced.map((e) => e.repository),
      drafts: Array<{
        readonly targetRepository: RepositorySlug;
        readonly title: string;
        readonly body: string;
        readonly impact: RiskImpact | null;
        readonly severity: RiskSeverity | null;
        readonly versionBump: VersionBumpVo | null;
      }> = [];
    if (split) {
      const plan = planTargets(split, syncedRepositories);
      ignoredUnregistered = [
        ...new Set([
          ...ignoredUnregistered,
          ...plan.ignoredUnregisteredRepositories,
        ]),
      ];
      if (plan.toCreate.length === 0)
        return plan.skippedExistingRepositories.length > 0
          ? skipAlreadySynced(plan.skippedExistingRepositories)
          : escalateNoImpact(split, ignoredUnregistered);
      for (const item of plan.toCreate)
        drafts.push({
          ...item,
          title: item.title.getValue(),
          body: renderSyncedChildIssueBody({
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
        });
    } else {
      const target = impacted[0] ?? "";
      if (syncedRepositories.includes(target))
        return skipAlreadySynced(impacted);
      // 本文に評価表があればそのまま引き継がれるため、表示ブロックを重ねない
      const inBody = deps.syncLogic.resolveSyncParentAssessment({
        parentBody: parentSnapshot.body,
      });
      drafts.push({
        ...assessment,
        targetRepository: new RepositorySlug(target),
        title: parentSnapshot.title.getValue(),
        body: renderVerbatimSyncedChildIssueBody({
          parentRef,
          parentBody: parentSnapshot.body.getValue(),
          syncMsg,
          assessmentBlock:
            inBody.impact || inBody.severity ? "" : assessmentBlock,
        }),
      });
    }
    const createdMeta: Array<{
      readonly repository: string;
      readonly issueNumber: number;
      readonly title: string;
      readonly impact: string;
      readonly severity: string;
    }> = [];
    for (const item of drafts) {
      const target = item.targetRepository,
        targetSlug = target.getValue().toLowerCase(),
        child = await deps.issuePresenter.createIssue(target, {
          title: item.title,
          body: appendSyncSupplement(item.body, supplement, syncMsg),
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
        status: backlogStatus,
        impact: item.impact,
        severity: item.severity,
      });
      if (item.versionBump)
        await deps.kanbanPresenter.syncVersionLabel(
          target,
          child.issueNumber,
          item.versionBump,
        );
      createdMeta.push({
        repository: targetSlug,
        issueNumber: child.issueNumber.getValue(),
        title: item.title,
        impact: item.impact?.getValue() ?? "-",
        severity: item.severity?.getValue() ?? "-",
      });
    }
    const rawParentBody = ctx.reloadParentBody
        ? await ctx.reloadParentBody()
        : issue.body.getValue(),
      baseBody = stripProjectSyncedSection(rawParentBody),
      summary = (split ?? triage)?.syncSummary?.getValue().trim() ?? "",
      parentBump = split
        ? VersionBumpVo.fromValue(split.versionBump?.getValue())
        : assessment.versionBump;
    if (split && parentBump)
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
      ignoredUnregistered.length > 0
        ? `\n\n${syncMsg.unregisteredIgnoredWarning(ignoredUnregistered)}`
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
