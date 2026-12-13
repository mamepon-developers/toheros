import type { CountVo, TextVo } from "../vo/index.ts";

/** `git diff --numstat` の 1 ファイル分の変更統計。 */
export interface DiffFileStatDto {
  readonly filePath: TextVo;
  readonly added: CountVo;
  readonly deleted: CountVo;
}
