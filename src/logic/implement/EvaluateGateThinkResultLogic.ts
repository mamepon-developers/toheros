import { injectable } from "inversify";
import {
  type EvaluateGateThinkResultExpectation,
  type EvaluateGateThinkVerificationDto,
  parseEvaluateGateThinkResult,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { FlagVo, TextVo } from "../../../core/entities/vo/index.ts";
import type { IEvaluateGateThinkResultLogic } from "../interfaces/IEvaluateGateThinkResultLogic.ts";

@injectable()
export class EvaluateGateThinkResultLogic
  implements IEvaluateGateThinkResultLogic
{
  verify(
    artifact: unknown,
    expected: EvaluateGateThinkResultExpectation,
  ): LogicResult<EvaluateGateThinkVerificationDto> {
    const stale = (reason: string) =>
      ok<EvaluateGateThinkVerificationDto>(ErrorCode.Success, {
        stale: new FlagVo(true),
        reason: new TextVo(reason),
        result: null,
      });
    if (artifact === undefined || artifact === null)
      return stale("Think 結果 artifact が存在しません。");
    const parsed = parseEvaluateGateThinkResult(artifact);
    if (!parsed.success) return fail(ErrorCode.ValidationError, parsed.message);
    if (!parsed.data) return fail(ErrorCode.ValidationError);
    const result = parsed.data;
    if (result.prNumber.getValue() !== expected.prNumber.getValue())
      return stale(
        `PR 番号が不一致です: 期待 ${expected.prNumber.getValue()}, artifact ${result.prNumber.getValue()}`,
      );
    if (result.headSha.getValue() !== expected.headSha.getValue())
      return stale(
        `head SHA が不一致です: 期待 ${expected.headSha.getValue()}, artifact ${result.headSha.getValue()}`,
      );
    return ok(ErrorCode.Success, {
      stale: new FlagVo(false),
      reason: new TextVo(""),
      result,
    });
  }
}
