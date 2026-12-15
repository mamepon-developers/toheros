import type { ImplementResultDto } from "../../core/entities/dto/index.ts";
import * as err from "../../core/entities/errors/index.ts";
import * as vo from "../../core/entities/vo/index.ts";
import type * as ih from "../../src/handler/interfaces/IImplementHandler.ts";

export const makeTestPatch = (p = "src/a.ts"): string =>
  `diff --git a/${p} b/${p}\nindex 1111111..2222222 100644\n--- a/${p}\n+++ b/${p}\n@@ -1 +1,2 @@\n export const x = 1;\n+export const y = 2;\n`;

export async function runImplementFlow(
  h: ih.IImplementHandler,
  ctx: ih.ImplementContextDto,
): Promise<err.LogicResult<ImplementResultDto>> {
  const prep = await h.prepare(ctx);
  if (!prep.success) return prep;
  if (!prep.data)
    return err.fail(err.ErrorCode.InternalError, "Prepare stage empty.");
  if (prep.data.outcome.equals(vo.ImplementPrepareOutcomeVo.Skipped))
    return err.ok(err.ErrorCode.Success, {
      outcome: vo.ImplementOutcomeVo.Skipped,
      pullRequestNumber: null,
      workingBranch: null,
      baseBranch: null,
    });
  if (prep.data.outcome.equals(vo.ImplementPrepareOutcomeVo.EscalatedWait))
    return h.apply(ctx, prep.data, undefined as never);
  const thought = await h.think(ctx, prep.data);
  if (!thought.success || !thought.data) {
    const msg = (!thought.success && thought.message) || "Think stage failed.";
    return h.failThink
      ? h.failThink(ctx, prep.data, msg)
      : err.fail(err.ErrorCode.InternalError, msg);
  }
  return h.apply(ctx, prep.data, thought.data);
}
