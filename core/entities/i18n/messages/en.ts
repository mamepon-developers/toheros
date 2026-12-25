import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const enMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading:
    "### ⚠️ Meta Path Changes Detected (Awaiting Human Review)",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `Changes matching ${ruleLabel} were detected. This Pull Request has been kept as **Draft** with the \`${discussionLabel}\` label attached and the \`${aiLabel}\` label removed. Automated merge and processing remain paused until human review and approval.`,
  metaPathNoticePathsHeading: "**Matched Paths & Violation Details**:",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `Detected meta path (${ruleLabel}) changes in Gate 2; opened/converted Draft PR #${pullRequestNumber}, attached \`${discussionLabel}\`, and moved to \`Wait\`.`,
  metaPathMatchedPathsHeading: "**Matched paths**:",
  metaPathBlockedExecutionPathsReason:
    "Skipped branch push and Pull Request creation because changes include CI/build execution definition files; moved to `Wait`.",
  metaPathSecretDetectedReason:
    "Skipped branch push and Pull Request creation because potential secret material (private key header or token pattern) was detected in added lines (values omitted).",
  metaPathPushFailedReason:
    "Failed to push branch containing meta path changes (insufficient token permissions or branch protection); skipped Pull Request creation and moved to `Wait`.",
  metaPathEmptyThinkDiffReason:
    "Reached the Think stage, but no code changes (empty diff) were produced; skipped Pull Request creation and moved to `Wait`.",
  metaPathDecideStoppedHeader:
    "**Stopped at the Decide stage** (subsequent implementation and Pull Request creation were skipped).",
  agentConfigDiffToolBlockedReason:
    "Detected differences in Claude Code configuration or instruction files (`.claude/**`, `CLAUDE.md`, `.mcp.json`) against the base branch or in the working tree; skipped tool-enabled AI execution to prevent hook execution or prompt injection and moved to `Wait`.",
  agentConfigInspectionFailedReason:
    "Could not verify differences in Claude Code configuration or instruction files (`.claude/**`, `CLAUDE.md`, `.mcp.json`) against the base branch; skipped tool-enabled AI execution (fail-closed) and moved to `Wait`.",
};

