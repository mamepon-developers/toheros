import type {
  RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export interface IClientRepositoryFileApi {
  /**
   * 指定リポジトリの既定ブランチにあるファイルを UTF-8 で読む。
   * ファイルがない場合は `null`、それ以外の失敗は応答本文を含まない `AppError`。
   */
  readDefaultBranchFile(
    repository: RepositorySlug,
    path: TextVo,
  ): Promise<TextVo | null>;
}
