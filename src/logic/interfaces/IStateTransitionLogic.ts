import type {
  StateTransitionRuleDto,
  TransitionEvaluationResultDto,
} from "../../../core/entities/dto/index.ts";
import type {
  KanbanStatus,
  TransitionEventVo,
  TransitionGuardIdVo,
} from "../../../core/entities/vo/index.ts";

export type EvaluateTransitionInput = {
  readonly stage: string;
  readonly event: TransitionEventVo;
  readonly currentStatus: KanbanStatus | null;
  readonly actorTrusted: boolean;
  readonly satisfiedGuards?: readonly TransitionGuardIdVo[];
};

export interface IStateTransitionLogic {
  /** 受付照合: イベント・実行者・現在ステータス・ガードを表と突き合わせる。 */
  evaluateTransition(
    input: EvaluateTransitionInput,
  ): TransitionEvaluationResultDto;
  /** 表にない遷移なら例外。`onFailure` の Wait 遷移は許可する。 */
  assertValidTransition(
    stage: string,
    from: KanbanStatus,
    to: KanbanStatus,
  ): StateTransitionRuleDto;
  /** STATE_TRANSITIONS から README 用の 8 ステータス Mermaid flowchart(コードブロック)を決定論的に生成する。 */
  renderReadmeStateDiagramMermaid(): string;
}
