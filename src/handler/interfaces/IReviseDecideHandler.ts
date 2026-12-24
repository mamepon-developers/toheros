import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ReviseDecisionDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
  serializeDecisionItems,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  RiskLevelValue,
  TaskCategoryValue,
  TaskCategoryVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { RevisionDecisionEvaluationDto } from "../../logic/interfaces/IRevisionLogic.ts";
import type { DecideOutcome } from "./IImplementDecideHandler.ts";

export interface ReviseDecisionResultPayload {
  readonly outcome: DecideOutcome;
  readonly decision: {
    readonly proceed: boolean;
    readonly needsHumanDecision: boolean;
    readonly reason: string;
  };
  readonly waitReason: WaitReasonCategory | null;
  readonly estimatedImpact?: RiskLevelValue | null;
  readonly estimatedSeverity?: RiskLevelValue | null;
  readonly taskCategory?: TaskCategoryValue | null;
  readonly deciderReason?: string;
  readonly decisionItems?: ReturnType<typeof serializeDecisionItems>;
  readonly candidatePaths: readonly string[];
  readonly protectedCandidatePaths: readonly string[];
  readonly bypassed: boolean;
}

export interface ReviseDecideOutput {
  readonly outcome: DecideOutcome;
  readonly decision: ReviseDecisionDto;
  readonly evaluation: RevisionDecisionEvaluationDto;
  readonly taskCategory?: TaskCategoryVo | null;
  readonly candidatePaths: readonly TextVo[];
  readonly protectedCandidatePaths: readonly TextVo[];
  readonly resultJson: string;
}

export interface IReviseDecideHandler {
  decide(
    context: RevisePrContextDto,
    prepared?: RevisePrPrepareDto | null,
  ): Promise<LogicResult<ReviseDecideOutput>>;
}
