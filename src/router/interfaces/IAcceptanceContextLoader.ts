import type { WorkflowAcceptanceDto } from "../../../core/entities/dto/index.ts";
import type { TransitionEventVo } from "../../../core/entities/vo/index.ts";

/** lockKey 解決と状態遷移表による事前受付判定（Read-Only）。 */
export interface IAcceptanceContextLoader {
  resolveAcceptance(input: {
    readonly stage: string;
    readonly event: TransitionEventVo;
  }): Promise<WorkflowAcceptanceDto>;
}
