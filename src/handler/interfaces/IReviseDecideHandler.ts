import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type { ReviseDecisionDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";
import type { RevisionDecisionEvaluationDto } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { DecideOutcome } from "./IImplementDecideHandler.ts";
import type {
  RevisePrContextDto,
  RevisePrPrepareDto,
} from "./IRevisePrHandler.ts";

export interface ReviseDecisionResultPayload {
  readonly outcome: DecideOutcome;
  readonly decision: {
    readonly proceed: boolean;
    readonly needsHumanDecision: boolean;
    readonly reason: string;
  };
  readonly waitReason: WaitReasonCategory | null;
  readonly candidatePaths: readonly string[];
  readonly protectedCandidatePaths: readonly string[];
  readonly bypassed: boolean;
}

export interface ReviseDecideOutput {
  readonly outcome: DecideOutcome;
  readonly decision: ReviseDecisionDto;
  readonly evaluation: RevisionDecisionEvaluationDto;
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
