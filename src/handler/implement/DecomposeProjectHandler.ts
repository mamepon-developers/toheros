import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import * as dto from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import {
  buildClaudeUsageContext,
  type ILogger,
  Logger,
} from "../../../core/entities/utility/index.ts";
import * as vo from "../../../core/entities/vo/index.ts";
import {
  TemplateVariablesVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchNamingLogic } from "../../logic/interfaces/IBranchNamingLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDecompositionLogic } from "../../logic/interfaces/IDecompositionLogic.ts";
import type { IHierarchyTermLogic } from "../../logic/interfaces/IHierarchyTermLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IParentSplitLogic } from "../../logic/interfaces/IParentSplitLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { ISyncLogic } from "../../logic/interfaces/ISyncLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  DecomposeProjectContextDto,
  IDecomposeProjectHandler,
} from "../interfaces/IDecomposeProjectHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";
import * as sup from "./DecomposeProjectSupport.ts";
import { executeProjectSync } from "./DecomposeProjectSyncSupport.ts";
import { executeParentProjectSplit } from "./ParentProjectSplitSupport.ts";

const diffRepo = (flag?: { getValue(): boolean }): boolean =>
  flag?.getValue() ?? false;

@injectable()
export class DecomposeProjectHandler implements IDecomposeProjectHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.DecompositionLogic)
    private readonly decompositionLogic: IDecompositionLogic,
    @inject(DI_TYPES.SyncLogic) private readonly syncLogic: ISyncLogic,
    @inject(DI_TYPES.ParentSplitLogic)
    private readonly parentSplitLogic: IParentSplitLogic,
    @inject(DI_TYPES.BranchNamingLogic)
    private readonly branchNamingLogic: IBranchNamingLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.HierarchyTermLogic)
    @optional()
    private readonly hierarchyTerm?: IHierarchyTermLogic,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
  ) {}

  async handle(
    ctx: DecomposeProjectContextDto,
  ): Promise<LogicResult<dto.DecomposeProjectResultDto>> {
    const { config } = ctx,
      locale = config.locale.getValue(),
      msg = getMessages(locale),
      repo = ctx.issue.repository,
      num = ctx.issue.issueNumber,
      aiLabel = config.aiLabel.getValue(),
      g = config.guardrails;
    const latest = ctx.reloadLatestState ? await ctx.reloadLatestState() : null,
      issue = latest?.issue ?? ctx.issue,
      initialNodeId = latest?.issueNodeId?.getValue() ?? ctx.issueNodeId,
      latestEvents = latest?.issueEvents ?? ctx.issueEvents;
    if (
      this.decompositionLogic.resolveDecompositionMode({
        currentLabels: issue.labels,
        issueEvents: latestEvents,
        triggerLabel: ctx.triggerLabel,
      }) === "sync"
    ) {
      return executeProjectSync(
        {
          configLogic: this.configLogic,
          syncLogic: this.syncLogic,
          decompositionLogic: this.decompositionLogic,
          kanbanLogic: this.kanbanLogic,
          claudeRepo: this.claudeRepo,
          issuePresenter: this.issuePresenter,
          kanbanPresenter: this.kanbanPresenter,
          stateTransition: this.stateTransition,
          logger: this.logger,
        },
        ctx,
        latest,
      );
    }
    const eligibility =
      this.decompositionLogic.evaluateDecompositionEligibility({
        issueState: issue.state,
        issueBody: issue.body.getValue(),
        currentLabels: issue.labels,
        issueEvents: latest?.issueEvents ?? ctx.issueEvents,
        triggerLabel: ctx.triggerLabel,
        aiLabel: config.aiLabel,
        hasParent: latest ? latest.hasParent.getValue() : ctx.hasParent,
        existingSubIssueCount: latest
          ? latest.existingSubIssueCount.getValue()
          : ctx.existingSubIssueCount,
        parentInDifferentRepository: diffRepo(
          latest?.parentInDifferentRepository ??
            issue.parentInDifferentRepository,
        ),
      });
    if (!eligibility.eligible) {
      this.logger.info(
        `[decompose-project] Skipping #${num.getValue()}: ${eligibility.reason}`,
      );
      return sup.decomposeResult(vo.DecomposeProjectOutcomeVo.Skipped);
    }
    const configuredRole =
        (this.hierarchyTerm
          ? this.hierarchyTerm.resolveRepositoryRole(config.repositories)
          : undefined) ??
        this.configLogic.resolveRepositoryRole(config.repositories),
      role =
        !config.repositories?.role && (ctx.childRepositories?.length ?? 0) > 0
          ? vo.RepositoryHierarchyRoleVo.Parent
          : configuredRole,
      term = (text: string): string =>
        this.hierarchyTerm
          ? this.hierarchyTerm.localizeParentTerm(text, role)
          : role.localizeTerms(text),
      fromStatus = this.kanbanLogic.resolveLatestStatus(
        issue.labels,
        latest?.issueEvents ?? ctx.issueEvents,
        ctx.triggerLabel,
      ),
      groupTarget = this.stateTransition.resolveTargetStatus(
        "project-decomposer",
        fromStatus,
      );
    await this.kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber: num,
      ...configuredBoardOption(config.board),
      status: groupTarget,
    });
    const createdChildNumbers: vo.IssueNumber[] = [],
      createdChildRefs: string[] = [];
    try {
      const outRaw = await this.claudeRepo.runJson<unknown>({
        promptFileName: new TextVo("project-decomposer.md"),
        usageContext: buildClaudeUsageContext({
          stage: "Decompose",
          issue: num,
        }),
        tools: new TextVo(CLAUDE_TOOLS_READONLY),
        allowedTools: new TextVo(CLAUDE_TOOLS_READONLY),
        maxTurns: new vo.PositiveIntVo(CLAUDE_MAX_TURNS.PROJECT_DECOMPOSER),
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
          HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
            ctx.issueComments ?? [],
            undefined,
            locale,
          ),
          REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
          OUTPUT_LANGUAGE: config.language.getValue(),
          ALLOWED_RISK_CELLS: this.riskLogic.formatAllowedRiskCells(
            g.gate1.riskMatrix,
            locale,
          ),
          MAX_CHANGED_FILES: this.riskLogic.formatGate1Limit(
            g.gate1.maxChangedFiles,
            g.testDirs,
            locale,
          ),
          MAX_CHANGED_LINES: this.riskLogic.formatGate1Limit(
            g.gate1.maxChangedLines,
            g.testDirs,
            locale,
          ),
          PROTECTED_GLOBS:
            g.protectedGlobs.length > 0
              ? g.protectedGlobs.map((p) => p.getValue()).join(", ")
              : msg.none,
          TEST_DIRS: this.riskLogic.formatTestDirs(g.testDirs, locale),
        }),
      });
      const parsedOut = dto.unwrapParsed(
          dto.parseProjectDecomposerOutput(outRaw),
        ),
        out = {
          needs_human_decision: parsedOut.needsHumanDecision.getValue(),
          decision_reason: parsedOut.decisionReason?.getValue(),
          decomposition_summary: parsedOut.decompositionSummary?.getValue(),
          version_bump: parsedOut.versionBump?.getValue(),
        };
      const rawTasks = sup.toDecomposerRawTasks(parsedOut.tasks);
      // depends_on の番号はフィルタ後の rawTasks の順序（1 始まり）を基準に解釈する
      const graph =
        this.decompositionLogic.resolveChildTaskDependencyGraph(rawTasks);
      if (out.needs_human_decision === true || rawTasks.length === 0) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: num,
          ...configuredBoardOption(config.board),
          status: this.stateTransition.resolveFailureStatus(
            "project-decomposer",
            fromStatus,
          ),
        });
        await this.issuePresenter.postWaitComment(
          repo,
          num,
          sup.formatDecomposeDecisionWaitReason(
            out.decision_reason,
            aiLabel,
            msg,
            term,
          ),
          locale,
          WaitReasonCategory.HumanDecisionRequired,
          config.aiLabel,
          undefined,
          {
            decisionItems: parsedOut.decisionItems,
            resumeStatusLabel: `status:${groupTarget.getValue()}`,
          },
        );
        return sup.decomposeResult(vo.DecomposeProjectOutcomeVo.EscalatedWait);
      }
      let parentNodeId = initialNodeId;
      if (ctx.reloadLatestState) {
        const preWrite = await ctx.reloadLatestState(),
          preSubCount = preWrite.existingSubIssueCount.getValue();
        parentNodeId = preWrite.issueNodeId?.getValue() ?? parentNodeId;
        const recheck =
          preSubCount > 0
            ? {
                eligible: false,
                reason: `${preSubCount} sub-issue(s) already exist before write.`,
              }
            : this.decompositionLogic.evaluateDecompositionEligibility({
                issueState: preWrite.issue.state,
                issueBody: preWrite.issue.body.getValue(),
                currentLabels: preWrite.issue.labels,
                issueEvents: preWrite.issueEvents,
                triggerLabel: ctx.triggerLabel,
                aiLabel: config.aiLabel,
                hasParent: preWrite.hasParent.getValue(),
                existingSubIssueCount: preSubCount,
                parentInDifferentRepository: diffRepo(
                  preWrite.parentInDifferentRepository ??
                    preWrite.issue.parentInDifferentRepository,
                ),
              });
        if (!recheck.eligible) {
          this.logger.info(
            `[decompose-project] Aborting child creation for #${num.getValue()}: ${recheck.reason}`,
          );
          return sup.decomposeResult(
            vo.DecomposeProjectOutcomeVo.SkippedStaleState,
          );
        }
      }
      const parentSlug = repo.getValue().toLowerCase(),
        configuredChildren =
          ctx.childRepositories ??
          config.repositories?.children.map((c) => c.slug.getValue()) ??
          [],
        // status:projectgroup / status:taskgroup はいずれも同一リポジトリ内の Task サブ Issue へ分解する
        targets = this.decompositionLogic.resolveGroupDecompositionTargets({
          tasks: rawTasks,
          parentRepository: parentSlug,
          configuredChildren,
        }),
        projectBranch = this.branchNamingLogic.buildProjectBaseBranch(
          num,
          config.branches.projectBase,
        );
      await this.prPresenter.createRemoteBranchFromBase(
        repo,
        projectBranch,
        ctx.defaultBranch,
      );
      const branchNote = msg.projectIntegrationBranchNote(
        projectBranch.getValue(),
        ctx.defaultBranch.getValue(),
      );
      const fallbackWarnings = targets
        .map((t, i) =>
          t.unregistered && t.requested
            ? msg.decomposeUnregisteredRepoFallbackWarning(i + 1, t.requested)
            : "",
        )
        .filter(Boolean);

      const prepared = sup.prepareDecomposedChildTasks({
        rawTasks,
        targets,
        parentSlug,
        parentIssueNumber: num,
        config,
        locale,
        msg,
        decompositionLogic: this.decompositionLogic,
        issuePresenter: this.issuePresenter,
        localizeTerm: term,
      });
      const created: Array<{
        child: dto.ClientCreatedIssueDto;
        item: sup.PreparedDecomposedChildTask;
      }> = [];
      for (const item of prepared) {
        const child = await this.issuePresenter.createIssue(repo, {
          title: item.norm.title.getValue(),
          body: "",
        });
        createdChildNumbers.push(child.issueNumber);
        createdChildRefs.push(
          this.decompositionLogic.formatIssueReference(
            child.issueNumber,
            parentSlug,
            parentSlug,
          ),
        );
        await this.issuePresenter.linkSubIssue(repo, {
          parentIssueNumber: num,
          parentNodeId,
          childIssueNumber: child.issueNumber,
          childNodeId: child.nodeId,
          childDatabaseId: child.id,
        });
        created.push({ child, item });
      }
      const refOf = (i: number): string =>
        this.decompositionLogic.formatIssueReference(
          created[i].child.issueNumber,
          parentSlug,
          parentSlug,
        );
      const lines: string[] = [];
      for (const {
        child,
        item: { idx, norm, versionBump, body },
      } of created) {
        await this.issuePresenter.updateIssueBody(
          repo,
          child.issueNumber,
          body,
        );
        if (norm.aiEligible.getValue())
          await this.issuePresenter.addLabels(repo, child.issueNumber, [
            config.aiLabel,
          ]);
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: child.issueNumber,
          ...configuredBoardOption(config.board),
          status: norm.initialStatus,
          impact: norm.impact,
          severity: norm.severity,
        });
        await this.kanbanPresenter.syncVersionLabel(
          repo,
          child.issueNumber,
          versionBump,
        );
        const deps = graph.dependencies[idx] ?? [];
        lines.push(
          `${idx + 1}. ${refOf(idx)} ${norm.title.getValue()} — ${norm.aiEligible.getValue() ? `🤖 \`${aiLabel}\`` : msg.humanHandledBadge} (\`${norm.impact.getValue()} × ${norm.severity.getValue()}\`, Status: \`Backlog\`)${deps.length > 0 ? msg.decomposeDependsOnNote(deps.map(refOf).join(", ")) : ""}`,
        );
      }
      const baseBody = (
          ctx.reloadParentBody
            ? await ctx.reloadParentBody()
            : issue.body.getValue()
        ).trim(),
        summary = out.decomposition_summary?.trim() ?? "";
      const parentBump = vo.VersionBumpVo.fromValue(out.version_bump);
      await this.kanbanPresenter.syncVersionLabel(repo, num, parentBump);
      const section = sup.buildDecomposedParentSection({
        branchNote,
        parentBump,
        summary,
        lines,
        graph,
        refOf,
        msg,
      });
      // 統合 PR 行（作成前は「未作成」）は本文の先頭に置き、PR 作成後に同じ位置で置換される。
      const integrationPrLine =
        this.issuePresenter.formatProjectIntegrationPrLine(null, locale);
      await this.issuePresenter.updateIssueBody(
        repo,
        num,
        baseBody
          ? `${integrationPrLine}\n\n${baseBody}\n\n---\n\n${section}\n`
          : `${integrationPrLine}\n\n${section}\n`,
      );
      await this.issuePresenter.postComment(
        repo,
        num,
        sup.localizeDecomposeHeading(
          msg.decomposedCompleteComment(
            lines.length,
            branchNote,
            summary,
            lines.join("\n"),
          ),
          term,
        ) +
          (fallbackWarnings.length > 0
            ? `\n\n${fallbackWarnings.join("\n")}`
            : ""),
      );
      return ok(ErrorCode.Success, {
        outcome: vo.DecomposeProjectOutcomeVo.Decomposed,
        createdChildNumbers,
        integrationBranch: projectBranch,
      });
    } catch (err) {
      const partial =
        createdChildRefs.length > 0
          ? msg.decomposePartialChildrenNote(createdChildRefs.join(", "))
          : "";
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: num,
          ...configuredBoardOption(config.board),
          status: this.stateTransition.resolveFailureStatus(
            "project-decomposer",
            fromStatus,
          ),
        })
        .catch(() => {});
      await this.issuePresenter
        .postWaitComment(
          repo,
          num,
          term(
            msg.decomposeErrorWaitReason(msg.runLogSuffix(ctx.runUrl), partial),
          ),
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

  splitParent(
    ctx: DecomposeProjectContextDto,
  ): Promise<LogicResult<dto.DecomposeProjectResultDto>> {
    return executeParentProjectSplit(
      {
        parentSplitLogic: this.parentSplitLogic,
        decompositionLogic: this.decompositionLogic,
        issuePresenter: this.issuePresenter,
        kanbanPresenter: this.kanbanPresenter,
        stateTransition: this.stateTransition,
        logger: this.logger,
      },
      ctx,
    );
  }
}
