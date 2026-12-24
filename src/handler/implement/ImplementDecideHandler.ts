import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_NONE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type DecisionItemDto,
  type ImplementDecisionDto,
  type ImplementPrepareDto,
  type ImplementStageContextDto,
  parseDecisionItems,
  serializeDecisionItems,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  buildClaudeUsageContext,
  DECISION_RESULT_FILENAME,
} from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  PositiveIntVo,
  type RiskLevelValue,
  TaskCategoryVo,
  TemplateVariablesVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  ImplementDecisionEvaluationDto,
  IRiskLogic,
} from "../../logic/interfaces/IRiskLogic.ts";
import type { IActionOutputPresenter } from "../../presenter/interfaces/IActionOutputPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  DecideOutcome,
  IImplementDecideHandler,
  ImplementDecideOutput,
  ImplementDecisionResultPayload,
} from "../interfaces/IImplementDecideHandler.ts";
import type { ImplementContextDto } from "../interfaces/IImplementHandler.ts";

export { DECISION_RESULT_FILENAME };

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

type ParsedImplementDeciderJson = {
  readonly canImplement: boolean;
  readonly shouldWait: boolean;
  readonly touchesProtectedPaths: boolean;
  readonly estimatedImpact: string;
  readonly estimatedSeverity: string;
  readonly taskCategory: TaskCategoryVo | null;
  readonly candidatePaths: readonly string[];
  readonly reason: string;
  readonly decisionItems: readonly DecisionItemDto[];
};

const isRiskLevelString = (v: unknown): v is string =>
  typeof v === "string" && /^(low|medium|high)$/i.test(v.trim());

function parseOptionalTaskCategory(raw: unknown): TaskCategoryVo | null {
  if (raw === undefined || raw === null) return null;
  const parsed = TaskCategoryVo.parse(raw);
  if (!parsed) {
    throw new Error("implement-decider output has invalid task_category.");
  }
  return parsed;
}

function parseImplementDeciderJson(raw: unknown): ParsedImplementDeciderJson {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("implement-decider output must be a JSON object.");
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.can_implement !== "boolean" ||
    typeof obj.should_wait !== "boolean" ||
    typeof obj.touches_protected_paths !== "boolean" ||
    !Array.isArray(obj.candidate_paths) ||
    !obj.candidate_paths.every((p) => typeof p === "string") ||
    typeof obj.reason !== "string"
  ) {
    throw new Error("implement-decider output failed schema validation.");
  }
  const impact = obj.estimated_impact ?? obj.impact,
    severity = obj.estimated_severity ?? obj.severity;
  if (!isRiskLevelString(impact) || !isRiskLevelString(severity))
    throw new Error(
      "implement-decider output requires valid estimated_impact / estimated_severity.",
    );
  return {
    canImplement: obj.can_implement,
    shouldWait: obj.should_wait,
    touchesProtectedPaths: obj.touches_protected_paths,
    estimatedImpact: impact.trim(),
    estimatedSeverity: severity.trim(),
    taskCategory: parseOptionalTaskCategory(obj.task_category),
    candidatePaths: obj.candidate_paths.map((p) => p.trim()).filter(Boolean),
    reason: obj.reason.trim(),
    decisionItems: parseDecisionItems(obj.decision_items),
  };
}

