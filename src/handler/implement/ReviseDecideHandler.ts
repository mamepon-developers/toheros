import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_NONE,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type DecisionItemDto,
  parseDecisionItems,
  type ReviseDecisionDto,
  type RevisePrContextDto,
  type RevisePrPrepareDto,
  serializeDecisionItems,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { buildPrClaudeUsageContext } from "../../../core/entities/utility/index.ts";
import {
  DEFAULT_RISK_MATRIX_DTO,
  FlagVo,
  PositiveIntVo,
  RISK_LEVEL_VALUES,
  RiskImpact,
  type RiskLevelValue,
  RiskSeverity,
  TaskCategoryVo,
  TemplateVariablesVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  IRevisionLogic,
  RevisionDecisionEvaluationDto,
} from "../../logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IActionOutputPresenter } from "../../presenter/interfaces/IActionOutputPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { DecideOutcome } from "../interfaces/IImplementDecideHandler.ts";
import type {
  IReviseDecideHandler,
  ReviseDecideOutput,
  ReviseDecisionResultPayload,
} from "../interfaces/IReviseDecideHandler.ts";
import { DECISION_RESULT_FILENAME } from "./ImplementDecideHandler.ts";

type ParsedReviseDeciderJson = {
  readonly canRevise: boolean;
  readonly shouldWait: boolean;
  readonly touchesProtectedPaths: boolean;
  readonly estimatedImpact: RiskLevelValue | null;
  readonly estimatedSeverity: RiskLevelValue | null;
  readonly taskCategory: TaskCategoryVo | null;
  readonly candidatePaths: readonly string[];
  readonly reason: string;
  readonly decisionItems: readonly DecisionItemDto[];
};

function parseOptionalTaskCategory(raw: unknown): TaskCategoryVo | null {
  if (raw === undefined || raw === null) return null;
  const parsed = TaskCategoryVo.parse(raw);
  if (!parsed) {
    throw new Error("revise-decider output has invalid task_category.");
  }
  return parsed;
}

const parseOptionalRiskLevel = (v: unknown): RiskLevelValue | null => {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") {
    throw new Error(
      "revise-decider estimated_impact / estimated_severity must be a string.",
    );
  }
  const lower = v.trim().toLowerCase();
  if (lower === "low") return "Low";
  if (lower === "medium") return "Medium";
  if (lower === "high") return "High";
  throw new Error(
    "revise-decider output has invalid estimated_impact / estimated_severity.",
  );
};

const mergeUpward = (a: RiskLevelValue, b: RiskLevelValue): RiskLevelValue =>
  RISK_LEVEL_VALUES.indexOf(a) >= RISK_LEVEL_VALUES.indexOf(b) ? a : b;

function parseReviseDeciderJson(raw: unknown): ParsedReviseDeciderJson {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("revise-decider output must be a JSON object.");
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.can_revise !== "boolean" ||
    typeof obj.should_wait !== "boolean" ||
    typeof obj.touches_protected_paths !== "boolean" ||
    !Array.isArray(obj.candidate_paths) ||
    !obj.candidate_paths.every((p) => typeof p === "string") ||
    typeof obj.reason !== "string"
  ) {
    throw new Error("revise-decider output failed schema validation.");
  }
  const rawImpact = obj.estimated_impact ?? obj.impact,
    rawSeverity = obj.estimated_severity ?? obj.severity;
  return {
    canRevise: obj.can_revise,
    shouldWait: obj.should_wait,
    touchesProtectedPaths: obj.touches_protected_paths,
    estimatedImpact: parseOptionalRiskLevel(rawImpact),
    estimatedSeverity: parseOptionalRiskLevel(rawSeverity),
    taskCategory: parseOptionalTaskCategory(obj.task_category),
    candidatePaths: obj.candidate_paths.map((p) => p.trim()).filter(Boolean),
    reason: obj.reason.trim(),
    decisionItems: parseDecisionItems(obj.decision_items),
  };
}

