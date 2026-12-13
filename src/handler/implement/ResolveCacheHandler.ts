import { inject, injectable } from "inversify";
import type { ResolveCacheContextDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { ICacheLogic } from "../../logic/interfaces/ICacheLogic.ts";
import type { IActionOutputPresenter } from "../../presenter/interfaces/IActionOutputPresenter.ts";
import type { IResolveCacheHandler } from "../interfaces/IResolveCacheHandler.ts";

@injectable()
export class ResolveCacheHandler implements IResolveCacheHandler {
  constructor(
    @inject(DI_TYPES.CacheLogic) private readonly cacheLogic: ICacheLogic,
    @inject(DI_TYPES.ActionOutputPresenter)
    private readonly outputPresenter: IActionOutputPresenter,
  ) {}

  async handle(
    ctx: ResolveCacheContextDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>> {
    const outputs = this.cacheLogic.computeCacheOutputs(ctx);
    this.outputPresenter.writeOutputs(outputs, ctx.outputFilePath);
    return ok(ErrorCode.Success, outputs);
  }
}