@injectable()
export class ImplementDecideHandler implements IImplementDecideHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.ActionOutputPresenter)
    private readonly actionOutputs: IActionOutputPresenter,
  ) {}

  async decide(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared?: ImplementPrepareDto | null,
  ): Promise<LogicResult<ImplementDecideOutput>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      anth = config.anthropic,
      cwd = optStr(ctx.cwd),
      gate1 = this.riskLogic.evaluateGate1({
        labels: issue.labels,
        aiLabel: config.aiLabel,
        guardrails: config.guardrails,
        locale,
      }),
      decisionEnabled = config.guardrails.decision.enabled.getValue();

    if (!gate1.eligible || !decisionEnabled) {
      const evaluation = this.riskLogic.evaluateImplementDecision({
        gate1,
        labels: issue.labels,
        decision: null,
        guardrails: config.guardrails,
      });
      return this.finalize(ctx, evaluation, [], [], !decisionEnabled);
    }

    try {
      const comments = ctx.issueComments ?? [],
        waitResume =
          this.kanbanLogic.extractHumanAnswersSinceLastWait(comments),
        waitAnswersText =
          waitResume.answers.length > 0
            ? waitResume.answers
                .map((a) => `@${a.author} (${a.createdAt}): ${a.body}`)
                .join("\n\n")
            : m.none,
        resume = prepared?.resume ?? null,
        reviewSection = resume
          ? m.implementResumeReviewSection(
              resume.pullRequestNumber.getValue(),
              resume.reviewFeedbackMarkdown.getValue() || m.noFeedbackBody,
              prepared?.resumeDiff.getValue() || m.noDiff,
            )
          : m.none;

      const raw = await this.claudeRepo.runJson<unknown>({
        promptFileName: new TextVo("implement-decider.md"),
        usageContext: buildClaudeUsageContext({
          stage: "Implement",
          issue: ctx.issue.issueNumber,
          parentIssue: ctx.parentIssueNumber,
          pullRequest:
            prepared?.resume?.pullRequestNumber ?? prepared?.pullRequestNumber,
        }),
        tools: new TextVo(CLAUDE_TOOLS_NONE),
        allowedTools: new TextVo(CLAUDE_TOOLS_NONE),
        maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS_TOOLLESS),
        model: new TextVo(
          anth?.models?.implementDecider?.getValue() ??
            CLAUDE_DEFAULT_MODELS.implementDecider,
        ),
        effort: anth?.efforts?.implementDecider,
        maxBudgetUsd: anth?.maxBudgetUsd
          ? (anth.maxBudgetUsd.implementDecider ?? null)
          : undefined,
        oidcConfig: anth?.oidc,
        cwd: cwd !== undefined ? new TextVo(cwd) : undefined,
        variables: TemplateVariablesVo.fromPlain({
          ISSUE_NUMBER: issue.issueNumber.getValue(),
          ISSUE_TITLE: issue.title.getValue(),
          ISSUE_BODY:
            (prepared?.currentIssueBody.getValue() ?? issue.body.getValue()) ||
            m.noBody,
          HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
            comments,
            undefined,
            locale,
          ),
          WAIT_RESUME_ANSWERS: waitAnswersText,
          REVIEW_FEEDBACK_SECTION: reviewSection,
          REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
          PROTECTED_GLOBS:
            config.guardrails.protectedGlobs.length > 0
              ? config.guardrails.protectedGlobs
                  .map((g) => g.getValue())
                  .join(", ")
              : m.none,
          OUTPUT_LANGUAGE: config.language.getValue(),
        }),
      });

      const parsed = parseImplementDeciderJson(raw),
        protectedMatches = this.diffGuardrailLogic.findProtectedCandidatePaths(
          parsed.candidatePaths,
          config.guardrails.protectedGlobs,
        ),
        touchesProtected =
          parsed.touchesProtectedPaths || protectedMatches.length > 0,
        evaluation = this.riskLogic.evaluateImplementDecision({
          gate1,
          labels: issue.labels,
          decision: {
            impact: parsed.estimatedImpact,
            severity: parsed.estimatedSeverity,
            can_implement: parsed.canImplement,
            should_wait: parsed.shouldWait,
            touches_protected_paths: touchesProtected,
            reason: parsed.reason,
          },
          guardrails: config.guardrails,
        });
      return this.finalize(
        ctx,
        evaluation,
        parsed.candidatePaths,
        protectedMatches,
        false,
        parsed.reason,
        parsed.taskCategory,
        parsed.decisionItems,
      );
    } catch (err) {
      const labelRisk = this.riskLogic.extractRiskFromLabels(issue.labels),
        reason = err instanceof Error ? err.message : String(err),
        fallbackEvaluation: ImplementDecisionEvaluationDto = {
          action: "wait",
          waitReason: WaitReasonCategory.ExecutionError,
          impact: labelRisk.impact,
          severity: labelRisk.severity,
          reason: `Decision model error: ${reason}`,
        };
      return this.finalize(ctx, fallbackEvaluation, [], [], false);
    }
  }

  private finalize(
    ctx: ImplementContextDto | ImplementStageContextDto,
    evaluation: ImplementDecisionEvaluationDto,
    candidatePaths: readonly string[],
    protectedCandidatePaths: readonly string[],
    bypassed: boolean,
    deciderReason = "",
    taskCategory: TaskCategoryVo | null = null,
    decisionItems: readonly DecisionItemDto[] = [],
  ): LogicResult<ImplementDecideOutput> {
    const proceed = evaluation.action === "proceed",
      outcome: DecideOutcome = proceed ? "proceed" : "wait",
      reason = proceed ? "" : evaluation.reason,
      artifactDir = optStr(ctx.artifactDir),
      serializedItems =
        !proceed && decisionItems.length > 0
          ? serializeDecisionItems(decisionItems)
          : undefined,
      decision: ImplementDecisionDto = {
        proceed: new FlagVo(proceed),
        needsHumanDecision: new FlagVo(!proceed),
        reason: new TextVo(reason),
      },
      payload: ImplementDecisionResultPayload = {
        outcome,
        decision: {
          proceed,
          needsHumanDecision: !proceed,
          reason,
        },
        waitReason: evaluation.waitReason,
        estimatedImpact:
          (evaluation.impact?.getValue() as RiskLevelValue | undefined) ?? null,
        estimatedSeverity:
          (evaluation.severity?.getValue() as RiskLevelValue | undefined) ??
          null,
        ...(taskCategory ? { taskCategory: taskCategory.getValue() } : {}),
        ...(deciderReason ? { deciderReason } : {}),
        ...(serializedItems ? { decisionItems: serializedItems } : {}),
        candidatePaths,
        protectedCandidatePaths,
        bypassed,
      },
      resultJson = JSON.stringify(payload, null, 2);

    if (artifactDir) {
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(
        join(artifactDir, DECISION_RESULT_FILENAME),
        resultJson,
        "utf8",
      );
    }
    if (this.actionOutputs) {
      this.actionOutputs.writeOutputs({ outcome });
    }
    return ok(ErrorCode.Success, {
      outcome,
      decision,
      evaluation,
      taskCategory,
      candidatePaths: candidatePaths.map((p) => new TextVo(p)),
      protectedCandidatePaths: protectedCandidatePaths.map(
        (p) => new TextVo(p),
      ),
      resultJson,
    });
  }
}
