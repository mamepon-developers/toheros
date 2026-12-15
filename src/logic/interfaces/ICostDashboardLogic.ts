import type {
  CostDashboardInputDto,
  CostDashboardResultDto,
} from "../../../core/entities/dto/index.ts";

export interface ICostDashboardLogic {
  /** Run とパース済み [claude-usage] を Project / Issue / 工程 / 日次に集計する。 */
  aggregate(input: CostDashboardInputDto): CostDashboardResultDto;
}
