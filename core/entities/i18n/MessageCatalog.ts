import type { WaitReasonCategory } from "../constants/WaitReasonConst.ts";

type NumStr = number | string;

export interface MetaPathMessageCatalog {
  readonly metaPathNoticeHeading: string;
  readonly metaPathNoticeBody: (
    ruleLabel: string,
    discussionLabel: string,
    aiLabel: string,
  ) => string;
  readonly metaPathNoticePathsHeading: string;
  readonly metaPathDraftWaitIntro: (
    ruleLabel: string,
    pullRequestNumber: NumStr,
    discussionLabel: string,
  ) => string;
  readonly metaPathMatchedPathsHeading: string;
  readonly metaPathBlockedExecutionPathsReason: string;
  readonly metaPathSecretDetectedReason: string;
  readonly metaPathPushFailedReason: string;
  readonly metaPathEmptyThinkDiffReason: string;
  readonly metaPathDecideStoppedHeader: string;
  readonly agentConfigDiffToolBlockedReason: string;
  readonly agentConfigInspectionFailedReason: string;
}

export interface MessageCatalog extends MetaPathMessageCatalog {
  readonly none: string;
  readonly noBody: string;
  readonly unlimited: string;
  readonly noInvestigation: string;
  readonly runLogSuffix: (url?: string | null) => string;
  readonly detectedHardViolationsHeader: string;
  readonly projectIntegrationPrCreatedLine: (
    prRef: string,
    marker: string,
  ) => string;
  readonly projectIntegrationPrPendingLine: (marker: string) => string;
  readonly waitReasonLabels: Readonly<Record<WaitReasonCategory, string>>;
  readonly waitEscalationComment: (reason: string) => string;
  readonly noOverview: string;
  readonly noSubIssues: string;
  readonly parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ) => string;
  readonly allowedRiskCellSeparator: string;
  readonly noAllowedRiskCells: string;
  readonly gate1HumanDecisionLabelReason: (label: string) => string;
  readonly gate1RiskOutsideAllowedMatrixReason: (
    allowedCells: string,
  ) => string;
  readonly gate2VerdictEligibleHeader: (
    impact: string,
    severity: string,
  ) => string;
  readonly gate2VerdictWaitHeader: (impact: string, severity: string) => string;
  readonly gate2NextStepEligible: string;
  readonly gate2NextStepWait: string;
  readonly humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ) => string;
  readonly commentTruncatedSuffix: string;
  readonly noSupplementalComments: string;
  readonly omittedOlderCommentsNotice: (count: number | string) => string;
  readonly revisionReviewWord: string;
  readonly revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ) => string;
  readonly revisionResumedFromWaitNote: string;
  readonly revisionCommitLabel: (commitSha: string) => string;
  readonly revisionSummaryHeading: string;
  readonly revisionSummaryFailed: string;
  readonly revisionChangedFilesHeading: string;
  readonly revisionSummaryTruncatedNotice: string;
  readonly reviewOverallCommentHeading: (author: string) => string;
  readonly reviewInlineCommentsHeading: string;
  readonly reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ) => string;
  readonly revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ) => string;
  readonly revisionNoActionableFeedbackReason: string;
  readonly autoRebaseDisabledWaitReason: string;
  readonly protectedPathConflictReason: (filePath: string) => string;
  readonly anthropicAuthMissingReason: string;
  readonly specBlankDecisionDefaultReason: string;
  readonly specBlankIssueDecisionComment: (
    h: string,
    r: string,
    imp: string,
    sev: string,
  ) => string;
  readonly specBannerDefaultReason: string;
  readonly specHumanDecisionBanner: (h: string, r: string) => string;
  readonly specAuthorNotesBlock: (notes: string) => string;
  readonly defaultAcceptanceCriteriaLine: (tc: string, t: string) => string;
  readonly defaultTestPlanLine: (testCmd: string) => string;
  readonly specInvestigationErrorComment: (humanLabel: string) => string;
  readonly decomposeNeedsDecisionDefault: string;
  readonly decomposeNeedsDecisionReason: (r: string, ai: string) => string;
  readonly projectIntegrationBranchNote: (proj: string, def: string) => string;
  readonly decomposeHumanTaskBanner: (aiLabel: string) => string;
  readonly decomposeParentProjectNote: (
    p: number | string,
    s: number | string,
    tot: number | string,
  ) => string;
  readonly humanHandledBadge: string;
  readonly decomposedSubIssuesHeading: string;
  readonly decomposeCriticalPathHeading: string;
  /** クリティカルパスが参考表示（非強制）である旨の注記。 */
  readonly decomposeCriticalPathAdvisoryNote: string;
  readonly decomposeCriticalPathLine: (
    path: string,
    steps: number | string,
  ) => string;
  readonly decomposeDependsOnNote: (refs: string) => string;
  readonly decomposedCompleteComment: (
    cnt: number | string,
    note: string,
    sum: string,
    list: string,
  ) => string;
  readonly decomposeUnregisteredRepoFallbackWarning: (
    step: number | string,
    repo: string,
  ) => string;
  readonly decomposeChildRepositoryRequirementBody: (
    parentRef: string,
    overview: string,
    acceptanceCriteria: string,
  ) => string;
  readonly decomposePartialChildrenNote: (childRefs: string) => string;
  readonly decomposeErrorWaitReason: (log: string, partial: string) => string;
  readonly releaseDeploySuccessComment: string;
  readonly releaseDeployErrorWaitReason: (logSuffix: string) => string;
  readonly discoveryDefaultFocusAreas: string;
  readonly discoveryParentAccessDenied: (
    parent: string,
    child: string,
    errorCode: string,
  ) => string;
  readonly discoveryParentChildUnregistered: (
    parent: string,
    child: string,
  ) => string;
  readonly discoveryParentConfigUnreadable: (
    parent: string,
    child: string,
  ) => string;
  readonly discoveryParentQuotaLimitItem: (
    name: string,
    limit: NumStr,
    currentCount: NumStr,
  ) => string;
  readonly discoveryParentQuotaReached: (
    parent: string,
    child: string,
    reachedLimitsSummary: string,
  ) => string;
  readonly noFeedbackBody: string;
  readonly noDiff: string;
  readonly noLinkedIssue: string;
  readonly noLinkedIssueBody: string;
  readonly allQualityGatesPassed: string;
  readonly implementResumeReviewSection: (
    p: NumStr,
    f: string,
    d: string,
  ) => string;
  readonly implementErrorWaitReason: (log: string) => string;
  readonly qualityGateFailureDetail: (
    block: string,
    truncated: boolean,
  ) => string;
  readonly gate2CiFailedWaitComment: (p: NumStr, detail?: string) => string;
  readonly gate2DisabledEligibleComment: (p: NumStr) => string;
  readonly gate2SkipAiHardViolationReason: string;
  readonly gate2SkipAiChecksDisabledReason: string;
  readonly gate2RiskMatrixDisallowedReason: (
    impact: string,
    severity: string,
    allowedCells: string,
  ) => string;
  readonly gate2SpecAlignmentDisallowedReason: string;
  readonly gate3ReasonOk: string;
  readonly gate3ReasonDisabled: string;
  readonly gate3ReasonMissingAiLabel: string;
  readonly gate3ReasonMissingEligibleLabel: string;
  readonly gate3ReasonBlockedLabel: string;
  readonly gate3ReasonWaitLabel: string;
  readonly gate3ReasonMissingRiskLabels: string;
  readonly gate3ReasonRiskNotAllowed: string;
  readonly gate3ReasonTooManyFiles: string;
  readonly gate3ReasonTooManyLines: string;
  readonly gate3ReasonProtectedPathChanged: string;
  readonly gate3ReasonCiNotSuccess: string;
  readonly gate3ReasonNotMergeable: string;
  readonly gate3ReasonDirty: string;
  readonly gate3ReasonUnresolvedReviewComments: string;
  readonly gate3ReasonReleaseCandidatePr: string;
  readonly gate3ReasonParentProjectPr: string;
  readonly gate3ReasonProjectChildPr: string;
  readonly gate3MergedComment: (p: NumStr) => string;
  readonly gate3NotAllowedComment: (p: NumStr, reason: string) => string;
  readonly reviseHoldWaitReason: (p: NumStr, r: string) => string;
  readonly revisePushedComment: (p: NumStr, i: NumStr, m: NumStr) => string;
  readonly reviseErrorWaitReason: (p: NumStr, l: string) => string;
  readonly promoteHoldWaitReason: (p: NumStr, r: string, l: string) => string;
  readonly promoteDirectMergeFailedNoRebaseReason: string;
  readonly promoteApprovedShaStaleComment: (p: NumStr, sha: string) => string;
  readonly promoteAutoRebaseMergedComment: (p: NumStr, b: string) => string;
  readonly advanceIntegrationPrOpenedComment: (
    r: string,
    h: string,
    b: string,
  ) => string;
  readonly decisionRiskElevatedComment: (
    changes: string,
    detail: string,
  ) => string;
}
