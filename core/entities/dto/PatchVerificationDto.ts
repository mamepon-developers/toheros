import type { CountVo, TextVo } from "../vo/index.ts";
import type { ThinkResultDto } from "./ThinkResultDto.ts";

/** `protectedGlobs` に一致した変更パスと一致 glob の組。 */
export interface PatchMetaPathMatchDto {
  readonly filePath: TextVo;
  readonly matchedGlobs: readonly TextVo[];
}

/** 追加行から検出された秘密情報パターン（値そのものは保持しない）。 */
export interface PatchSecretFindingDto {
  readonly filePath: TextVo;
  readonly kind: TextVo;
}

/** パッチ検証に成功した結果。 */
export interface PatchVerificationDto {
  readonly changedFiles: readonly TextVo[];
  readonly totalLinesChanged: CountVo;
  readonly thinkResult: ThinkResultDto;
  readonly metaPathMatches?: readonly PatchMetaPathMatchDto[];
  readonly blockedExecutionPaths?: readonly TextVo[];
  readonly secretFindings?: readonly PatchSecretFindingDto[];
}
