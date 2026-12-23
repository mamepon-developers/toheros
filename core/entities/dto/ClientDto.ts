import type {
  AuthorAssociationVo,
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  ClientActorVo,
  CommitSha,
  CountVo,
  EventActionVo,
  FlagVo,
  IssueEventTypeVo,
  IssueNumber,
  IssueStateFilterVo,
  ItemStateVo,
  LabelColorVo,
  LabelName,
  LabelTargetVo,
  Nullable,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  TextVo,
  TitleVo,
  TrackerScopeVo,
} from "../vo/index.ts";

/** Tracker-agnostic open/closed state of an issue or pull request. */
export type ClientItemStateDto = ItemStateVo;

/** Label definition metadata passed to `IClientLabelApi.ensureLabel`. */
export interface ClientLabelDefinitionDto {
  readonly color: LabelColorVo;
  readonly description?: TextVo;
  readonly target?: LabelTargetVo;
}

/** Input payload for creating a new issue via `IClientIssueApi.create`. */
export interface ClientCreateIssueInputDto {
  readonly title: TitleVo;
  readonly body?: BodyVo;
  readonly labels?: readonly LabelName[];
}

/** Newly created issue metadata returned by `IClientIssueApi.create`. */
export interface ClientCreatedIssueDto {
  readonly id: CountVo;
  readonly nodeId: TextVo;
  readonly issueNumber: IssueNumber;
  readonly htmlUrl: TextVo;
}

/** Input payload for linking a child sub-issue to a parent issue via `IClientIssueApi.linkSubIssue`. */
export interface ClientLinkSubIssueInputDto {
  readonly parentIssueNumber: IssueNumber;
  readonly parentNodeId?: TextVo;
  readonly childIssueNumber: IssueNumber;
  readonly childNodeId?: TextVo;
  readonly childDatabaseId?: CountVo;
  /** 子 Issue の所属リポジトリ（未指定時は親と同じ repository 引数を使う）。 */
  readonly childRepository?: RepositorySlug;
}

/** Result of creating a remote branch from a base branch via `IClientPullRequestApi.createBranchFromBase`. */
export type ClientBranchCreateResultDto = BranchCreateResultVo;

export interface ClientPullRequestFileDto {
  readonly filename: TextVo;
  readonly additions: CountVo;
  readonly deletions: CountVo;
}

export interface ClientPullRequestRefDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly htmlUrl: TextVo;
  /** 取得できた場合の head SHA。 */
  readonly headSha?: CommitSha | null;
  readonly draft?: FlagVo;
}

export interface ClientCreatePullRequestInputDto {
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly title: TitleVo;
  readonly body: BodyVo;
  readonly draft?: FlagVo;
}

export interface ClientUpdatePullRequestInputDto {
  readonly title: TitleVo;
  readonly body: BodyVo;
  /** 指定時のみ PR の base ブランチを変更する。 */
  readonly baseBranch?: BranchName;
}

export interface ClientCreatePullRequestResultDto {
  readonly created: FlagVo;
  readonly pullRequest: ClientPullRequestRefDto | null;
  readonly conflictReason: TextVo | null;
}

export interface ClientBoardFieldOptionDto {
  readonly id: TextVo;
  readonly name: TitleVo;
  readonly color?: TextVo;
}

export interface ClientBoardFieldDto {
  readonly id: TextVo;
  readonly name: TitleVo;
  readonly options: readonly ClientBoardFieldOptionDto[];
}

export interface ClientBoardDto {
  readonly id: TextVo;
  readonly number: CountVo;
  readonly fields: readonly ClientBoardFieldDto[];
}

export interface ClientResolveBoardInputDto {
  /** チケット管理空間（Jira は GitHub 具象で AppError）。 */
  readonly scope: TrackerScopeVo;
  readonly owner?: TextVo;
  readonly projectNumber?: CountVo | null;
}

export interface ClientUpdateSingleSelectFieldInputDto {
  readonly boardId: TextVo;
  readonly itemId: TextVo;
  readonly fieldId: TextVo;
  readonly optionId: TextVo;
}

export interface ClientEnsureSingleSelectOptionInputDto {
  readonly fieldId: TextVo;
  readonly optionName: TitleVo;
  readonly color: TextVo;
  readonly description?: TextVo;
}

export interface ClientAddBoardItemResultDto {
  readonly added: FlagVo;
  readonly itemId: TextVo | null;
  readonly conflictReason: TextVo | null;
}

