import type {
  ClientIssueEventDto,
  SyncParentAssessmentDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BodyVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type { ProjectDecompositionEligibilityDto } from "./IDecompositionLogic.ts";

export type { ProjectDecompositionEligibilityDto };

export type RawSyncTargetInput = {
  readonly target_repository?: string | null;
  readonly title?: string | null;
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly version_bump?: string | null;
  readonly overview?: string | null;
  readonly acceptance_criteria?: string | null;
};

export type ExistingSyncedIssue = {
  readonly repository: string;
  readonly issueNumber: number;
  readonly title: string;
};

export type PlannedSyncTarget = {
  readonly targetRepository: RepositorySlug;
  readonly title: TitleVo;
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly versionBump: VersionBumpVo;
  readonly overview: string;
  readonly acceptanceCriteria: string;
};

export type SyncTargetPlan = {
  readonly toCreate: readonly PlannedSyncTarget[];
  readonly skippedExistingRepositories: readonly string[];
  readonly ignoredUnregisteredRepositories: readonly string[];
};

export type SubIssueSummaryInputDto = {
  readonly issueNumber: IssueNumber;
  readonly labels: readonly (LabelName | string)[];
  /** 子 Issue の open / closed 状態（`status:sync` 親のクローズ連動判定に使用）。 */
  readonly state?: ItemStateVo | string;
  /** `owner/repo` 形式（別リポジトリの子を識別する場合のみ）。 */
  readonly repository?: string;
};

export type ParentProjectCompletionDecisionDto = {
  readonly shouldComplete: boolean;
  readonly reason: string;
};

export interface ISyncLogic {
  evaluateSyncEligibility(input: {
    readonly issueState: ItemStateVo | string;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly triggerLabel?: LabelName | string;
    readonly hasParent?: boolean;
    readonly parentInDifferentRepository?: boolean;
  }): ProjectDecompositionEligibilityDto;
  normalizeSyncChildRepositories(
    parentRepository: string,
    children?: readonly string[],
  ): readonly string[];
  extractExistingSyncedIssues(input: {
    readonly parentRepository: string;
    readonly parentBody?: string | null;
    readonly existingSubIssues?: readonly {
      readonly repository?: RepositorySlug | string | null;
      readonly issueNumber: IssueNumber | number;
      readonly title?: TextVo | string | null;
    }[];
    readonly configuredChildren: readonly string[];
  }): readonly ExistingSyncedIssue[];
  planSyncTargetIssues(input: {
    readonly rawTargets: readonly RawSyncTargetInput[];
    readonly parentRepository: string;
    readonly configuredChildren: readonly string[];
    readonly alreadySyncedRepositories?:
      | ReadonlySet<string>
      | readonly string[];
  }): SyncTargetPlan;
  isSyncParentIssue(input: {
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
  }): boolean;
  evaluateSyncParentCompletion(input: {
    readonly parentRepository?: RepositorySlug | string;
    readonly parentState: ItemStateVo | string;
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
    readonly subIssues: readonly SubIssueSummaryInputDto[];
  }): ParentProjectCompletionDecisionDto;
  /** 親本文の評価表を優先し、なければラベルから解決する。未設定の項目は null。 */
  resolveSyncParentAssessment(input: {
    readonly parentBody?: BodyVo | string | null;
    readonly parentLabels?: readonly (LabelName | string)[];
  }): SyncParentAssessmentDto;
}
