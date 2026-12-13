import type { ResolveCacheContextDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface IResolveCacheHandler {
  handle(
    context: ResolveCacheContextDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>>;
}
