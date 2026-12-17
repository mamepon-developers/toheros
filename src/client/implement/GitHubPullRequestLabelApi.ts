import { inject, injectable } from "inversify";
import type { ClientLabelDefinitionDto } from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import {
  IssueNumber,
  type LabelName,
  type PullRequestNumber,
  type RepositorySlug,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientPullRequestLabelApi } from "../interfaces/IClientPullRequestLabelApi.ts";
import { GitHubLabelApi } from "./GitHubLabelApi.ts";

/** GitHub REST API では PR ラベルも `/repos/{owner}/{repo}/issues/{number}/labels` を使用する。 */
@injectable()
export class GitHubPullRequestLabelApi implements IClientPullRequestLabelApi {
  private readonly inner: GitHubLabelApi;
  constructor(@inject(DI_TYPES.GitHubHttpClient) http: IGitHubHttpClient) {
    this.inner = new GitHubLabelApi(http);
  }

  ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options: ClientLabelDefinitionDto,
  ): Promise<void> {
    return this.inner.ensureLabel(
      TrackerScopeVo.fromRepository(repository),
      label,
      options,
    );
  }

  addLabels(
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    return this.inner.addLabels(
      TrackerScopeVo.fromRepository(repository),
      new IssueNumber(itemNumber.getValue()),
      labels,
    );
  }

  setLabels(
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    return this.inner.setLabels(
      TrackerScopeVo.fromRepository(repository),
      new IssueNumber(itemNumber.getValue()),
      labels,
    );
  }

  removeLabel(
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
    label: LabelName | string,
  ): Promise<void> {
    return this.inner.removeLabel(
      TrackerScopeVo.fromRepository(repository),
      new IssueNumber(itemNumber.getValue()),
      label,
    );
  }

  listLabels(
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
  ): Promise<LabelName[]> {
    return this.inner.listLabels(
      TrackerScopeVo.fromRepository(repository),
      new IssueNumber(itemNumber.getValue()),
    );
  }
}
