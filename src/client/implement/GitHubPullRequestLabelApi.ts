import { inject, injectable } from "inversify";
import type { ClientLabelDefinitionDto } from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import {
  LabelName,
  type PullRequestNumber,
  type RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientPullRequestLabelApi } from "../interfaces/IClientPullRequestLabelApi.ts";

const strOf = (l: LabelName | string): string =>
  l instanceof LabelName ? l.getValue() : String(l);

@injectable()
export class GitHubPullRequestLabelApi implements IClientPullRequestLabelApi {
  constructor(
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  async ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options: ClientLabelDefinitionDto,
  ): Promise<void> {
    const repo = repository.getValue(),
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
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    if (names.length === 0) return;
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${itemNumber.getValue()}/labels`,
      {
        method: "POST",
        body: JSON.stringify({ labels: names }),
      },
    );
  }

  async setLabels(
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void> {
    const names = labels.map((l) => strOf(l).trim()).filter(Boolean);
    await this.http.rest(
      `/repos/${repository.getValue()}/issues/${itemNumber.getValue()}/labels`,
      {
        method: "PUT",
        body: JSON.stringify({ labels: names }),
      },
    );
  }

  async removeLabel(
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
    label: LabelName | string,
  ): Promise<void> {
    const name = strOf(label).trim();
    if (!name) return;
    await this.http
      .rest(
        `/repos/${repository.getValue()}/issues/${itemNumber.getValue()}/labels/${encodeURIComponent(name)}`,
        { method: "DELETE" },
      )
      .catch(() => {});
  }

  async listLabels(
    repository: RepositorySlug,
    itemNumber: PullRequestNumber,
  ): Promise<LabelName[]> {
    const res = await this.http.rest<{
      labels?: Array<{ name?: string } | string>;
    }>(`/repos/${repository.getValue()}/issues/${itemNumber.getValue()}`);
    return (res.labels ?? [])
      .map((l) => (typeof l === "string" ? l : (l.name ?? "")))
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => new LabelName(name));
  }
}
