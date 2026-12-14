import type { PromoteReleaseResultDto } from "../core/entities/dto/index.ts";
import type { LogicResult } from "../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../core/entities/errors/index.ts";
import {
  FlagVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
} from "../core/entities/vo/index.ts";
import type {
  IPromoteReleaseHandler,
  PromoteReleaseContextDto,
} from "../src/handler/interfaces/IPromoteReleaseHandler.ts";

/** 旧 handle() 相当: prepare → think → apply を直列実行し、失敗は escalated_wait へ丸めるテスト用ヘルパー。 */
export const runPromoteFlow = async (
  h: IPromoteReleaseHandler,
  ctx: PromoteReleaseContextDto,
): Promise<LogicResult<PromoteReleaseResultDto>> => {
  const prep = await h.prepare(ctx);
  const prepared = prep.success ? prep.data : undefined;
  if (!prepared) return fail(ErrorCode.InternalError, "prepare failed.");
  const escalated = ok(ErrorCode.Success, {
    outcome: PromoteReleaseOutcomeVo.EscalatedWait,
    rebased: new FlagVo(false),
    explicitlyClosedIssue: new FlagVo(false),
    advancedParent: new FlagVo(false),
  });
  if (!prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.Ready))
    return h.apply(ctx, prepared, null);
  const thought = await h.think(ctx, prepared);
  if (!thought.success) return escalated;
  const applied = await h.apply(ctx, prepared, thought.data ?? null);
  return applied.success ? applied : escalated;
};
