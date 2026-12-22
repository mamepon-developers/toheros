import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_NONE,
  CLAUDE_TOOLS_READONLY,
  getMessages,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type DecisionItemDto,
  parseDecisionItems,
  parseSpecWriterOutput,
  unwrapParsed,
  type WriteSpecResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import { renderUnifiedHumanDecisionComment } from "../../../core/entities/i18n/index.ts";
import { buildClaudeUsageContext } from "../../../core/entities/utility/index.ts";
import {
  PositiveIntVo,
  RiskImpact,
  RiskSeverity,
  TemplateVariablesVo,
  TextVo,
  VersionBumpVo,
  WriteSpecOutcomeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  IWriteSpecHandler,
  WriteSpecContextDto,
} from "../interfaces/IWriteSpecHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

const stripHeading = (t?: string | null): string =>
  String(t ?? "")
    .trim()
    .replace(/^##\s*\d+\..*\r?\n+/, "")
    .trim();
const stripHtmlComments = (t?: string | null): string =>
  String(t ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!--[\s\S]*$/, "");

@injectable()
export class WriteSpecHandler implements IWriteSpecHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
  ) {}

  private async postUnifiedHumanDecision(
    ctx: WriteSpecContextDto,
    reason: string,
    category: WaitReasonCategory,
    options: {
      readonly statusLabel: string;
      readonly decisionItems?: readonly DecisionItemDto[];
      readonly resumeStatusLabel: string;
    },
  ): Promise<void> {
    const { issue, config } = ctx,
      repo = issue.repository,
      num = issue.issueNumber,
      locale = config.locale.getValue();
    if (typeof this.issuePresenter.postWaitComment === "function") {
      await this.issuePresenter.postWaitComment(
        repo,
        num,
        reason,
        locale,
        category,
        config.aiLabel,
        undefined,
        options,
      );
      return;
    }
    await Promise.resolve(
      this.issuePresenter.addLabels?.(repo, num, [
        LABEL_HUMAN_DECISION_REQUIRED,
      ]),
    ).catch(() => {});
    await Promise.resolve(
      this.issuePresenter.removeAiLabel?.(repo, num, config.aiLabel),
    ).catch(() => {});
    await this.issuePresenter.postComment(
      repo,
      num,
      renderUnifiedHumanDecisionComment({
        locale,
        reason,
        statusLabel: options.statusLabel,
        categoryLabel: getMessages(locale).waitReasonLabels[category],
        decisionItems: options.decisionItems,
        humanDecisionLabel: LABEL_HUMAN_DECISION_REQUIRED,
        aiLabel: config.aiLabel.getValue(),
        resumeStatusLabel: options.resumeStatusLabel,
      }),
    );
  }

  async handle(
    ctx: WriteSpecContextDto,
  ): Promise<LogicResult<WriteSpecResultDto>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      msg = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber,
      aiLabel = config.aiLabel.getValue();
    const elig = this.riskLogic.evaluateSpecWriteEligibility({
      eventAction: ctx.eventAction,
      issueState: issue.state,
      issueBody: issue.body.getValue(),
      currentLabels: issue.labels,
      issueEvents: ctx.issueEvents,
      aiLabel: config.aiLabel,
      hasParent: ctx.hasParent,
      subIssueCount: ctx.subIssueCount,
      parentInDifferentRepository:
        issue.parentInDifferentRepository?.getValue() ?? false,
      locale,
    });
    if (!elig.eligible) {
      return ok(ErrorCode.Success, {
        outcome: WriteSpecOutcomeVo.Skipped,
        status: elig.effectiveStatus,
      });
    }
    // status:* ラベルは Claude 完了後（または catch 内）の 1 回に集約し、
    // 本文未記載の段階で labeled イベント（spec-writer / kanban-sync）を誘発しない。
    try {
      const authorNotes = stripHtmlComments(issue.body.getValue()).trim(),
        g = config.guardrails,
        isValidRiskStr = (v: unknown): v is string =>
          typeof v === "string" && /^(low|medium|high)$/i.test(v.trim());
      let deciderImpact: RiskImpact | null = null,
        deciderSeverity: RiskSeverity | null = null;
      if (g.decision.enabled.getValue()) {
        // レイヤー 3（Decision）: 起草前に人間判断の要否と初期リスク見積もりを軽量モデルで判定する。
        const deciderRaw = await this.claudeRepo.runJson<unknown>({
          promptFileName: new TextVo("spec-decider.md"),
          usageContext: buildClaudeUsageContext({ stage: "Spec", issue: num }),
          tools: new TextVo(CLAUDE_TOOLS_NONE),
          allowedTools: new TextVo(CLAUDE_TOOLS_NONE),
          maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS_TOOLLESS),
          model: new TextVo(
            config.anthropic?.models?.specDecider?.getValue() ??
              CLAUDE_DEFAULT_MODELS.specDecider,
          ),
          effort: config.anthropic?.efforts?.specDecider,
          maxBudgetUsd: config.anthropic?.maxBudgetUsd?.specDecider,
          oidcConfig: config.anthropic?.oidc,
          variables: TemplateVariablesVo.fromPlain({
            ISSUE_TITLE: issue.title.getValue(),
            ISSUE_NOTES: authorNotes || msg.none,
            HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
              ctx.issueComments ?? [],
              undefined,
              locale,
            ),
            REPO_CONFIG_JSON:
              this.configLogic.buildPromptRepoConfigJson(config),
            OUTPUT_LANGUAGE: config.language.getValue(),
          }),
        });
        if (
          !deciderRaw ||
          typeof deciderRaw !== "object" ||
          Array.isArray(deciderRaw)
        ) {
          throw new Error("spec-decider output must be a JSON object.");
        }
        const d = deciderRaw as Record<string, unknown>,
          needsHuman =
            d.needs_human_decision === true || d.can_proceed === false;
        if (
          !needsHuman &&
          (!isValidRiskStr(d.impact) || !isValidRiskStr(d.severity))
        ) {
          throw new Error(
            "spec-decider output requires valid impact / severity.",
          );
        }
        const evaluation = this.riskLogic.evaluateSpecDecision({
          impact: typeof d.impact === "string" ? d.impact : null,
          severity: typeof d.severity === "string" ? d.severity : null,
          needs_human_decision: needsHuman,
          reason:
            typeof d.reason === "string" && d.reason.trim()
              ? d.reason
              : typeof d.decision_reason === "string"
                ? d.decision_reason
                : null,
        });
        if (!evaluation.canDraft) {
          // 本文は空のまま Backlog + 初期リスク + human-decision-required で終了し、AI ラベルを外して統一コメントを投稿する。
          const dec = evaluation.decision,
            summaryReason =
              dec.reason.getValue().trim() ||
              msg.specBlankDecisionDefaultReason,
            decisionItems = parseDecisionItems(d.decision_items),
            status = this.stateTransition.resolveTargetStatus("spec-writer");
          await this.kanbanPresenter.syncIssueLabels({
            repository: repo,
            issueNumber: num,
            ...configuredBoardOption(config.board),
            status,
            impact: dec.impact,
            severity: dec.severity,
          });
          await this.postUnifiedHumanDecision(
            ctx,
            `${summaryReason}\n\n- Impact: \`${dec.impact.getValue()}\` / Severity: \`${dec.severity.getValue()}\``,
            WaitReasonCategory.HumanDecisionRequired,
            {
              statusLabel: status.toDisplayName(),
              decisionItems,
              resumeStatusLabel: aiLabel,
            },
          );
          return ok(ErrorCode.Success, {
            outcome: WriteSpecOutcomeVo.DeferredBlankHumanDecision,
            status,
          });
        }
        deciderImpact = evaluation.decision.impact;
        deciderSeverity = evaluation.decision.severity;
      }
      const specRaw = await this.claudeRepo.runJson<unknown>({
        promptFileName: new TextVo("spec-writer.md"),
        usageContext: buildClaudeUsageContext({ stage: "Spec", issue: num }),
        tools: new TextVo(CLAUDE_TOOLS_READONLY),
        allowedTools: new TextVo(CLAUDE_TOOLS_READONLY),
        maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.SPEC_WRITER),
        model: new TextVo(
          config.anthropic?.models?.specWriter?.getValue() ??
            CLAUDE_DEFAULT_MODELS.specWriter,
        ),
        effort: config.anthropic?.efforts?.specWriter,
        maxBudgetUsd: config.anthropic?.maxBudgetUsd?.specWriter,
        oidcConfig: config.anthropic?.oidc,
        variables: TemplateVariablesVo.fromPlain({
          ISSUE_TITLE: issue.title.getValue(),
          ISSUE_NOTES: authorNotes || msg.none,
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
          TEST_DIRS: this.riskLogic.formatTestDirs(g.testDirs, locale),
        }),
      });
      const out = unwrapParsed(parseSpecWriterOutput(specRaw)),
        spec = {
          impact: out.impact?.getValue(),
          severity: out.severity?.getValue(),
          version_bump: out.versionBump?.getValue(),
          decision_reason: out.decisionReason?.getValue(),
          spec_markdown: out.specMarkdown?.getValue(),
          overview: out.overview?.getValue(),
          investigation: out.investigation?.getValue(),
          acceptance_criteria: out.acceptanceCriteria?.getValue(),
          test_plan: out.testPlan?.getValue(),
          risk_rationale: out.riskRationale?.getValue(),
        };
      const writerImpact = this.riskLogic.normalizeImpact(
          spec.impact,
          "Medium",
        ),
        writerSeverity = this.riskLogic.normalizeSeverity(
          spec.severity,
          "Medium",
        ),
        impact = deciderImpact
          ? new RiskImpact(
              this.riskLogic.mergeRiskLevels(
                writerImpact.getValue(),
                deciderImpact.getValue(),
              ),
            )
          : writerImpact,
        severity = deciderSeverity
          ? new RiskSeverity(
              this.riskLogic.mergeRiskLevels(
                writerSeverity.getValue(),
                deciderSeverity.getValue(),
              ),
            )
          : writerSeverity,
        versionBump = VersionBumpVo.fromValue(spec.version_bump),
        targetStatus = this.stateTransition.resolveTargetStatus("spec-writer"),
        needsDecision = out.needsHumanDecision.getValue();
      if (ctx.reloadLatestState) {
        const l = await ctx.reloadLatestState(),
          recheck = this.riskLogic.evaluateSpecWriteEligibility({
            eventAction: ctx.eventAction,
            issueState: l.issue.state,
            issueBody: l.issue.body.getValue(),
            currentLabels: l.issue.labels,
            issueEvents: l.issueEvents ?? ctx.issueEvents,
            aiLabel: config.aiLabel,
            hasParent: l.hasParent.getValue(),
            subIssueCount: l.subIssueCount.getValue(),
            parentInDifferentRepository:
              (
                l.parentInDifferentRepository ??
                l.issue.parentInDifferentRepository ??
                issue.parentInDifferentRepository
              )?.getValue() ?? false,
            locale,
          });
        if (!recheck.eligible)
          return ok(ErrorCode.Success, {
            outcome: WriteSpecOutcomeVo.SkippedStaleState,
            status: recheck.effectiveStatus,
          });
      }
      // Policy 7 & 8: Issue 本文への要確認バナー埋め込みを廃止し、要確認時は統一コメント＋ラベル制御で管理する。
      const specVars = {
        AUTHOR_NOTES_BLOCK: authorNotes
          ? msg.specAuthorNotesBlock(authorNotes)
          : "",
        HUMAN_DECISION_BANNER: "",
        AI_LABEL: aiLabel,
        IMPACT: impact.getValue(),
        SEVERITY: severity.getValue(),
        VERSION_BUMP: versionBump.toLabel(),
        OVERVIEW_SECTION:
          stripHeading(spec.overview) || stripHeading(spec.spec_markdown),
        INVESTIGATION_SECTION:
          stripHeading(spec.investigation) || msg.noInvestigation,
        ACCEPTANCE_CRITERIA_SECTION:
          stripHeading(spec.acceptance_criteria) ||
          msg.defaultAcceptanceCriteriaLine(
            config.commands.typecheck.getValue(),
            config.commands.test.getValue(),
          ),
        TEST_PLAN_SECTION:
          stripHeading(spec.test_plan) ||
          msg.defaultTestPlanLine(config.commands.test.getValue()),
        RISK_RATIONALE_SECTION:
          stripHeading(spec.risk_rationale) ||
          `- Impact: ${impact.getValue()} / Severity: ${severity.getValue()}`,
      };
      const updatedBody = this.issuePresenter.renderSpecBody(specVars, locale);
      await this.issuePresenter.updateIssueBody(repo, num, updatedBody);
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
        ...configuredBoardOption(config.board),
        status: targetStatus,
        impact,
        severity,
      });
      await this.kanbanPresenter.syncVersionLabel(repo, num, versionBump);
      if (needsDecision) {
        await this.postUnifiedHumanDecision(
          ctx,
          spec.decision_reason?.trim() || msg.specBannerDefaultReason,
          WaitReasonCategory.HumanDecisionRequired,
          {
            statusLabel: targetStatus.toDisplayName(),
            decisionItems: out.decisionItems,
            resumeStatusLabel: "status:ready",
          },
        );
      }
      return ok(ErrorCode.Success, {
        outcome: WriteSpecOutcomeVo.Written,
        status: targetStatus,
      });
    } catch (err) {
      const fallbackStatus =
        this.stateTransition.resolveTargetStatus("spec-writer");
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: num,
          ...configuredBoardOption(config.board),
          status: fallbackStatus,
        })
        .catch(() => {});
      await this.postUnifiedHumanDecision(
        ctx,
        msg.specInvestigationErrorComment(LABEL_HUMAN_DECISION_REQUIRED),
        WaitReasonCategory.ExecutionError,
        {
          statusLabel: fallbackStatus.toDisplayName(),
          resumeStatusLabel: aiLabel,
        },
      ).catch(() => {});
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
