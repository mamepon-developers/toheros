import type {
  ClientEventPayloadDto,
  ToherosConfigDto,
} from "../../../../core/entities/dto/index.ts";
import type {
  BranchName,
  GitAuthorVo,
  RepositorySlug,
} from "../../../../core/entities/vo/index.ts";

/** 設定ファイル読込と実行環境メタ情報取得を集約するソース。 */
export interface IRouterConfigSource {
  /** ローカルの設定ファイル候補を探索して読み込む（無ければ既定値）。 */
  loadConfig(): ToherosConfigDto;
  /** PR 系ステージ用に、head ではなくベースブランチから設定を読み込む。 */
  loadPrStageConfig(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
  ): Promise<ToherosConfigDto>;
  /** 他リポジトリの既定ブランチから標準の候補パス順に設定を読み込む（読めない場合は `null`）。 */
  loadRemoteConfig(repo: RepositorySlug): Promise<ToherosConfigDto | null>;
  /** 生の設定オブジェクトを既定値補完して正規化する。 */
  normalizeRawConfig(raw: unknown): ToherosConfigDto;
  readEventPayload(): ClientEventPayloadDto | null;
  repo(): RepositorySlug;
  runUrl(repo: RepositorySlug): string;
  commitAuthor(): GitAuthorVo;
  resolveDefaultBranch(
    repo: RepositorySlug,
    ev?: ClientEventPayloadDto | null,
  ): Promise<BranchName>;
}
