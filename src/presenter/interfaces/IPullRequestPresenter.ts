import type {
  ClientCreateCheckRunInputDto,
  ClientCreatePullRequestResultDto,
  IssuePrRenderInputDto,
  ProjectIntegrationPrRenderInputDto,
  PullRequestTemplateInputDto,
  RenderedPullRequestDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TemplatePathVo,
  TitleVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";

export type ReleaseCandidatePrRenderInput = {
  /** 次バージョン（x.y.z、先頭 v なし）。 */
  readonly version: string;
  readonly bump: VersionBumpVo;
  /** feature/tag-<x.y.z>。 */
  readonly headBranch: BranchName;
  /** デフォルトブランチ。 */
  readonly baseBranch: BranchName;
  readonly includedPullRequests: ReadonlyArray<{
    readonly number: number;
    readonly title?: string | null;
    /** 親 PR 番号（任意）。未指定・一覧に無い場合はバージョン直下に表示する。 */
    readonly parentNumber?: number | null;
  }>;
  /** デフォルトブランチへのマージ時に自動クローズする親 Project 等の Issue 番号。 */
  readonly closesIssueNumbers?: readonly number[];
  readonly template?:
    | PullRequestTemplateInputDto
    | {
        readonly titleTemplate?: TitleVo | string;
        readonly bodyTemplatePath?: TemplatePathVo | string;
      };
  readonly repoRoot?: string;
  readonly locale?: SupportedLocale;
};

export interface IPullRequestPresenter {
  renderReleaseCandidatePr(
    input: ReleaseCandidatePrRenderInput,
    locale?: SupportedLocale,
  ): { readonly title: string; readonly body: string };
  /** リリース候補 PR を未作成なら作成・既存なら本文（収録一覧）と base を更新し、レビュアー指定と version ラベル付与を行う。 */
  createOrUpdateReleaseCandidatePr(
    repository: RepositorySlug,
    input: ReleaseCandidatePrRenderInput & {
      readonly reviewers?: readonly string[];
    },
  ): Promise<{
    readonly pullRequestNumber: PullRequestNumber;
    readonly htmlUrl: string;
    readonly created?: boolean;
  }>;
  /** PR の version:* ラベルを排他的に付与・更新する。 */
  syncVersionLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    bump: VersionBumpVo,
  ): Promise<void>;
  /** PR の base ブランチのみを切り替える（title / body は維持）。 */
  updatePullRequestBase(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    baseBranch: BranchName,
  ): Promise<void>;
  renderTitle(
    template: TitleVo | string | null | undefined,
    variables: {
      readonly ISSUE_NUMBER: number;
      readonly ISSUE_TITLE: string;
      readonly HEAD_BRANCH?: string;
      readonly BASE_BRANCH?: string;
    },
    fallbackTemplate: string,
  ): string;
  ensureLinkedIssueReference(
    body: string,
    issueNumber: IssueNumber,
    keyword?: "Refs" | "Closes",
    issueKeyPrefix?: string,
    issueTitle?: string,
  ): string;
  renderIssuePr(
    input: IssuePrRenderInputDto,
    locale?: SupportedLocale,
  ): RenderedPullRequestDto;
  renderProjectIntegrationPr(
    input: ProjectIntegrationPrRenderInputDto,
    locale?: SupportedLocale,
  ): RenderedPullRequestDto;
  /** リポジトリの Git tag 名一覧を取得する。 */
  listTags(repository: RepositorySlug): Promise<string[]>;
  /** リモートブランチの存在確認。 */
  remoteBranchExists(
    repository: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean>;
  createRemoteBranchFromBase(
    repository: RepositorySlug,
    branch: BranchName,
    baseBranch: BranchName,
  ): Promise<{ readonly created: boolean }>;
  pushBranch(
    branch: BranchName,
    options?: { readonly forceWithLease?: boolean; readonly cwd?: string },
  ): void;
  createOrUpdatePullRequest(
    repository: RepositorySlug,
    input: {
      readonly headBranch: BranchName;
      readonly baseBranch: BranchName;
      readonly title: TitleVo | string;
      readonly body: BodyVo | string;
      readonly skipExistingLookup?: boolean;
      readonly draft?: boolean;
    },
  ): Promise<ClientCreatePullRequestResultDto>;
  convertToDraft?(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void>;
  removeAiLabel?(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    aiLabel?: LabelName | string,
  ): Promise<void>;
  upsertBodyNotice?(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    noticeBlock: string,
  ): Promise<void>;
  requestReviewers(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    reviewers: readonly string[],
  ): Promise<void>;
  setAutoReleaseGateLabel(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    eligible: boolean,
  ): Promise<void>;
  clearAutoReleaseGateLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
  ): Promise<void>;
  /** Check Run を記録する。権限不足・失敗は例外にせず false を返す。 */
  recordCheckRun(
    repository: RepositorySlug,
    input: ClientCreateCheckRunInputDto,
  ): Promise<boolean>;
  /** 修正対応済みの Check Run `toheros/revision`（external_id = レビュー ID）を記録する。 */
  recordRevisionCheckRun(
    repository: RepositorySlug,
    headSha: CommitSha,
    reviewId: CountVo | number,
  ): Promise<boolean>;
  postComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    body: string,
  ): Promise<void>;
  addLabels(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    labels: readonly (LabelName | string)[],
  ): Promise<void>;
  replyToReviewComment(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commentId: number,
    body: string,
  ): Promise<void>;
  squashMerge(
    repository: RepositorySlug,
    pullRequestNumber: PullRequestNumber,
    commitTitle?: string,
    expectedHeadSha?: CommitSha,
  ): Promise<void>;
}
