import type {
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
} from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TrackerScopeVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
export interface IKanbanPresenter {
  ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options?: {
      readonly target?: "issue" | "pull_request";
      /** チケット側ラベル操作先。未指定時は repository から導出する。 */
      readonly trackerScope?: TrackerScopeVo;
    },
  ): Promise<void>;
  /** version:* ラベルを排他的に付与し、古い version:* ラベルを削除する（未作成なら動的作成）。 */
  syncVersionLabel(
    repository: RepositorySlug,
    itemNumber: IssueNumber | PullRequestNumber,
    bump: VersionBumpVo,
    options?: {
      readonly target?: "issue" | "pull_request";
      /** チケット側ラベル操作先。未指定時は repository から導出する。 */
      readonly trackerScope?: TrackerScopeVo;
    },
  ): Promise<void>;
  /** 排他ラベル（status/impact/severity）の REST 付与と古い同種ラベル削除のみを行う（Projects v2 GraphQL は呼ばない）。 */
  syncIssueLabels(request: KanbanLabelSyncRequestDto): Promise<void>;
  syncIssueKanban(
    request: KanbanSyncRequestDto,
  ): Promise<{ readonly projectItemId: string | null }>;
}
