import type {
  AdvanceParentProjectContextDto,
  ClientIssueEventDto,
  CrossRepoParentTargetDto,
  IssueContextDto,
  StaleWaitMergedIssueDto,
  SyncKanbanResultDto,
  ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  PullRequestNumber,
} from "../../../core/entities/vo/index.ts";

export interface SyncKanbanPullRequestLink {
  readonly pullRequestNumber: PullRequestNumber;
  readonly htmlUrl: string;
  readonly title: string;
  readonly headBranch: BranchName;
  readonly isProjectIntegrationPr?: boolean;
}

export interface SyncKanbanContextDto {
  readonly issue: IssueContextDto;
  readonly config: ToherosConfigDto;
  readonly eventAction: string;
  readonly triggerLabel?: string;
  readonly issueEvents?: readonly ClientIssueEventDto[];
  readonly hasParent?: boolean;
  readonly subIssueCount?: number;
  /** 子 Issue がすべて別リポジトリにあるか（Close 時のみ判定。不明な場合は省略）。 */
  readonly childrenOnlyInOtherRepositories?: boolean;
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  readonly defaultBranch?: BranchName;
  readonly loadDefaultBranch: (() => Promise<BranchName>) | null;
  readonly pullRequestLink?: SyncKanbanPullRequestLink | null;
  /** 対象 Issue に紐づく PR が既にマージ済みかどうか（省略時は checkLinkedPullRequestMerged で遅延判定）。 */
  readonly linkedPullRequestMerged?: boolean;
  /** Wait 状態の対象 Issue について、紐づく PR がマージ済みかを判定する。 */
  readonly checkLinkedPullRequestMerged:
    | ((issue: IssueContextDto) => Promise<boolean>)
    | null;
  /** リポジトリ内で関連 PR がマージ済みなのに `status:wait` のまま残っている Issue 一覧を取得する。 */
  readonly loadStaleWaitMergedIssues:
    | (() => Promise<readonly StaleWaitMergedIssueDto[]>)
    | null;
  /** 書き込み直前に最新の Issue を再読込する（無ければ ctx.issue を使用）。 */
  readonly loadLatestIssue: (() => Promise<IssueContextDto>) | null;
  /** Lazily resolves the parent Project context after the Kanban sync (only when reaching Release). */
  readonly loadParentAdvanceContext:
    | (() => Promise<AdvanceParentProjectContextDto | null>)
    | null;
  /** Lazily resolves a Cross-Repo parent target when a child Issue reaches Release / Done. */
  readonly loadCrossRepoParentTarget:
    | (() => Promise<CrossRepoParentTargetDto | null>)
    | null;
  /** workflow_dispatch 等で親 Repo の advance-parent を直接起動する場合の親ターゲット。 */
  readonly dispatchAdvanceParentTarget?: CrossRepoParentTargetDto | null;
}

export interface ISyncKanbanHandler {
  handle(
    context: SyncKanbanContextDto,
  ): Promise<LogicResult<SyncKanbanResultDto>>;
}
