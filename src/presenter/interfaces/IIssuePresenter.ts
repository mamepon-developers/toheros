import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ChecklistItemDto,
  ClientCreatedIssueDto,
  DecisionItemDto,
  ReviewGateCommentInputDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type { TemplateVariables } from "../../../core/entities/utility/index.ts";
import type {
  CountVo,
  IssueNumber,
  LabelName,
  RepositorySlug,
  TextVo,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";

export interface HumanDecisionCommentOptions {
  readonly statusLabel?: string;
  readonly pullRequestNumber?: number | null;
  readonly decisionItems?: readonly DecisionItemDto[];
  readonly resumeStatusLabel?: string;
}

export interface ProjectIntegrationPrRef {
  readonly number: number;
  readonly htmlUrl?: string | null;
  readonly title?: string | null;
}

export interface IIssuePresenter {
  renderSpecBody(
    variables: TemplateVariables,
    locale?: SupportedLocale,
  ): string;
  renderReviewGateComment(
    input: ReviewGateCommentInputDto,
    locale?: SupportedLocale,
  ): string;
  upsertPullRequestSection(
    issueBody: string,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
  ): string;
  upsertChildPullRequestLink(
    parentBody: string,
    childIssueNumber: number,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
    locale?: SupportedLocale,
  ): string;
  linkChildPullRequestToParent(
    repository: RepositorySlug,
    parentIssueNumber: IssueNumber,
    childIssueNumber: IssueNumber,
    prUrl: string,
    prTitle?: string,
    prNumber?: number,
    trackerScope?: TrackerScopeVo,
    locale?: SupportedLocale,
  ): Promise<void>;
  extractUncheckedChecklist(markdown: string): readonly ChecklistItemDto[];
  applyVerifiedChecklist(
    markdown: string,
    verifiedIndices: readonly number[],
  ): string;
  formatProjectIntegrationPrLine(
    pr?: ProjectIntegrationPrRef | null,
    locale?: SupportedLocale,
  ): string;
  upsertProjectIntegrationPrLine(
    body: string,
    pr?: ProjectIntegrationPrRef | null,
    locale?: SupportedLocale,
  ): string;
  /** 子 Issue の進捗リンク節を本文へ冪等に upsert する（別リポジトリは `owner/repo#N`）。 */
  upsertSubIssueProgressLinks(
    body: string,
    subIssues: readonly {
      readonly issueNumber: number;
      readonly repository?: string;
      readonly title?: string;
    }[],
  ): string;
  postComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
    trackerScope?: TrackerScopeVo,
  ): Promise<void>;
  postWaitComment(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    reason: string,
    locale?: SupportedLocale,
    category?: WaitReasonCategory,
    aiLabel?: LabelName | string,
    trackerScope?: TrackerScopeVo,
    options?: HumanDecisionCommentOptions,
  ): Promise<void>;
  removeAiLabel?(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    aiLabel?: LabelName | string,
    trackerScope?: TrackerScopeVo,
  ): Promise<void>;
  createIssue(
    repository: RepositorySlug,
    input: {
      readonly title: string;
      readonly body?: string;
      readonly labels?: readonly (LabelName | string)[];
    },
    trackerScope?: TrackerScopeVo,
  ): Promise<ClientCreatedIssueDto>;
  updateIssueBody(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    body: string,
    trackerScope?: TrackerScopeVo,
  ): Promise<void>;
  closeIssue(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    trackerScope?: TrackerScopeVo,
  ): Promise<void>;
  addLabels(
    repository: RepositorySlug,
    issueNumber: IssueNumber,
    labels: readonly (LabelName | string)[],
    trackerScope?: TrackerScopeVo,
  ): Promise<void>;
  linkSubIssue(
    repository: RepositorySlug,
    input: {
      readonly parentIssueNumber: IssueNumber;
      readonly parentNodeId?: TextVo | string;
      readonly childIssueNumber: IssueNumber;
      readonly childNodeId?: TextVo | string;
      readonly childDatabaseId?: CountVo | number;
      readonly childRepository?: RepositorySlug;
    },
    trackerScope?: TrackerScopeVo,
  ): Promise<void>;
}
