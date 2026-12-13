import type { CountVo, TextVo } from "../vo/index.ts";
import type { ThinkResultDto } from "./ThinkResultDto.ts";

/** パッチ検証に成功した結果。 */
export interface PatchVerificationDto {
  readonly changedFiles: readonly TextVo[];
  readonly totalLinesChanged: CountVo;
  readonly thinkResult: ThinkResultDto;
}
