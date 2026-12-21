import { injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_EFFORT_LEVELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_LIGHT_AGENT,
  type ClaudeRoleKey,
  LIGHT_REVISE_REFACTOR_MAX_CANDIDATE_PATHS,
  LIGHT_TEST_ONLY_MAX_CANDIDATE_PATHS,
} from "../../../core/entities/constants/index.ts";
import type {
  ExecutionProfileDto,
  ImplementProfileInputDto,
  ReviseProfileInputDto,
  TranslateReadmeProfileInputDto,
} from "../../../core/entities/dto/index.ts";
import {
  ExecutionProfileTierVo,
  type Nullable,
  PositiveIntVo,
  type RiskImpact,
  type RiskSeverity,
  TextVo,
  TitleVo,
} from "../../../core/entities/vo/index.ts";
import type { IExecutionProfileLogic } from "../interfaces/IExecutionProfileLogic.ts";

function isComplexRisk(
  impact?: Nullable<RiskImpact>,
  severity?: Nullable<RiskSeverity>,
): boolean {
  const imp = impact?.getValue() ?? null;
  const sev = severity?.getValue() ?? null;
  if (imp === "High" || sev === "High") return true;
  return imp === "Medium" && sev === "Medium";
}

function isLowOnlyRisk(
  impact?: Nullable<RiskImpact>,
  severity?: Nullable<RiskSeverity>,
): boolean {
  const imp = impact?.getValue() ?? null;
  const sev = severity?.getValue() ?? null;
  return (imp === null || imp === "Low") && (sev === null || sev === "Low");
}

function buildProfile(params: {
  readonly tier: ExecutionProfileTierVo;
  readonly role: ClaudeRoleKey;
  readonly standardMaxTurns: number;
  readonly configuredModel?: Nullable<TitleVo>;
  readonly configuredEffort?: Nullable<TextVo>;
}): ExecutionProfileDto {
  const modelText =
    params.configuredModel?.getValue().trim() ||
    CLAUDE_DEFAULT_MODELS[params.role];
  const explicitEffort = params.configuredEffort?.getValue().trim() ?? "";
  const defaultEffort = params.tier.equals(ExecutionProfileTierVo.Light)
    ? CLAUDE_EFFORT_LEVELS.LOW
    : params.tier.equals(ExecutionProfileTierVo.High)
      ? CLAUDE_EFFORT_LEVELS.HIGH
      : CLAUDE_EFFORT_LEVELS.STANDARD;
  const maxTurns = params.tier.equals(ExecutionProfileTierVo.Light)
    ? CLAUDE_MAX_TURNS_LIGHT_AGENT
    : params.standardMaxTurns;

  return {
    tier: params.tier,
    model: new TitleVo(modelText),
    effort: new TextVo(explicitEffort || defaultEffort),
    maxTurns: new PositiveIntVo(maxTurns),
  };
}

@injectable()
export class ExecutionProfileLogic implements IExecutionProfileLogic {
  resolveImplementProfile(
    input: ImplementProfileInputDto,
  ): ExecutionProfileDto {
    const routingEnabled = input.routingEnabled?.getValue() ?? true;
    let tier = ExecutionProfileTierVo.Standard;

    if (routingEnabled) {
      const cat = input.taskCategory?.getValue() ?? null;
      const retry = input.isRetry?.getValue() ?? false;
      const complex = isComplexRisk(input.impact, input.severity);
      const lowOnly = isLowOnlyRisk(input.impact, input.severity);
      const pathCount = input.candidatePaths?.length ?? 0;

      if (retry) {
        tier = ExecutionProfileTierVo.High;
      } else if ((cat === "feature" || cat === "refactor") && complex) {
        tier = ExecutionProfileTierVo.High;
      } else if (cat === "docs" && !complex) {
        tier = ExecutionProfileTierVo.Light;
      } else if (
        cat === "test-only" &&
        lowOnly &&
        pathCount <= LIGHT_TEST_ONLY_MAX_CANDIDATE_PATHS
      ) {
        tier = ExecutionProfileTierVo.Light;
      }
    }

    return buildProfile({
      tier,
      role: "implementer",
      standardMaxTurns: CLAUDE_MAX_TURNS.IMPLEMENTER,
      configuredModel: input.configuredModel,
      configuredEffort: input.configuredEffort,
    });
  }

  resolveReviseProfile(input: ReviseProfileInputDto): ExecutionProfileDto {
    const routingEnabled = input.routingEnabled?.getValue() ?? true;
    let tier = ExecutionProfileTierVo.Standard;

    if (routingEnabled) {
      const cat = input.taskCategory?.getValue() ?? null;
      const iter = input.iteration.getValue();
      const complex = isComplexRisk(input.impact, input.severity);
      const lowOnly = isLowOnlyRisk(input.impact, input.severity);
      const pathCount = input.candidatePaths?.length ?? 0;

      if (iter >= 2) {
        tier = ExecutionProfileTierVo.High;
      } else if ((cat === "feature" || cat === "refactor") && complex) {
        tier = ExecutionProfileTierVo.High;
      } else if (cat === "docs" && !complex) {
        tier = ExecutionProfileTierVo.Light;
      } else if (
        cat === "test-only" &&
        lowOnly &&
        pathCount <= LIGHT_TEST_ONLY_MAX_CANDIDATE_PATHS
      ) {
        tier = ExecutionProfileTierVo.Light;
      } else if (
        cat === "refactor" &&
        lowOnly &&
        pathCount <= LIGHT_REVISE_REFACTOR_MAX_CANDIDATE_PATHS
      ) {
        tier = ExecutionProfileTierVo.Light;
      }
    }

    return buildProfile({
      tier,
      role: "prReviser",
      standardMaxTurns: CLAUDE_MAX_TURNS.PR_REVISER,
      configuredModel: input.configuredModel,
      configuredEffort: input.configuredEffort,
    });
  }

  resolveTranslateReadmeProfile(
    input: TranslateReadmeProfileInputDto,
  ): ExecutionProfileDto {
    const tier = input.fullTranslation.getValue()
      ? ExecutionProfileTierVo.Standard
      : ExecutionProfileTierVo.Light;

    return buildProfile({
      tier,
      role: "implementer",
      standardMaxTurns: CLAUDE_MAX_TURNS.IMPLEMENTER,
      configuredModel: input.configuredModel,
      configuredEffort: input.configuredEffort,
    });
  }
}
