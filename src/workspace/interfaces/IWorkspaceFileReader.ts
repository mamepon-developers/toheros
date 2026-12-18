import type { FileBundleCandidateInputDto } from "../../../core/entities/dto/index.ts";
import type { PositiveIntVo, TextVo } from "../../../core/entities/vo/index.ts";

export type WorkspaceFileReadOptions = {
  readonly cwd?: TextVo | string;
  readonly maxReadBytes?: PositiveIntVo | number;
};

/**
 * Prepare ステージ用の読み取り専用ワークスペースファイルリーダー。
 * ルート外の symlink 脱出・ディレクトリ・ロックファイル・バイナリは除外し、失敗時は例外を投げずスキップする。
 */
export interface IWorkspaceFileReader {
  readSafeTextFiles(
    candidatePaths: readonly (TextVo | string)[],
    options?: WorkspaceFileReadOptions,
  ): readonly FileBundleCandidateInputDto[];
}
