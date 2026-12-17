import type {
  BranchPatternsDto,
  ClientIssueEventDto,
  ProjectChildTaskDto,
  ProjectIntegrationActionDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BranchName,
  BranchPatternVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RiskMatrixPlain,
} from "../../../core/entities/vo/index.ts";
export type RawChildTaskInputDto = {
  readonly title?: string | null;
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly ai_eligible?: boolean | null;
  readonly spec_markdown?: string | null;
  readonly depends_on?: readonly (number | string)[] | null;
};
/** 子タスク間の依存グラフ（いずれも 0 始まりのインデックス）。 */
export type ChildTaskDependencyGraphDto = {
  readonly dependencies: readonly (readonly number[])[];
  readonly criticalPath: readonly number[];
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
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): boolean;
  resolveTerminalStatus(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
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
  normalizeDecomposedChildTask(
    task: RawChildTaskInputDto,
    riskMatrix?: RiskMatrixDto | RiskMatrixPlain,
  ): ProjectChildTaskDto & { readonly initialStatus: KanbanStatus };
  resolveChildTaskDependencyGraph(
    tasks: readonly RawChildTaskInputDto[],
  ): ChildTaskDependencyGraphDto;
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
    readonly projectBranchExists?: boolean;
    readonly projectBranchPattern?: BranchPatternVo | string;
    readonly parentInDifferentRepository?: boolean;
  }): ImplementationBaseBranchDecisionDto;
  evaluateParentProjectCompletion(input: {
    readonly parentState: ItemStateVo | string;
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly subIssues: readonly SubIssueSummaryInputDto[];
  }): ParentProjectCompletionDecisionDto;
  evaluateProjectIntegrationAction(input: {
    readonly projectBranchExists: boolean;
    readonly existingIntegrationPrNumber?: PullRequestNumber | null;
    readonly completeWithoutIntegrationBranch?: boolean;
  }): ProjectIntegrationActionDto;
}
