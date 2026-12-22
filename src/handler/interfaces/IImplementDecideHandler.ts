import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ImplementDecisionDto,
  ImplementPrepareDto,
  ImplementStageContextDto,
  serializeDecisionItems,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  RiskLevelValue,
  TaskCategoryValue,
  TaskCategoryVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { ImplementDecisionEvaluationDto } from "../../logic/interfaces/IRiskLogic.ts";
import type { ImplementContextDto } from "./IImplementHandler.ts";

export type DecideOutcome = "proceed" | "wait";

export interface ImplementDecisionResultPayload {
  readonly outcome: DecideOutcome;
  readonly decision: {
    readonly proceed: boolean;
    readonly needsHumanDecision: boolean;
    readonly reason: string;
  };
  readonly waitReason: WaitReasonCategory | null;
  readonly estimatedImpact: RiskLevelValue | null;
  readonly estimatedSeverity: RiskLevelValue | null;
  readonly taskCategory?: TaskCategoryValue | null;
  readonly deciderReason?: string;
  readonly decisionItems?: ReturnType<typeof serializeDecisionItems>;
  readonly candidatePaths: readonly string[];
  readonly protectedCandidatePaths: readonly string[];
  readonly bypassed: boolean;
}

export interface ImplementDecideOutput {
  readonly outcome: DecideOutcome;
  readonly decision: ImplementDecisionDto;
  readonly evaluation: ImplementDecisionEvaluationDto;
  readonly taskCategory?: TaskCategoryVo | null;
  readonly candidatePaths: readonly TextVo[];
  readonly protectedCandidatePaths: readonly TextVo[];
  readonly resultJson: string;
}

export interface IImplementDecideHandler {
  decide(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared?: ImplementPrepareDto | null,
  ): Promise<LogicResult<ImplementDecideOutput>>;
}
