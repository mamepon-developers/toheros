import { inject, injectable } from "inversify";
import type { ClientLabelDefinitionDto } from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import {
  type IssueNumber,
  LabelName,
  type PullRequestNumber,
  type RepositorySlug,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  IClientLabelApi,
  LabelApiScope,
} from "../interfaces/IClientLabelApi.ts";
import type { IClientPullRequestLabelApi } from "../interfaces/IClientPullRequestLabelApi.ts";

const strOf = (l: LabelName | string): string =>
  l instanceof LabelName ? l.getValue() : String(l);

/** スコープを RepositorySlug へ解決する。Jira スコープは AppError。 */
const resolveRepository = (scope: LabelApiScope): RepositorySlug =>
  scope instanceof TrackerScopeVo ? scope.toRepositorySlug() : scope;

@injectable()
export class GitHubLabelApi
  implements IClientLabelApi, IClientPullRequestLabelApi
{
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  async ensureLabel(
    repository: LabelApiScope,
    label: LabelName | string,
    options: ClientLabelDefinitionDto,
  ): Promise<void> {
    const repo = resolveRepository(repository).getValue(),
      name = strOf(label).trim(),
      color = options.color.getValue(),
      description = options.description?.getValue();
    try {
      await this.http.rest(`/repos/${repo}/labels/${encodeURIComponent(name)}`);
    } catch {
      await this.http
        .rest(`/repos/${repo}/labels`, {
          method: "POST",
          body: JSON.stringify({
            name,
            color,
            ...(description ? { description } : {}),
          }),
        })
        .catch(() => {});
    }
  }

  async addLabels(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    if (names.length === 0) return;
    await this.http.rest(
      `/repos/${resolveRepository(repository).getValue()}/issues/${itemNumber.getValue()}/labels`,
      {
        method: "POST",
        body: JSON.stringify({ labels: names }),
      },
    );
  }

  async setLabels(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    await this.http.rest(
      `/repos/${resolveRepository(repository).getValue()}/issues/${itemNumber.getValue()}/labels`,
      {
        method: "PUT",
        body: JSON.stringify({ labels: names }),
      },
    );
  }

  async removeLabel(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
    label: LabelName | string,
  ): Promise<void> {
    const name = strOf(label).trim();
    if (!name) return;
    await this.http
      .rest(
        `/repos/${resolveRepository(repository).getValue()}/issues/${itemNumber.getValue()}/labels/${encodeURIComponent(name)}`,
        { method: "DELETE" },
      )
      .catch(() => {});
  }

  async listLabels(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
  ): Promise<LabelName[]> {
    const res = await this.http.rest<{
      labels?: Array<{ name?: string } | string>;
    }>(
      `/repos/${resolveRepository(repository).getValue()}/issues/${itemNumber.getValue()}`,
    );
    return (res.labels ?? [])
      .map((l) => (typeof l === "string" ? l : (l.name ?? "")))
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => new LabelName(name));
  }
}
