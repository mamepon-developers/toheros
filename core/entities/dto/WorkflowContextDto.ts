import type {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  IssueNumber,
  KanbanStatus,
  LabelName,
  Nullable,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TrackerScopeVo,
} from "../vo/index.ts";
import type { BoardConfigDto } from "./AiLoopConfigDto.ts";
import type { ClientItemStateDto } from "./ClientDto.ts";

/** @deprecated Use `ClientItemStateDto` instead. */
export type GitHubItemStateDto = ClientItemStateDto;

/** Issue being processed by a workflow stage. */
export interface IssueContextDto {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly state: ClientItemStateDto;
  readonly title: TextVo;
  readonly body: BodyVo;
  readonly labels: readonly LabelName[];
  readonly status: KanbanStatus | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
}

/** Pull Request being evaluated / revised. */
export interface PullRequestContextDto {
  readonly repository: RepositorySlug;
  readonly pullRequestNumber: PullRequestNumber;
  readonly linkedIssueNumber: IssueNumber | null;
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly title: TextVo;
  readonly body: BodyVo;
  readonly labels: readonly LabelName[];
  /** PR の head SHA（Check Run の記録先。不明なら未指定）。 */
  readonly headSha?: CommitSha | null;
}

/** Label -> board status/risk synchronisation request (`null` = leave unchanged / cleared). */
export interface KanbanSyncDto {
  readonly repository: RepositorySlug;
  readonly issueNumber: IssueNumber;
  readonly fromStatus: KanbanStatus | null;
  readonly toStatus: KanbanStatus | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
}

/** 排他ラベル（`status:` / `impact:` / `severity:`）の同期リクエスト。`board` 指定時は Projects v2 ボードも同一プロセスで同期する。 */
export interface KanbanLabelSyncRequestDto {
  readonly repository: RepositorySlug;
  /** チケット・ボード・ラベル操作先。未指定時は `repository` から導出する。 */
  readonly trackerScope?: TrackerScopeVo;
  readonly issueNumber: IssueNumber;
  readonly status?: Nullable<KanbanStatus>;
  readonly impact?: Nullable<RiskImpact>;
  readonly severity?: Nullable<RiskSeverity>;
  readonly board?: Nullable<BoardConfigDto>;
}

/** カンバン（排他ラベル + Projects v2 ボードフィールド）同期リクエスト。 */
export interface KanbanSyncRequestDto extends KanbanLabelSyncRequestDto {
  readonly board: BoardConfigDto;
  readonly projectNumberOverride?: Nullable<CountVo>;
}

/** Parent Project Issue and its sub-issues. */
export interface ParentProjectHierarchyDto {
  readonly parent: IssueContextDto;
  readonly subIssues: readonly IssueContextDto[];
  readonly integrationBranch: BranchName | null;
}
