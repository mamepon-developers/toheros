import type {
  ClientAppIdentityDto,
  ClientBranchCreateResultDto,
  ClientCreatePullRequestInputDto,
  ClientCreatePullRequestResultDto,
  ClientFailedCheckRunDto,
  ClientIssueCommentDto,
  ClientPullRequestDto,
  ClientPullRequestFileDto,
  ClientPullRequestRefDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  ClientUpdatePullRequestInputDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  CollaboratorPermissionVo,
  CommitSha,
  HeadCiStateVo,
  PullRequestNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";

export interface IClientPullRequestApi {
  branchExists(
    repository: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean>;
  createBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<ClientBranchCreateResultDto>;
  /** リポジトリの Git tag 名一覧（SemVer 判定は Logic 側）。 */
  listTags(repository: RepositorySlug): Promise<string[]>;
  findOpenByHead(
    repository: RepositorySlug,
    headBranch: BranchName,
    baseBranch?: BranchName,
  ): Promise<ClientPullRequestRefDto | null>;
  get(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestDto>;
  listReviews(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestReviewDto[]>;
  listReviewComments(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientReviewCommentDto[]>;
  listComments(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientIssueCommentDto[]>;
  /** 自 App の識別子（環境変数由来）。取得できない場合は null。 */
  getSelfAppIdentity(): ClientAppIdentityDto | null;
  createComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    body: string,
  ): Promise<void>;
  create(
    repository: RepositorySlug,
    input: ClientCreatePullRequestInputDto,
  ): Promise<ClientCreatePullRequestResultDto>;
  update(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    input: ClientUpdatePullRequestInputDto,
  ): Promise<ClientPullRequestRefDto>;
  /** 既存の Open PR を Draft PR に変換する（既に Draft の場合は何もしない）。 */
  convertToDraft?(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void>;
  requestReviewers(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    reviewers: readonly string[],
  ): Promise<void>;
  replyToReviewComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commentId: number,
    body: string,
  ): Promise<void>;
  /** PR の変更ファイル一覧（追加・削除行数付き）。 */
  listChangedFiles(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<ClientPullRequestFileDto[]>;
  /** PR ヘッドコミットの CI（check runs と commit status）が全て成功しているか。 */
  isHeadCiSucceeded(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<boolean>;
  /** 実行中の CI check-run が完了するまで待機したうえで成功しているかを返す（失敗確定時は即 false）。 */
  waitForHeadCiSucceeded?(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<boolean>;
  /** 実行中の CI check-run が完了するまで待機したうえで CI 状態（succeeded / pending / failed）を返す。 */
  waitForHeadCiState?(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<HeadCiStateVo>;
  /** PR ヘッドコミットで失敗している外部 CI Check Run の要約一覧を返す（Toheros 自身の実行は除外し、マスク・上限切り詰め済み）。 */
  listFailedCheckRuns?(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    headSha?: CommitSha | null,
  ): Promise<ClientFailedCheckRunDto[]>;
  /** 未解決（resolved=false かつ outdated でない）のレビュースレッド数。 */
  countUnresolvedReviewThreads(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<number>;
  /** ユーザーのリポジトリ権限（admin / maintain / write / triage / read / none）。取得できない場合は none。 */
  getCollaboratorPermission(
    repository: RepositorySlug,
    login: string,
  ): Promise<CollaboratorPermissionVo>;
  squashMerge(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commitTitle?: string,
    /** 指定時のみ Merge API の `sha`（ヘッド SHA の CAS 検証）として送る。 */
    expectedHeadSha?: CommitSha,
  ): Promise<void>;
}
