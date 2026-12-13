import type { ClientLabelDefinitionDto } from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface IClientLabelApi {
  ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options: ClientLabelDefinitionDto,
  ): Promise<void>;
  addLabels(
    repository: RepositorySlug,
    itemNumber: IssueNumber | PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  setLabels(
    repository: RepositorySlug,
    itemNumber: IssueNumber | PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  removeLabel(
    repository: RepositorySlug,
    itemNumber: IssueNumber | PullRequestNumber,
    label: LabelName | string,
  ): Promise<void>;
  listLabels(
    repository: RepositorySlug,
    itemNumber: IssueNumber | PullRequestNumber,
  ): Promise<LabelName[]>;
}
