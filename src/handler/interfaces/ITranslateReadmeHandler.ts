import type {
  TranslateReadmeContextDto,
  TranslateReadmeResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface ITranslateReadmeHandler {
  handle(
    ctx: TranslateReadmeContextDto,
  ): Promise<LogicResult<TranslateReadmeResultDto>>;
}