export const enMessages: MessageCatalog = {
  ...enMetaPathMessages,
  none: "(none)",
  noBody: "(no body)",
  unlimited: "unlimited",
  noInvestigation: "(no investigation notes)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (run log: ${trimmed})` : "";
  },
  detectedHardViolationsHeader: "**Detected Hard Guardrail Violations**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- Pending (automatically created once all sub-issues reach \`Release\`)`,
  waitReasonLabels: {
    human_decision_required: "Human decision required",
    gate_rejected: "Rejected by gate",
    review_limit_exceeded: "Review iteration limit exceeded",
    execution_error: "Execution error",
    release_hold: "Release on hold",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **Moved to \`Wait\` because a human decision is required**\n\n${reason}`,
  noOverview: "(no overview)",
  noSubIssues: "(no sub-issues)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 This PR targets the integration branch of parent TaskGroup #${parentIssueNumber} (base: \`${baseBranch}\`).`,
  allowedRiskCellSeparator: ", ",
  noAllowedRiskCells: "none (all require human decision)",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `Human action is required because the \`${label}\` label is attached.`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `Risk level (Impact × Severity) is outside the allowed matrix for autonomous AI implementation; human action is required (allowed: ${allowedCells}).`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI Review Gate: Auto-Release Eligible (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI Review Gate: Escalated to Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "Once a human reviewer **Approves** this PR, it will automatically move to the `Release` lane for merge and release verification.",
  gate2NextStepWait:
    "Moved Kanban status to **`Wait`** because risk thresholds were exceeded or specification alignment requires review.",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### Comment ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(truncated due to length)",
  noSupplementalComments: "(no supplemental comments)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(${count} older comment(s) omitted due to character limit)*`,
  revisionReviewWord: "review",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}Addressed feedback from ${reviewRef} (Round ${iteration}/${maxIterations}).`,
  revisionResumedFromWaitNote:
    "⏯️ Addressed after resuming from `Wait` via human instruction (`status:ready`).",
  revisionCommitLabel: (commitSha: string): string =>
    `**Commit**: ${commitSha}`,
  revisionSummaryHeading: "### Revision Summary",
  revisionSummaryFailed: "(failed to generate summary)",
  revisionChangedFilesHeading: "### Changed Files",
  revisionSummaryTruncatedNotice: "\n\n…(truncated due to character limit)",
  reviewOverallCommentHeading: (author: string): string =>
    `### Overall Review Comment (@${author})`,
  reviewInlineCommentsHeading: "### File & Line Inline Comments",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### Comment ${index}: \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `Automatic revision limit (${maxIterations}) exceeded (attempt ${iteration}).`,
  revisionNoActionableFeedbackReason:
    "The change request contains no actionable feedback.",
  autoRebaseDisabledWaitReason:
    "Escalating to Wait because automatic rebase is disabled.",
  protectedPathConflictReason: (filePath: string): string =>
    `Conflict in protected path (\`${filePath}\`).`,
  anthropicAuthMissingReason: "Anthropic authentication is not configured.",
  specBlankDecisionDefaultReason:
    "Design decisions or requirement clarifications are needed to finalize the specification.",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **Human decision required (Status: \`Backlog\`)**: Kept the title-only Issue body unchanged, left Status as **\`Backlog\`**, and attached the \`${h}\` label.\n\n**Questions**: ${r}\n\n- Initial Impact: **${imp}** / Initial Severity: **${sev}**`,
  specBannerDefaultReason:
    "Design decisions are needed to finalize the specification.",
  specHumanDecisionBanner: (_h, r): string =>
    `> ⚠️ **Human review recommended**: ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **Author Notes**: ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` and \`${t}\` pass without errors.`,
  defaultTestPlanLine: (t): string =>
    `- Run \`${t}\` and confirm all tests pass.`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **An error occurred during pre-investigation**: Left Status as **\`Backlog\`** and attached the \`${h}\` label.`,
  decomposeNeedsDecisionDefault:
    "The TaskGroup requirements involve design decisions that prevented uniquely determining a safe sub-issue breakdown.",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\nPlease add details to the Issue body or comments and re-apply the \`status:taskgroup\` (and \`${ai}\`) label.`,
  projectIntegrationBranchNote: (proj, def): string =>
    `Integration branch: \`${proj}\` (base: \`${def}\`) — Sub-issue PRs will target this branch.`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **Human-handled task (Status: \`Backlog\`)**: The \`${ai}\` label was omitted because this task touches protected paths or exceeds risk thresholds.\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **Parent TaskGroup**: #${p} (Recommended order: Step ${s}/${tot})\n\n`,
  humanHandledBadge: "👤 Human",
  decomposedSubIssuesHeading: "## Decomposed Sub-issues",
  decomposeCriticalPathHeading: "### Critical Path",
  decomposeCriticalPathAdvisoryNote:
    "_Note: Reference display only. The start order and status transitions of child issues are not enforced._",
  decomposeCriticalPathLine: (path, steps): string =>
    `${path} (${steps} step(s))`,
  decomposeDependsOnNote: (refs): string => ` / Depends on: ${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **TaskGroup Task Decomposition Complete (created ${cnt} sub-issue(s))**:\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ Task ${step}: Target repository \`${repo}\` is not registered; fell back to creating the sub-issue in this repository.`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## Overview\n\n${overview}\n\n## Parent Issue\n\n${parentRef} (Refer to the integration document. Detailed specifications will be authored by \`write-spec\` in this repository.)\n\n## Acceptance Criteria Notes\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ Already created sub-issues: ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `An error occurred during TaskGroup task decomposition${log}.${partial}`,
  releaseDeploySuccessComment:
    "🚀 **Release deployment & smoke health check succeeded**: Reached **`Release`** and closed this Issue as completed.",
  releaseDeployErrorWaitReason: (log): string =>
    `An issue occurred during Release deployment or smoke verification${log}.`,
  discoveryDefaultFocusAreas: "Entire repository (excluding protected paths)",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `Skipped filing an improvement issue from ${child} because Issues in the parent repository ${parent} could not be accessed (${code}). Check that the GitHub App is installed on the parent repository with the \`Issues: Read and write\` permission.`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `Skipped filing an improvement issue from ${child} because ${child} is not registered in \`repositories.children\` of the parent repository ${parent}.`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `Skipped filing an improvement issue from ${child} because the configuration of the parent repository ${parent} could not be read.`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: limit ${limit} / current ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `Skipped filing an improvement issue from ${child} because the discovery issue limit for the parent repository ${parent} has been reached (${reachedLimitsSummary}).`,
  noFeedbackBody: "(no feedback body)",
  noDiff: "(no diff)",
  noLinkedIssue: "(no linked Issue)",
  noLinkedIssueBody: "(no linked Issue body)",
  allQualityGatesPassed: "All quality gates passed",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## Review Feedback on Existing PR #${pr} (Resumed from Wait)\nContinuing from the existing PR branch. Address all review feedback below.\n\n${fb}\n\n### Current PR Diff\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `An issue occurred during autonomous implementation or quality gates${log}.`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **A quality gate failed**. Failure details (tail excerpt):${truncated ? "\n(Output was long; only the tail is shown.)" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **Gate 2 (PR #${pr} CI quality check) failed — moved to \`Wait\`**: Human review and decision are required.${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **AI Review Gate: Auto-Release Eligible (Gate 2 diff & risk audit skipped by config)**\n\nPassed CI quality checks and added \`auto-release:eligible\` to PR #${pr}.`,
  gate2SkipAiHardViolationReason:
    "Skipped AI judgment due to deterministic verdict (hard guardrail violation confirmed `Wait`).",
  gate2SkipAiChecksDisabledReason:
    "Skipped AI judgment due to deterministic verdict (both `gate2.checkRiskMatrix` and `gate2.checkSpecAlignment` are disabled).",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `\`${impact} × ${severity}\` is not allowed by gate2.riskMatrix (allowed: ${allowedCells}).`,
  gate2SpecAlignmentDisallowedReason:
    "Marked as not aligned with specification (`spec_aligned: false`) by gate2.checkSpecAlignment.",
  gate3ReasonOk: "All Gate 3 conditions are satisfied.",
  gate3ReasonDisabled: "Gate 3 auto-merge is disabled.",
  gate3ReasonMissingAiLabel: "The `AI` label is missing.",
  gate3ReasonMissingEligibleLabel:
    "The `auto-release:eligible` label is missing.",
  gate3ReasonBlockedLabel: "A blocking label is attached.",
  gate3ReasonWaitLabel: "The `Wait` label is attached.",
  gate3ReasonMissingRiskLabels: "Risk labels (Impact / Severity) are missing.",
  gate3ReasonRiskNotAllowed: "The risk is not allowed by the risk matrix.",
  gate3ReasonTooManyFiles: "The number of changed files exceeds the limit.",
  gate3ReasonTooManyLines: "The number of changed lines exceeds the limit.",
  gate3ReasonProtectedPathChanged: "A protected path was changed.",
  gate3ReasonCiNotSuccess: "CI has not succeeded.",
  gate3ReasonNotMergeable: "The PR is not mergeable.",
  gate3ReasonDirty: "The PR has conflicts with the base branch.",
  gate3ReasonUnresolvedReviewComments: "Unresolved review comments remain.",
  gate3ReasonReleaseCandidatePr:
    "Release candidate PRs (feature/tag-* to the default branch) are never auto-merged; a human must decide.",
  gate3ReasonParentProjectPr: "This is a parent TaskGroup integration PR.",
  gate3ReasonProjectChildPr:
    "TaskGroup child PRs (targeting the integration branch) are excluded from auto-merge.",
  gate3MergedComment: (pr): string =>
    `✅ **Gate 3: PR #${pr} was auto-merged.**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3: PR #${pr} was not auto-merged** (${reason})\n\nWaiting for a human Approve and merge.`,
  reviseHoldWaitReason: (pr, r): string =>
    `Held automatic revision for PR #${pr}: ${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **PR #${pr} pushed with review fixes (Round ${it}/${mx})**: Returned status to \`InReview\` for re-audit.`,
  reviseErrorWaitReason: (pr, log): string =>
    `An issue occurred while revising PR #${pr}${log}.`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `Held auto-merge for PR #${pr}: ${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "Direct merge failed and automatic rebase is disabled.",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **PR #${pr} was automatically rebased onto the latest \`${base}\`, passed quality gates & guardrail re-verification, and was auto-merged**.`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **Integration PR Created**: Because all sub-issues reached \`Release\`, integration PR ${prRef} (\`${head}\` → \`${base}\`) has been opened. After human review and merge, this TaskGroup Issue will automatically close and move to \`Done\`.`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **Elevated risk labels based on the decision model estimate** (${changes})${detail ? `\n\n${detail}` : ""}`,
};
