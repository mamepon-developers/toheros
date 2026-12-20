import type {
  BodyVo,
  CountVo,
  FlagVo,
  IssueNumber,
  KanbanStatus,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
} from "../vo/index.ts";

/** Result of diff guardrail evaluation. */
export interface GuardrailEvaluationDto {
  readonly passed: FlagVo;
  readonly changedFilesCount: CountVo;
  readonly totalLinesChanged: CountVo;
  readonly changedFiles: readonly TextVo[];
  readonly violations: readonly TextVo[];
}

/** Specification drafted for an Issue by the spec writer. */
export interface SpecDraftDto {
  readonly issueNumber: IssueNumber;
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly needsHumanDecision: FlagVo;
  readonly decisionReason: TextVo;
  readonly specMarkdown: BodyVo;
}

/** Child task produced by Project decomposition. */
export interface ProjectChildTaskDto {
  readonly title: TitleVo;
  readonly aiEligible: FlagVo;
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly specMarkdown: BodyVo;
}

/** Result of decomposing a parent Project Issue. */
export interface ProjectDecompositionDto {
  readonly projectIssueNumber: IssueNumber;
  readonly needsHumanDecision: FlagVo;
  readonly decisionReason: TextVo;
  readonly summary: TextVo;
  readonly tasks: readonly ProjectChildTaskDto[];
}

/** Verdict of the AI review gate. */
export interface ReviewGateVerdictDto {
  readonly eligible: FlagVo;
  readonly nextStatus: KanbanStatus;
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly specAligned: FlagVo;
  readonly hardPassed: FlagVo;
  readonly verdictHeader: TextVo;
  readonly nextStepGuide: TextVo;
}

/** Decision whether to promote an Issue to Release. */
export interface ReleasePromotionDecisionDto {
  readonly issueNumber: IssueNumber;
  readonly shouldPromote: FlagVo;
  readonly escalateToWait: FlagVo;
  readonly reason: TextVo;
}

/** Aggregated parent Kanban status derived from child sub-issue statuses. */
export interface ParentStatusAggregationDto {
  readonly status: KanbanStatus | null;
  readonly currentStatus: KanbanStatus | null;
  readonly isGroupParent: FlagVo;
  readonly isTerminalParent: FlagVo;
  readonly integrationPrStatus: KanbanStatus | null;
  readonly reason: TextVo;
}
