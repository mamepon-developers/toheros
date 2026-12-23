import type {
  BranchPatternsDto,
  ClientIssueEventDto,
  IssueContextDto,
  ParentSplitPlanDto,
  ParentSplitRecordDto,
  ParentSplitUnitDto,
  ParentStatusAggregationDto,
  ProjectChildTaskDto,
  ProjectIntegrationActionDto,
  RiskMatrixDto,
  SyncParentAssessmentDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BodyVo,
  BranchName,
  BranchPatternVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskMatrixPlain,
  RiskSeverity,
  TextVo,
  TitleVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
export type DecompositionMode = "group" | "sync";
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
export type RawChildTaskInputDto = {
  readonly title?: string | null;
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly ai_eligible?: boolean | null;
  readonly spec_markdown?: string | null;
  readonly depends_on?: readonly (number | string)[] | null;
  readonly target_repository?: string | null;
};
/** 子タスク間の依存グラフ（いずれも 0 始まりのインデックス）。 */
/** 親 Issue のクリティカルパス表示専用。子 Issue の着手順・ステータス遷移は強制しない。 */
export type ChildTaskDependencyGraphDto = {
  readonly dependencies: readonly (readonly number[])[];
  readonly criticalPath: readonly number[];
};
/** 対象リポジトリ検証の結果。未登録 slug は親へフォールバックし unregistered=true を返す。 */
export type ResolvedTargetRepositoryDto = {
  /** 解決後の slug（小文字正規化済み `owner/repo`） */
  readonly repository: string;
  /** 指定が許可リスト外だったためフォールバックした場合 true */
  readonly unregistered: boolean;
  /** フォールバック前に指定されていた slug（正規化済み。未指定・許可時は null） */
  readonly requested: string | null;
};
export type ProjectDecompositionEligibilityDto = {
  readonly eligible: boolean;
  readonly skipWithoutEscalation: boolean;
  readonly reason: string;
};
export type ImplementationBaseBranchDecisionDto = {
  readonly baseBranch: BranchName;
  readonly isProjectBranch: boolean;
  readonly reason: string;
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
export interface IProjectLogic {
  isProjectIssue(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly issueBody?: BodyVo | string | null;
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): boolean;
  resolveTerminalStatus(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly issueBody?: BodyVo | string | null;
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): KanbanStatus;
  evaluateDecompositionEligibility(input: {
    readonly issueState: ItemStateVo | string;
    readonly issueBody?: string | null;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly triggerLabel?: LabelName | string;
    readonly aiLabel?: LabelName | string;
    readonly hasParent?: boolean;
    readonly existingSubIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): ProjectDecompositionEligibilityDto;
  resolveDecompositionMode(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly triggerLabel?: LabelName | string;
  }): DecompositionMode | null;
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
  normalizeDecomposedChildTask(
    task: RawChildTaskInputDto,
    riskMatrix?: RiskMatrixDto | RiskMatrixPlain,
  ): ProjectChildTaskDto & { readonly initialStatus: KanbanStatus };
  /** `depends_on` から表示専用の依存グラフとクリティカルパスを算出する（遷移・着手順は強制しない）。 */
  resolveChildTaskDependencyGraph(
    tasks: readonly RawChildTaskInputDto[],
  ): ChildTaskDependencyGraphDto;
  resolveTargetRepository(
    targetRepository: string | null | undefined,
    parentRepository: string,
    children: readonly string[],
  ): ResolvedTargetRepositoryDto;
  /**
   * `status:projectgroup` / `status:taskgroup` 共通の分解先リポジトリ解決。
   * いずれのラベルでも常に同一リポジトリ（`parentRepository`）内の Task サブ Issue へ分解し、
   * `repositories.children`（`configuredChildren`）への他リポジトリ分解は行わない。
   */
  resolveGroupDecompositionTargets(input: {
    readonly tasks: readonly Pick<RawChildTaskInputDto, "target_repository">[];
    readonly parentRepository: string;
    readonly configuredChildren?: readonly string[];
  }): readonly ResolvedTargetRepositoryDto[];
  formatIssueReference(
    issueNumber: IssueNumber | number,
    repository: string,
    parentRepository: string,
  ): string;
  buildProjectBaseBranch(
    parentIssueNumber: IssueNumber,
    pattern?: BranchPatternVo | string,
  ): BranchName;
  buildIssueWorkingBranch(input: {
    readonly issueNumber: IssueNumber;
    readonly hasParentProject: boolean;
    readonly branches?:
      | Partial<BranchPatternsDto>
      | Partial<
          Record<
            "projectBase" | "issue" | "childIssue",
            BranchPatternVo | string
          >
        >;
  }): BranchName;
  resolveImplementationBaseBranch(input: {
    readonly defaultBranch: BranchName;
    readonly parentIssueNumber?: IssueNumber | null;
    readonly parentLabels?: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
    readonly projectBranchExists?: boolean;
    readonly projectBranchPattern?: BranchPatternVo | string;
    readonly parentInDifferentRepository?: boolean;
  }): ImplementationBaseBranchDecisionDto;
  aggregateParentStatus(input: {
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
    readonly subIssues: readonly SubIssueSummaryInputDto[];
  }): ParentStatusAggregationDto;
  evaluateParentProjectCompletion(input: {
    readonly parentState: ItemStateVo | string;
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
    readonly subIssues: readonly SubIssueSummaryInputDto[];
  }): ParentProjectCompletionDecisionDto;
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
  evaluateProjectIntegrationAction(input: {
    readonly projectBranchExists: boolean;
    readonly existingIntegrationPrNumber?: PullRequestNumber | null;
    readonly completeWithoutIntegrationBranch?: boolean;
  }): ProjectIntegrationActionDto;
  parseParentSplitUnits(
    body: BodyVo | string | null | undefined,
  ): readonly ParentSplitUnitDto[];
  /** 親分割の実行可否。既存の Sub-issue の有無は判定に使わない。 */
  evaluateParentSplitEligibility(input: {
    readonly issueState: ItemStateVo | string;
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly triggerLabel?: LabelName | string;
    readonly aiLabel?: LabelName | string;
    readonly hasParent?: boolean;
    readonly parentInDifferentRepository?: boolean;
  }): ProjectDecompositionEligibilityDto;
  /** 分割単位を「作成する」「リンクだけ行う」「スキップする」に振り分ける。 */
  planParentSplit(input: {
    readonly units: readonly ParentSplitUnitDto[];
    readonly parentRepository: RepositorySlug;
    readonly parentBody?: BodyVo | string | null;
    readonly existingSubIssues?: readonly Pick<
      IssueContextDto,
      "repository" | "issueNumber" | "title"
    >[];
  }): ParentSplitPlanDto;
  readParentSplitRecords(
    body: BodyVo | string | null | undefined,
  ): readonly ParentSplitRecordDto[];
  /** 既存の記録とマージして管理ブロックを書き込む（ブロック外の本文は変えない）。 */
  writeParentSplitRecords(
    body: BodyVo | string | null | undefined,
    records: readonly ParentSplitRecordDto[],
  ): BodyVo;
  /** 親本文の評価表を優先し、なければラベルから解決する。未設定の項目は null。 */
  resolveSyncParentAssessment(input: {
    readonly parentBody?: BodyVo | string | null;
    readonly parentLabels?: readonly (LabelName | string)[];
  }): SyncParentAssessmentDto;
}
