import type { ClientLabelDefinitionDto } from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";

/** 移行期間のスコープ指定。既存呼び出し元は `RepositorySlug` のまま渡せる。 */
export type LabelApiScope = TrackerScopeVo | RepositorySlug;

export interface IClientLabelApi {
  ensureLabel(
    repository: LabelApiScope,
    label: LabelName | string,
    options: ClientLabelDefinitionDto,
  ): Promise<void>;
  addLabels(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  setLabels(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  removeLabel(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
    label: LabelName | string,
  ): Promise<void>;
  listLabels(
    repository: LabelApiScope,
    itemNumber: IssueNumber | PullRequestNumber,
  ): Promise<LabelName[]>;
}
