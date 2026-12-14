import type { RevisePrResultDto } from "../../core/entities/dto/index.ts";
import * as err from "../../core/entities/errors/index.ts";
import * as vo from "../../core/entities/vo/index.ts";
import type { IRevisePrHandler } from "../../src/handler/interfaces/IRevisePrHandler.ts";

/** prepare -> think -> apply を順に実行するテスト用ヘルパー（旧 handle() 相当）。 */
export async function runRevisePrFlow(
  h: IRevisePrHandler,
  ctx: Parameters<IRevisePrHandler["prepare"]>[0],
): Promise<err.LogicResult<RevisePrResultDto>> {
  const prep = await h.prepare(ctx);
  if (!prep.success) return prep;
  if (!prep.data)
    return err.fail(err.ErrorCode.InternalError, "Prepare stage empty.");
  if (prep.data.outcome.equals(vo.RevisePrPrepareOutcomeVo.Skipped))
    return err.ok(err.ErrorCode.Success, {
      outcome: vo.RevisePrOutcomeVo.Skipped,
      iteration: prep.data.iteration,
    });
  if (prep.data.outcome.equals(vo.RevisePrPrepareOutcomeVo.EscalatedWait))
    return h.apply(ctx, prep.data, undefined as never);
  const thought = await h.think(ctx, prep.data);
  if (!thought.success || !thought.data) {
    const msg = (!thought.success && thought.message) || "Think stage failed.";
    return h.failThink
      ? h.failThink(ctx, msg)
      : err.fail(err.ErrorCode.InternalError, msg);
  }
  return h.apply(ctx, prep.data, thought.data);
}
