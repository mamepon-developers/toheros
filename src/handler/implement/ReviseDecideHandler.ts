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
import type {
  ReviseDecisionDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  FlagVo,
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  IPrMergeLogic,
  RevisionDecisionEvaluationDto,
} from "../../logic/interfaces/IPrMergeLogic.ts";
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
  readonly candidatePaths: readonly string[];
  readonly reason: string;
};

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
  return {
    canRevise: obj.can_revise,
    shouldWait: obj.should_wait,
    touchesProtectedPaths: obj.touches_protected_paths,
    candidatePaths: obj.candidate_paths.map((p) => p.trim()).filter(Boolean),
    reason: obj.reason.trim(),
  };
}

@injectable()
export class ReviseDecideHandler implements IReviseDecideHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.ActionOutputPresenter)
    @optional()
    private readonly actionOutputs?: IActionOutputPresenter,
  ) {}

  async decide(
    ctx: RevisePrContextDto,
    prepared?: RevisePrPrepareDto | null,
  ): Promise<LogicResult<ReviseDecideOutput>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      anth = config.anthropic,
      revision = this.prMergeLogic.evaluateReviewRevision({
        prState: ctx.prState,
        prLabels: pr.labels,
        linkedIssueLabels: linkedIssue?.labels,
        reviews: ctx.reviews,
        inlineComments: ctx.inlineComments,
        targetReviewId: ctx.targetReviewId,
        maxReviewIterations: config.guardrails.maxReviewIterations,
        aiLabel: config.aiLabel,
        locale,
      }),
      decisionEnabled = config.guardrails.decision.enabled.getValue();

    if (!revision.shouldRevise || revision.escalateToWait || !decisionEnabled) {
      const evaluation = this.prMergeLogic.evaluateRevisionDecision({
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
        needsHuman = !parsed.canRevise || parsed.shouldWait || touchesProtected,
        reason =
          parsed.reason ||
          (touchesProtected
            ? "Decision model reported protected paths would be touched."
            : ""),
        evaluation = this.prMergeLogic.evaluateRevisionDecision({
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
  ): LogicResult<ReviseDecideOutput> {
    const proceed = evaluation.action === "think",
      outcome: DecideOutcome = proceed ? "proceed" : "wait",
      reason = proceed ? "" : evaluation.reason,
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
    this.actionOutputs?.writeOutputs({ outcome });
    return ok(ErrorCode.Success, {
      outcome,
      decision,
      evaluation,
      candidatePaths: candidatePaths.map((p) => new TextVo(p)),
      protectedCandidatePaths: protectedCandidatePaths.map(
        (p) => new TextVo(p),
      ),
      resultJson,
    });
  }
}
