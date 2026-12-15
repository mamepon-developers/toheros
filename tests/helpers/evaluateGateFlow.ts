import type { EvaluateGateResultDto } from "../../core/entities/dto/index.ts";
import { serializeEvaluateGateThinkResult } from "../../core/entities/dto/index.ts";
import type { LogicResult } from "../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../core/entities/errors/index.ts";
import {
  CommitSha,
  EvaluateGateOutcomeVo,
} from "../../core/entities/vo/index.ts";
import type {
  EvaluateGateReloadableContext,
  IEvaluateGateHandler,
} from "../../src/handler/interfaces/IEvaluateGateHandler.ts";

const TEST_HEAD_SHA = "c".repeat(40);

/** think → apply を順に呼ぶテスト用ヘルパー（旧 handle() 相当の一連の流れ）。head SHA 未指定なら補完する。 */
export async function runEvaluateGate(
  gate: IEvaluateGateHandler,
  context: EvaluateGateReloadableContext,
): Promise<LogicResult<EvaluateGateResultDto>> {
  const ctx = {
    ...context,
    pullRequest: {
      ...context.pullRequest,
      headSha: context.pullRequest.headSha ?? CommitSha.of(TEST_HEAD_SHA),
    },
  } as EvaluateGateReloadableContext;
  const thought = await gate.think(ctx);
  if (!thought.success || !thought.data)
    return ok(ErrorCode.Success, {
      outcome: EvaluateGateOutcomeVo.Skipped,
      verdict: null,
    });
  return gate.apply(
    ctx,
    JSON.parse(serializeEvaluateGateThinkResult(thought.data)),
  );
}
