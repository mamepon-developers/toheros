import type { ClientLabelDefinitionDto } from "../../../core/entities/dto/index.ts";
import type {
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

/** コードリポジトリ上の Pull Request 専用ラベル契約（チケット側 provider 切替の対象外）。 */
export interface IClientPullRequestLabelApi {
  ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options: ClientLabelDefinitionDto,
  ): Promise<void>;
  addLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  setLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  removeLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    label: LabelName | string,
  ): Promise<void>;
  listLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<LabelName[]>;
}
