import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  getMessages,
  PROJECT_DECOMPOSED_MARKER,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type ClientCreatedIssueDto,
  type DecomposeProjectResultDto,
  parseProjectDecomposerOutput,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import { buildClaudeUsageContext } from "../../../core/entities/utility/index.ts";
import type { IssueNumber } from "../../../core/entities/vo/index.ts";
import {
  DecomposeProjectOutcomeVo,
  PositiveIntVo,
  RepositorySlug,
  TemplateVariablesVo,
  TextVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  ChildTaskDependencyGraphDto,
  IProjectLogic,
} from "../../logic/interfaces/IProjectLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  DecomposeProjectContextDto,
  IDecomposeProjectHandler,
} from "../interfaces/IDecomposeProjectHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

const stripHeading = (t?: string | null): string =>
  String(t ?? "")
    .trim()
    .replace(/^##\s*\d+\..*\r?\n+/, "")
    .trim();

@injectable()
export class DecomposeProjectHandler implements IDecomposeProjectHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.ProjectLogic) private readonly projectLogic: IProjectLogic,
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
  ) {}

  async handle(
    ctx: DecomposeProjectContextDto,
  ): Promise<LogicResult<DecomposeProjectResultDto>> {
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
      eligibility = this.projectLogic.evaluateDecompositionEligibility({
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
      });
    if (!eligibility.eligible) {
      console.info(
        `[decompose-project] Skipping #${num.getValue()}: ${eligibility.reason}`,
      );
      return ok(ErrorCode.Success, {
        outcome: DecomposeProjectOutcomeVo.Skipped,
        createdChildNumbers: [],
        integrationBranch: null,
      });
    }
    const fromStatus = this.kanbanLogic.resolveLatestStatus(
      issue.labels,
      latest?.issueEvents ?? ctx.issueEvents,
      ctx.triggerLabel,
    );
    await this.kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber: num,
      ...configuredBoardOption(config.board),
      status: this.stateTransition.resolveTargetStatus(
        "project-decomposer",
        fromStatus,
      ),
    });
    const createdChildNumbers: IssueNumber[] = [];
    try {
      const outRaw = await this.claudeRepo.runJson<unknown>({
        promptFileName: new TextVo("project-decomposer.md"),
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
      const parsedOut = unwrapParsed(parseProjectDecomposerOutput(outRaw)),
        out = {
          needs_human_decision: parsedOut.needsHumanDecision.getValue(),
          decision_reason: parsedOut.decisionReason?.getValue(),
          decomposition_summary: parsedOut.decompositionSummary?.getValue(),
          version_bump: parsedOut.versionBump?.getValue(),
        };
      const rawTasks = parsedOut.tasks
        .filter((t) => Boolean(t.title.getValue().trim()))
        .map((t) => ({
          title: t.title.getValue(),
          impact: t.impact?.getValue(),
          severity: t.severity?.getValue(),
          version_bump: t.versionBump?.getValue(),
          ai_eligible: t.aiEligible?.getValue(),
          spec_markdown: t.specMarkdown?.getValue(),
          depends_on: t.hasDependsOn.getValue()
            ? t.dependsOn.map((d) => d.getValue())
            : undefined,
          overview: t.overview?.getValue(),
          investigation: t.investigation?.getValue(),
          acceptance_criteria: t.acceptanceCriteria?.getValue(),
          test_plan: t.testPlan?.getValue(),
          risk_rationale: t.riskRationale?.getValue(),
          target_repository: t.targetRepository?.getValue(),
        }));
      // depends_on の番号はフィルタ後の rawTasks の順序（1 始まり）を基準に解釈する
      const graph = this.projectLogic.resolveChildTaskDependencyGraph(rawTasks);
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
          msg.decomposeNeedsDecisionReason(
            out.decision_reason || msg.decomposeNeedsDecisionDefault,
            aiLabel,
          ),
          locale,
          WaitReasonCategory.HumanDecisionRequired,
          config.aiLabel,
        );
        return ok(ErrorCode.Success, {
          outcome: DecomposeProjectOutcomeVo.EscalatedWait,
          createdChildNumbers: [],
          integrationBranch: null,
        });
      }
      let parentNodeId = initialNodeId;
      if (ctx.reloadLatestState) {
        const preWrite = await ctx.reloadLatestState(),
          preSubCount = preWrite.existingSubIssueCount.getValue();
        parentNodeId = preWrite.issueNodeId?.getValue() ?? parentNodeId;
        if (preSubCount > 0) {
          console.info(
            `[decompose-project] Aborting child creation for #${num.getValue()}: ${preSubCount} sub-issue(s) already exist before write.`,
          );
          return ok(ErrorCode.Success, {
            outcome: DecomposeProjectOutcomeVo.SkippedStaleState,
            createdChildNumbers: [],
            integrationBranch: null,
          });
        }
        const recheck = this.projectLogic.evaluateDecompositionEligibility({
          issueState: preWrite.issue.state,
          issueBody: preWrite.issue.body.getValue(),
          currentLabels: preWrite.issue.labels,
          issueEvents: preWrite.issueEvents,
          triggerLabel: ctx.triggerLabel,
          aiLabel: config.aiLabel,
          hasParent: preWrite.hasParent.getValue(),
          existingSubIssueCount: preSubCount,
        });
        if (!recheck.eligible) {
          console.info(
            `[decompose-project] Aborting child creation for #${num.getValue()}: ${recheck.reason}`,
          );
          return ok(ErrorCode.Success, {
            outcome: DecomposeProjectOutcomeVo.SkippedStaleState,
            createdChildNumbers: [],
            integrationBranch: null,
          });
        }
      }
      const parentSlug = repo.getValue().toLowerCase(),
        targets = rawTasks.map((raw) =>
          this.projectLogic.resolveTargetRepository(
            raw.target_repository,
            parentSlug,
            ctx.childRepositories ?? [],
          ),
        ),
        hasSelfTask = targets.some((t) => t.repository === parentSlug);
      // 自リポジトリ宛てタスクが 1 件以上ある場合のみ統合ブランチを作成する
      const projectBranch = hasSelfTask
        ? this.projectLogic.buildProjectBaseBranch(
            num,
            config.branches.projectBase,
          )
        : null;
      if (projectBranch) {
        await this.prPresenter.createRemoteBranchFromBase(
          repo,
          projectBranch,
          ctx.defaultBranch,
        );
      }
      const branchNote = projectBranch
        ? msg.projectIntegrationBranchNote(
            projectBranch.getValue(),
            ctx.defaultBranch.getValue(),
          )
        : "";
      const fallbackWarnings = targets
        .map((t, i) =>
          t.unregistered
            ? `⚠️ タスク ${i + 1}: 対象リポジトリ \`${t.requested}\` は未登録のため、本リポジトリへフォールバックして起票しました。`
            : "",
        )
        .filter(Boolean);

      const prepared = rawTasks.map((raw, idx) => {
        const norm = this.projectLogic.normalizeDecomposedChildTask(
          raw,
          g.gate1.riskMatrix,
        );
        const versionBump = VersionBumpVo.fromValue(raw.version_bump);
        const banner = !norm.aiEligible.getValue()
          ? msg.decomposeHumanTaskBanner(aiLabel)
          : "";
        const specVars = {
          AUTHOR_NOTES_BLOCK: msg.decomposeParentProjectNote(
            num.getValue(),
            idx + 1,
            rawTasks.length,
          ),
          HUMAN_DECISION_BANNER: banner,
          AI_LABEL: aiLabel,
          IMPACT: norm.impact.getValue(),
          SEVERITY: norm.severity.getValue(),
          VERSION_BUMP: versionBump.toLabel(),
          OVERVIEW_SECTION: stripHeading(raw.overview) || norm.title.getValue(),
          INVESTIGATION_SECTION:
            stripHeading(raw.investigation) || msg.noInvestigation,
          ACCEPTANCE_CRITERIA_SECTION:
            stripHeading(raw.acceptance_criteria) ||
            msg.defaultAcceptanceCriteriaLine(
              config.commands.typecheck.getValue(),
              config.commands.test.getValue(),
            ),
          TEST_PLAN_SECTION:
            stripHeading(raw.test_plan) ||
            msg.defaultTestPlanLine(config.commands.test.getValue()),
          RISK_RATIONALE_SECTION:
            stripHeading(raw.risk_rationale) ||
            `- Impact: ${norm.impact.getValue()} / Severity: ${norm.severity.getValue()}`,
        };
        const target = targets[idx].repository;
        // 他リポジトリ宛ては ai-spec-generated マーカーを含めない要件レベル本文にし、子側 write-spec を起動可能にする
        const body =
          target === parentSlug
            ? this.issuePresenter.renderSpecBody(specVars, locale)
            : [
                `## 概要\n\n${specVars.OVERVIEW_SECTION}`,
                `## 親 Issue\n\n${parentSlug}#${num.getValue()}（統合ドキュメントを参照。詳細仕様は本リポジトリの \`write-spec\` で策定します）`,
                `## 受け入れ観点メモ\n\n${specVars.ACCEPTANCE_CRITERIA_SECTION}`,
              ].join("\n\n");
        return {
          idx,
          norm,
          versionBump,
          target: new RepositorySlug(target),
          body,
        };
      });
      const created: Array<{
        child: ClientCreatedIssueDto;
        item: (typeof prepared)[number];
      }> = [];
      for (const item of prepared) {
        const child = await this.issuePresenter.createIssue(item.target, {
          title: item.norm.title.getValue(),
          body: "",
        });
        createdChildNumbers.push(child.issueNumber);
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
        this.projectLogic.formatIssueReference(
          created[i].child.issueNumber,
          created[i].item.target.getValue(),
          parentSlug,
        );
      const lines: string[] = [];
      for (const {
        child,
        item: { idx, norm, versionBump, body, target },
      } of created) {
        await this.issuePresenter.updateIssueBody(
          target,
          child.issueNumber,
          body,
        );
        if (norm.aiEligible.getValue())
          await this.issuePresenter.addLabels(target, child.issueNumber, [
            config.aiLabel,
          ]);
        await this.kanbanPresenter.syncIssueLabels({
          repository: target,
          issueNumber: child.issueNumber,
          ...configuredBoardOption(config.board),
          status: norm.initialStatus,
          impact: norm.impact,
          severity: norm.severity,
        });
        await this.kanbanPresenter.syncVersionLabel(
          target,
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
      const parentBump = VersionBumpVo.fromValue(out.version_bump);
      await this.kanbanPresenter.syncVersionLabel(repo, num, parentBump);
      const section = [
        PROJECT_DECOMPOSED_MARKER,
        msg.decomposedSubIssuesHeading,
        branchNote ? `${branchNote}\n` : "",
        `**Version impact (SemVer)**: \`${parentBump.toLabel()}\`\n`,
        summary ? `${summary}\n` : "",
        ...lines,
        ...this.renderCriticalPath(graph, refOf, msg),
      ]
        .filter(Boolean)
        .join("\n");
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
        msg.decomposedCompleteComment(
          lines.length,
          branchNote,
          summary,
          lines.join("\n"),
        ) +
          (fallbackWarnings.length > 0
            ? `\n\n${fallbackWarnings.join("\n")}`
            : ""),
      );
      return ok(ErrorCode.Success, {
        outcome: DecomposeProjectOutcomeVo.Decomposed,
        createdChildNumbers,
        integrationBranch: projectBranch,
      });
    } catch (err) {
      const partial =
        createdChildNumbers.length > 0
          ? msg.decomposePartialChildrenNote(
              createdChildNumbers.map((n) => `#${n.getValue()}`).join(", "),
            )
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
          msg.decomposeErrorWaitReason(msg.runLogSuffix(ctx.runUrl), partial),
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

  /** 子 Issue 一覧の後に置くクリティカルパス見出し・行・Mermaid 依存グラフを生成する。 */
  private renderCriticalPath(
    graph: ChildTaskDependencyGraphDto,
    refOf: (i: number) => string,
    msg: ReturnType<typeof getMessages>,
  ): string[] {
    const path = graph.criticalPath;
    if (path.length === 0) return [];
    const node = (i: number): string => `T${i + 1}["${refOf(i)}"]`;
    const mermaid = [
      "\n```mermaid",
      "flowchart LR",
      ...graph.dependencies.flatMap((deps, i) =>
        deps.length > 0
          ? deps.map((d) => `  ${node(d)} --> ${node(i)}`)
          : graph.dependencies.some((ds) => ds.includes(i))
            ? []
            : [`  ${node(i)}`],
      ),
      "  classDef critical stroke:#d73a49,stroke-width:3px",
      `  class ${path.map((i) => `T${i + 1}`).join(",")} critical`,
      "```",
    ];
    return [
      `\n${msg.decomposeCriticalPathHeading}`,
      msg.decomposeCriticalPathLine(path.map(refOf).join(" → "), path.length),
      ...mermaid,
    ];
  }
}
