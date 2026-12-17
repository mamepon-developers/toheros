import type { ClientLabelDefinitionDto } from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  LabelName,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";

export interface IClientLabelApi {
  ensureLabel(
    repository: TrackerScopeVo,
    label: LabelName | string,
    options: ClientLabelDefinitionDto,
  ): Promise<void>;
  addLabels(
    repository: TrackerScopeVo,
    itemNumber: IssueNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  setLabels(
    repository: TrackerScopeVo,
    itemNumber: IssueNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  removeLabel(
    repository: TrackerScopeVo,
    itemNumber: IssueNumber,
    label: LabelName | string,
  ): Promise<void>;
  listLabels(
    repository: TrackerScopeVo,
    itemNumber: IssueNumber,
  ): Promise<LabelName[]>;
}
