import type {
  BodyVo,
  BranchName,
  CountVo,
  DisplayLocale,
  IssueNumber,
  Nullable,
  PullRequestNumber,
  RepositoryHierarchyRoleVo,
  TemplatePathVo,
  TextVo,
  TitleVo,
  TrackerScopeVo,
} from "../vo/index.ts";
import type {
  GuardrailEvaluationDto,
  ReviewGateVerdictDto,
} from "./WorkflowDecisionDto.ts";

/** Issue 本文中の未完了チェックリスト項目。 */
export interface ChecklistItemDto {
  readonly index: CountVo;
  readonly text: TextVo;
  readonly details: TextVo;
}

/** Review Gate（Gate 2）判定コメント描画入力。 */
export interface ReviewGateCommentInputDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly guardrail: GuardrailEvaluationDto;
  readonly verdict: ReviewGateVerdictDto;
  readonly aiReason: TextVo;
  readonly locale?: DisplayLocale;
}

/** PR タイトル／本文テンプレート上書き指定。 */
export interface PullRequestTemplateInputDto {
  readonly titleTemplate?: TitleVo;
  readonly bodyTemplatePath?: TemplatePathVo;
}

/** 統合 PR 本文に一覧出力する子 Issue 要約。 */
export interface ProjectSubIssueSummaryDto {
  readonly issueNumber: IssueNumber;
  readonly title?: Nullable<TextVo>;
  readonly body?: Nullable<BodyVo>;
}

/** 親 Project 統合 PR 描画入力。 */
export interface ProjectIntegrationPrRenderInputDto {
  readonly parentIssueNumber: IssueNumber;
  readonly parentTitle: TextVo;
  readonly parentBody?: Nullable<BodyVo>;
  readonly subIssues: readonly ProjectSubIssueSummaryDto[];
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly template?: PullRequestTemplateInputDto;
  readonly repoRoot?: TextVo;
  readonly locale?: DisplayLocale;
  readonly issueKeyPrefix?: TextVo;
  readonly repositoryRole?: RepositoryHierarchyRoleVo;
}

/** 通常 Issue / 子 Issue 用 PR 描画入力。 */
export interface IssuePrRenderInputDto {
  readonly issueNumber: IssueNumber;
  readonly issueTitle: TextVo;
  readonly headBranch: BranchName;
  readonly baseBranch: BranchName;
  readonly parentProjectIssueNumber?: Nullable<IssueNumber>;
  readonly template?: PullRequestTemplateInputDto;
  readonly repoRoot?: TextVo;
  readonly locale?: DisplayLocale;
  readonly issueKeyPrefix?: TextVo;
  readonly repositoryRole?: RepositoryHierarchyRoleVo;
}

/** 描画済み Pull Request タイトル・本文。 */
export interface RenderedPullRequestDto {
  readonly title: TitleVo;
  readonly body: BodyVo;
}

/** チケット・ボード・チケットラベル操作先（コードリポジトリ・PR 操作先とは別）。未指定時は `repository` から導出する。 */
export interface PresenterTrackerTargetDto {
  readonly trackerScope?: TrackerScopeVo;
}