@injectable()
export class ReviseDecideHandler implements IReviseDecideHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.RevisionLogic)
    private readonly revisionLogic: IRevisionLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.ActionOutputPresenter)
    private readonly actionOutputs: IActionOutputPresenter,
    @inject(DI_TYPES.RiskLogic)
    private readonly riskLogic: IRiskLogic,
  ) {}

  async decide(
    ctx: RevisePrContextDto,
    prepared?: RevisePrPrepareDto | null,
  ): Promise<LogicResult<ReviseDecideOutput>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      anth = config.anthropic,
      revision = this.revisionLogic.evaluateReviewRevision({
        prState: ctx.prState,
        prLabels: pr.labels,
        linkedIssueLabels: linkedIssue?.labels,
        reviews: ctx.reviews,
        inlineComments: ctx.inlineComments,
        targetReviewId: ctx.targetReviewId,
        failedCheckRuns: ctx.failedCheckRuns,
        isCiFailureTrigger: ctx.isCiFailureTrigger,
        priorRevisionCount: ctx.priorRevisionCount,
        maxReviewIterations: config.guardrails.maxReviewIterations,
        aiLabel: config.aiLabel,
        locale,
      }),
      decisionEnabled = config.guardrails.decision.enabled.getValue();

    if (!revision.shouldRevise || revision.escalateToWait || !decisionEnabled) {
      const evaluation = this.revisionLogic.evaluateRevisionDecision({
        revision,
        decision: null,
      });
      return this.finalize(ctx, evaluation, [], [], !decisionEnabled);
    }

    try {
      const comments = ctx.linkedIssueComments ?? [],
        waitResume =
          this.kanbanLogic.extractHumanAnswersSinceLastWait(comments),
        waitAnswersText =
          waitResume.answers.length > 0
            ? waitResume.answers
                .map((a) => `@${a.author} (${a.createdAt}): ${a.body}`)
                .join("\n\n")
            : m.none,
        feedbackMarkdown =
          prepared?.feedbackMarkdown.getValue() ||
          revision.feedbackMarkdown ||
          m.noFeedbackBody;

      const raw = await this.claudeRepo.runJson<unknown>({
        promptFileName: new TextVo("revise-decider.md"),
        usageContext: buildPrClaudeUsageContext({
          stage: "Revise",
          pullRequestNumber: ctx.pullRequest.pullRequestNumber,
          headBranch: ctx.pullRequest.headBranch.getValue(),
          projectBasePattern: ctx.config.branches?.projectBase?.getValue(),
          linkedIssueNumber:
            ctx.linkedIssue?.issueNumber ?? ctx.pullRequest.linkedIssueNumber,
        }),
        tools: new TextVo(CLAUDE_TOOLS_NONE),
        allowedTools: new TextVo(CLAUDE_TOOLS_NONE),
        maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS_TOOLLESS),
        model: new TextVo(
          anth?.models?.reviseDecider?.getValue() ??
            CLAUDE_DEFAULT_MODELS.reviseDecider,
        ),
        effort: anth?.efforts?.reviseDecider,
        maxBudgetUsd: anth?.maxBudgetUsd
          ? (anth.maxBudgetUsd.reviseDecider ?? null)
          : undefined,
        oidcConfig: anth?.oidc,
        cwd: ctx.cwd,
        variables: TemplateVariablesVo.fromPlain({
          PR_NUMBER: pr.pullRequestNumber.getValue(),
          ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
          ISSUE_TITLE: linkedIssue?.title.getValue() || pr.title.getValue(),
          ISSUE_BODY: linkedIssue?.body.getValue() || m.noLinkedIssueBody,
          HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
            comments,
            undefined,
            locale,
          ),
          WAIT_RESUME_ANSWERS: waitAnswersText,
          ITERATION: prepared?.iteration.getValue() ?? revision.iteration,
          MAX_ITERATIONS:
            prepared?.maxIterations.getValue() ?? revision.maxIterations,
          REVIEW_FEEDBACK_MARKDOWN: feedbackMarkdown,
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

      const parsed = parseReviseDeciderJson(raw),
        protectedMatches = this.diffGuardrailLogic.findProtectedCandidatePaths(
          parsed.candidatePaths,
          config.guardrails.protectedGlobs,
        ),
        touchesProtected =
          parsed.touchesProtectedPaths || protectedMatches.length > 0,
        labelRisk =
          this.riskLogic && linkedIssue
            ? this.riskLogic.extractRiskFromLabels(linkedIssue.labels)
            : {
                impact: linkedIssue?.impact ?? null,
                severity: linkedIssue?.severity ?? null,
              },
        mergedImpact: RiskLevelValue | null =
          parsed.estimatedImpact && labelRisk.impact
            ? mergeUpward(labelRisk.impact.getValue(), parsed.estimatedImpact)
            : (parsed.estimatedImpact ?? labelRisk.impact?.getValue() ?? null),
        mergedSeverity: RiskLevelValue | null =
          parsed.estimatedSeverity && labelRisk.severity
            ? mergeUpward(
                labelRisk.severity.getValue(),
                parsed.estimatedSeverity,
              )
            : (parsed.estimatedSeverity ??
              labelRisk.severity?.getValue() ??
              null),
        hasDeciderRisk =
          parsed.estimatedImpact !== null || parsed.estimatedSeverity !== null,
        riskOutsideMatrix =
          hasDeciderRisk &&
          config.guardrails.gate1.enabled.getValue() &&
          mergedImpact !== null &&
          mergedSeverity !== null &&
          !(this.riskLogic
            ? this.riskLogic.isAllowedInMatrix(
                new RiskImpact(mergedImpact),
                new RiskSeverity(mergedSeverity),
                config.guardrails.gate1.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
              )
            : (
                config.guardrails.gate1.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO
              ).isAllowed(mergedImpact, mergedSeverity)),
        needsHuman = !parsed.canRevise || parsed.shouldWait || touchesProtected;
      if (riskOutsideMatrix) {
        return this.finalize(
          ctx,
          {
            action: "wait",
            waitReason: WaitReasonCategory.GateRejected,
            reason: "Merged risk is outside the allowed risk matrix.",
          },
          parsed.candidatePaths,
          protectedMatches,
          false,
          mergedImpact,
          mergedSeverity,
          parsed.reason,
          parsed.taskCategory,
          parsed.decisionItems,
        );
      }
      const reason =
          parsed.reason ||
          (touchesProtected
            ? "Decision model reported protected paths would be touched."
            : ""),
        evaluation = this.revisionLogic.evaluateRevisionDecision({
          revision,
          decision: {
            proceed: !needsHuman,
            needs_human_decision: needsHuman,
            reason,
          },
        });
      return this.finalize(
        ctx,
        evaluation,
        parsed.candidatePaths,
        protectedMatches,
        false,
        hasDeciderRisk ? mergedImpact : null,
        hasDeciderRisk ? mergedSeverity : null,
        parsed.reason,
        parsed.taskCategory,
        parsed.decisionItems,
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err),
        fallbackEvaluation: RevisionDecisionEvaluationDto = {
          action: "wait",
          waitReason: WaitReasonCategory.ExecutionError,
          reason: `Decision model error: ${reason}`,
        };
      return this.finalize(ctx, fallbackEvaluation, [], [], false);
    }
  }

  private finalize(
    ctx: RevisePrContextDto,
    evaluation: RevisionDecisionEvaluationDto,
    candidatePaths: readonly string[],
    protectedCandidatePaths: readonly string[],
    bypassed: boolean,
    estimatedImpact: RiskLevelValue | null = null,
    estimatedSeverity: RiskLevelValue | null = null,
    deciderReason = "",
    taskCategory: TaskCategoryVo | null = null,
    decisionItems: readonly DecisionItemDto[] = [],
  ): LogicResult<ReviseDecideOutput> {
    const proceed = evaluation.action === "think",
      outcome: DecideOutcome = proceed ? "proceed" : "wait",
      reason = proceed ? "" : evaluation.reason,
      serializedItems =
        !proceed && decisionItems.length > 0
          ? serializeDecisionItems(decisionItems)
          : undefined,
      decision: ReviseDecisionDto = {
        proceed: new FlagVo(proceed),
        needsHumanDecision: new FlagVo(!proceed),
        reason: new TextVo(reason),
      },
      payload: ReviseDecisionResultPayload = {
        outcome,
        decision: {
          proceed,
          needsHumanDecision: !proceed,
          reason,
        },
        waitReason: evaluation.waitReason,
        estimatedImpact,
        estimatedSeverity,
        ...(taskCategory ? { taskCategory: taskCategory.getValue() } : {}),
        ...(deciderReason ? { deciderReason } : {}),
        ...(serializedItems ? { decisionItems: serializedItems } : {}),
        candidatePaths,
        protectedCandidatePaths,
        bypassed,
      },
      resultJson = JSON.stringify(payload, null, 2);

    const artifactDir = ctx.artifactDir?.getValue();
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