export interface ClientIssueDto {
  readonly issueNumber: IssueNumber;
  readonly nodeId: TextVo;
  readonly state?: ClientItemStateDto;
  readonly title?: TextVo;
  readonly body?: BodyVo;
  readonly labels: readonly LabelName[];
  /** Issue の所属リポジトリ（Cross-Repo 階層で取得できた場合のみ。未指定なら問い合わせ元リポジトリ）。 */
  readonly repository?: RepositorySlug;
  readonly isPullRequest?: FlagVo;
  readonly hasParent?: FlagVo;
  readonly subIssueCount?: CountVo;
  readonly authorAssociation?: AuthorAssociationVo | null;
  readonly user?: ClientActorVo | null;
}

export interface ClientIssueEventDto {
  readonly id: CountVo;
  readonly event: IssueEventTypeVo;
  readonly createdAt?: TextVo;
  readonly label?: LabelName | null;
}

/** コメントを書き込んだ GitHub App 等の識別子（`performed_via_github_app` の id / slug）。 */
export interface ClientAppIdentityDto {
  readonly id?: CountVo | null;
  readonly slug?: TextVo | null;
}

/** Check Run（`toheros/revision` / `toheros/gate2`）の取得結果。 */
export interface ClientCheckRunDto {
  readonly name: TextVo;
  readonly externalId?: TextVo | null;
  readonly conclusion?: TextVo | null;
  /** Check Run を作成した App（自 App 検証に使う）。 */
  readonly app?: ClientAppIdentityDto | null;
}

/** 失敗した CI Check Run の要約取得結果（秘密情報マスク・文字数上限切り詰め済み）。 */
export interface ClientFailedCheckRunDto {
  readonly name: TextVo;
  readonly conclusion: TextVo;
  readonly detailsUrl: Nullable<TextVo>;
  readonly summary: TextVo;
}

/** Check Run 作成入力。 */
export interface ClientCreateCheckRunInputDto {
  readonly name: TextVo;
  readonly headSha: CommitSha;
  readonly externalId?: TextVo | null;
  readonly conclusion: TextVo;
  readonly title: TextVo;
  readonly summary: TextVo;
}
export interface ClientIssueCommentDto {
  readonly body?: BodyVo | null;
  readonly createdAt?: TextVo;
  /** トラッカーの作成者関連（GitHub の `author_association`: OWNER / MEMBER / COLLABORATOR 等）。 */
  readonly authorAssociation?: AuthorAssociationVo | null;
  readonly user?: ClientActorVo | null;
  /** コメントを書き込んだ App（App 経由でない場合は null / 未指定）。 */
  readonly performedViaApp?: ClientAppIdentityDto | null;
}

export interface ClientListIssuesOptionsDto {
  readonly state?: IssueStateFilterVo;
  readonly labels?: readonly LabelName[];
  readonly limit?: CountVo;
  /** true の場合は全ページを取得する（`limit` は無視する）。 */
  readonly allPages?: FlagVo;
}

export interface ClientIssueHierarchyDto {
  readonly parent: ClientIssueDto | null;
  readonly subIssues: readonly ClientIssueDto[];
  readonly parentSubIssues: readonly ClientIssueDto[];
}

export interface ClientPullRequestDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly state: ClientItemStateDto;
  readonly title: TextVo;
  readonly body: BodyVo;
  readonly headBranch: BranchName;
  /** PR の現在の head SHA（取得できない場合は null/未指定）。 */
  readonly headSha?: CommitSha | null;
  readonly baseBranch: BranchName;
  readonly labels: readonly LabelName[];
  readonly mergeable: FlagVo | null;
  readonly mergeableState: PullRequestMergeableStateVo | null;
  readonly merged?: Nullable<FlagVo>;
  readonly draft?: FlagVo;
}

/**
 * 外部トラッカー／Webhook ペイロード（GitHub REST API・`$GITHUB_EVENT_PATH` 等）の snake_case キー名
 * （`pull_request`, `author_association`, `submitted_at`, `pull_request_review_id`, `in_reply_to_id`,
 * `original_line`, `diff_hunk`, `parent_issue_url`, `sub_issues_summary`, `mergeable_state`,
 * `default_branch`, `head_commit` 等）は `src/client/implement/` の具象アダプタ内に閉じ込め、
 * DTO 契約では他の `Client*Dto` と同様に camelCase かつ `Nullable<Vo>`（欠損・`null` は `null`）で表現する。
 */

export interface ClientPullRequestReviewDto {
  readonly id: CountVo;
  readonly state: Nullable<PullRequestReviewStateVo>;
  readonly body: Nullable<BodyVo>;
  readonly submittedAt: Nullable<TextVo>;
  readonly htmlUrl: Nullable<TextVo>;
  readonly authorAssociation: Nullable<AuthorAssociationVo>;
  readonly user: Nullable<ClientActorVo>;
  /** レビュー対象コミット SHA（GitHub の `commit_id`）。欠落時は `null`。 */
  readonly commitId?: CommitSha | null;
}

