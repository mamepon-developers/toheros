import type { TextVo } from "../../../core/entities/vo/index.ts";

export interface IProtectedPathLogic {
  /**
   * `git diff --name-only` の出力（改行区切り）から `protectedGlobs` に一致する変更ファイルを返す。
   * AI が保護領域（`.github/**` 等）を変更した差分を push 前に検出するために使う。
   */
  findProtectedPathChanges(
    nameOnlyDiffOutput: string,
    protectedGlobs: readonly (TextVo | string)[],
  ): readonly string[];
}
