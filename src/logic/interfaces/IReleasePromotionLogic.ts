import type {
  ClientPullRequestFileDto,
  ClientPullRequestReviewDto,
  Gate3AutoMergeDecisionDto,
  MergeConflictActionDto,
  ReleasePromotionDecisionDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BranchName,
  BranchPatternVo,
  CommitSha,
  FlagVo,
  HeadCiStateVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  PositiveIntVo,
  TagBranchPatternVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { RiskFloorInput } from "./IRiskLogic.ts";

export type LoopMergeTriggerKind =
  | "child_to_project_base"
  | "single_to_tag"
  | "project_to_tag";

export type Gate3AutoMergeInputDto = {
  readonly gate3: {
    readonly enabled?: FlagVo;
    readonly riskMatrix?: RiskMatrixDto;
    /** null は無制限 */
    readonly maxChangedFiles?: PositiveIntVo | null;
    /** null は無制限 */
    readonly maxChangedLines?: PositiveIntVo | null;
    /** true の場合、base が親 Project 統合ブランチの PR（子 PR）を除外する（既定 false）。 */
    readonly excludeProjectChildPr?: FlagVo;
  };
  readonly prLabels: readonly LabelName[];
  /** リンク先 Issue のラベル（Impact / Severity の判定元。未指定は空配列扱い） */
  readonly linkedIssueLabels?: readonly LabelName[];
  readonly changedFiles: number;
  readonly changedLines: number;
  /** 指定時は `testDirs` 配下を除外して変更ファイル数・行数を算出する。 */
  readonly changedFileStats?: readonly ClientPullRequestFileDto[];
  readonly testDirs?: readonly TextVo[];
  /** パス下限。1 件以上ある場合、変更パスとの一致でラベル由来の Impact / Severity を引き上げる（`changedFileStats` 未指定は拒否）。 */
  readonly riskFloors?: readonly RiskFloorInput[];
  readonly protectedPathChanged: boolean;
  readonly mergeable: boolean | null;
  readonly mergeableState?: string | null;
  readonly ciSucceeded: boolean;
  readonly unresolvedReviewComments: number;
  readonly isParentProjectPr: boolean;
  /** base が親 Project 統合ブランチ（Project 子 PR）か。未指定は false 扱い。 */
  readonly isProjectChildPr?: boolean;
  readonly aiLabel?: LabelName;
  readonly isDraft?: FlagVo;
  /** リリース候補 PR 判定用（head が feature/tag-<x.y.z> パターンなら拒否）。 */
  readonly headBranch?: BranchName | null;
  readonly tagPattern?: TagBranchPatternVo | null;
};

export interface IReleasePromotionLogic {
  /** 最新の有効な APPROVED の commitId。後続の CHANGES_REQUESTED / DISMISSED で null に失効する。 */
  resolveLatestApprovedCommitId(
    reviews: readonly ClientPullRequestReviewDto[],
  ): CommitSha | null;
  extractLinkedIssueNumber(
    text?: string | null,
    issueKeyPrefix?: string,
  ): IssueNumber | null;
  evaluateGate3AutoMerge(
    input: Gate3AutoMergeInputDto,
  ): Gate3AutoMergeDecisionDto;
  evaluateReleasePromotion(input: {
    readonly issueNumber: IssueNumber;
    readonly prState: ItemStateVo;
    readonly prLabels: readonly LabelName[];
    readonly linkedIssueLabels?: readonly LabelName[];
    readonly aiLabel?: LabelName;
    /** 信頼済み APPROVED トリガー時に検証した PR head の純粋 CI 状態（Toheros 自前 WF 除外済み）。 */
    readonly headCiState?: HeadCiStateVo | null;
    /** PR の head ブランチ（リリース候補 PR `feature/tag-*` の自動マージ拒否に使用）。 */
    readonly headBranch?: BranchName | null;
    /** リリース候補ブランチパターン（既定 `feature/tag-{{VERSION}}`）。 */
    readonly tagPattern?: TagBranchPatternVo | null;
    /** 親 TaskGroup / ProjectGroup 統合 PR（`branches.projectBase`）か。 */
    readonly isProjectIntegrationPr?: FlagVo;
    readonly isDraft?: FlagVo;
    readonly locale?: SupportedLocale;
  }): ReleasePromotionDecisionDto;
  evaluateMergeConflictAction(
    input: {
      readonly mergeable?: boolean | null;
      readonly mergeableState?: string | null;
      readonly autoRebaseOnConflict?: FlagVo;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): MergeConflictActionDto;
  canAttemptAiConflictResolution(
    input: {
      readonly conflictedFiles: readonly string[];
      readonly protectedGlobs?: readonly TextVo[];
      readonly hasAnthropicAuth: boolean;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): { readonly allowed: boolean; readonly reason: string };
  hasUnresolvedConflictMarkers(content: string): boolean;
  shouldExplicitlyCloseLinkedIssueAfterMerge(input: {
    readonly baseBranch: BranchName;
    readonly defaultBranch: BranchName;
    readonly tagPattern?: TagBranchPatternVo | null;
  }): boolean;
  /**
   * マージされた PR が `deploy-and-loop` 起票トリガー 3 種（①統合ブランチへの子 PR、②tag ブランチへの単体 PR、③tag ブランチへの統合 PR）のいずれかに該当するか分類する。
   */
  classifyLoopMergeTrigger(input: {
    readonly headBranch?: BranchName | null;
    readonly baseBranch?: BranchName | null;
    readonly defaultBranch?: BranchName | null;
    readonly projectBasePattern?: BranchPatternVo | TextVo | null;
    readonly tagPattern?: TagBranchPatternVo | null;
  }): LoopMergeTriggerKind | null;
}