export interface ClientReviewCommentDto {
  readonly id: CountVo;
  readonly pullRequestReviewId: Nullable<CountVo>;
  readonly inReplyToId: Nullable<CountVo>;
  readonly path: TextVo;
  readonly line: Nullable<CountVo>;
  readonly originalLine: Nullable<CountVo>;
  readonly diffHunk: Nullable<TextVo>;
  readonly body: BodyVo;
  readonly authorAssociation: Nullable<AuthorAssociationVo>;
  readonly user: Nullable<ClientActorVo>;
}

export interface ClientEventIssueDto {
  readonly issueNumber: IssueNumber;
  readonly id: Nullable<CountVo>;
  readonly nodeId: Nullable<TextVo>;
  readonly title: Nullable<TextVo>;
  readonly body: Nullable<BodyVo>;
  readonly state: Nullable<ClientItemStateDto>;
  readonly isPullRequest: FlagVo;
  readonly hasParent: Nullable<FlagVo>;
  readonly subIssueCount: Nullable<CountVo>;
  readonly authorAssociation: Nullable<AuthorAssociationVo>;
  readonly user: Nullable<ClientActorVo>;
  readonly labels: readonly LabelName[];
}

export interface ClientEventPullRequestDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly state: Nullable<ClientItemStateDto>;
  readonly title: Nullable<TextVo>;
  readonly body: Nullable<BodyVo>;
  readonly mergeable: Nullable<FlagVo>;
  readonly mergeableState: Nullable<PullRequestMergeableStateVo>;
  readonly headBranch: Nullable<BranchName>;
  readonly headSha?: CommitSha | null;
  readonly baseBranch: Nullable<BranchName>;
  readonly labels: readonly LabelName[];
  readonly merged?: Nullable<FlagVo>;
  readonly draft?: Nullable<FlagVo>;
}

export interface ClientEventReviewDto {
  readonly id: Nullable<CountVo>;
  readonly state: Nullable<PullRequestReviewStateVo>;
  readonly authorAssociation: Nullable<AuthorAssociationVo>;
  readonly user: Nullable<ClientActorVo>;
  readonly commitId?: CommitSha | null;
}

export interface ClientEventWorkflowRunDto {
  readonly id: Nullable<CountVo>;
  readonly name: Nullable<TextVo>;
  readonly path?: Nullable<TextVo>;
  readonly referencedWorkflowPaths?: readonly TextVo[];
  readonly event: Nullable<TextVo>;
  readonly conclusion: Nullable<TextVo>;
  readonly headBranch: Nullable<BranchName>;
  readonly headSha: Nullable<CommitSha>;
  readonly headRepositoryFullName: Nullable<RepositorySlug>;
  readonly isFork: FlagVo;
  readonly actor: Nullable<ClientActorVo>;
  readonly pullRequestNumbers: readonly PullRequestNumber[];
}

export interface ClientEventPayloadDto {
  readonly action: Nullable<EventActionVo>;
  readonly label: Nullable<LabelName>;
  /** イベントを発生させたアクター（`labeled` ではラベル付与者）。 */
  readonly sender: Nullable<ClientActorVo>;
  readonly issue: Nullable<ClientEventIssueDto>;
  readonly pullRequest: Nullable<ClientEventPullRequestDto>;
  readonly defaultBranch: Nullable<BranchName>;
  readonly headCommitMessage: Nullable<TextVo>;
  /** `pull_request_review` イベント時のレビュー情報。 */
  readonly review: Nullable<ClientEventReviewDto>;
  /** `workflow_run` イベント時の完了ワークフロー情報。 */
  readonly workflowRun?: Nullable<ClientEventWorkflowRunDto>;
  /** `workflow_dispatch` 等で指定された親 Project Issue 番号。 */
  readonly dispatchParentIssueNumber?: Nullable<IssueNumber>;
  /** `workflow_dispatch` 等で指定された親 Project リポジトリスラッグ。 */
  readonly dispatchParentRepository?: Nullable<RepositorySlug>;
}

/** CI 実行基盤から読み取った実行環境・イベント情報のスナップショット DTO。 */
export interface ClientRunContextDto {
  readonly repository: RepositorySlug;
  readonly runUrl: TextVo;
  readonly outputFilePath: Nullable<TextVo>;
  readonly eventPayload: Nullable<ClientEventPayloadDto>;
}
