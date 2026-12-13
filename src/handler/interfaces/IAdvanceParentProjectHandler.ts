import type {
  AdvanceParentProjectContextDto,
  AdvanceParentProjectResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface IAdvanceParentProjectHandler {
  handle(
    context: AdvanceParentProjectContextDto,
  ): Promise<LogicResult<AdvanceParentProjectResultDto>>;
}
