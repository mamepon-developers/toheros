import type {
  ClientCheckRunDto,
  ClientCreateCheckRunInputDto,
} from "../../../core/entities/dto/index.ts";
import type {
  CommitSha,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface IClientCheckRunApi {
  /** ref（head SHA）の Check Run 一覧。権限不足（403/404）の場合は警告を出して空配列を返す。 */
  listForRef(
    repository: RepositorySlug,
    headSha: CommitSha,
  ): Promise<ClientCheckRunDto[]>;
  /** Check Run を作成する。権限不足（403/404）の場合は警告を出して false を返し、例外にしない。 */
  create(
    repository: RepositorySlug,
    input: ClientCreateCheckRunInputDto,
  ): Promise<boolean>;
}
