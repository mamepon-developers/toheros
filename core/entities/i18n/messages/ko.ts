import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const koMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading: "### ⚠️ Meta Path 변경 감지 (사람의 리뷰 대기 중)",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `${ruleLabel}과(와) 일치하는 변경이 감지되어 이 Pull Request를 **Draft**로 유지하고 \`${discussionLabel}\` 라벨을 부착한 뒤 \`${aiLabel}\` 라벨을 제거했습니다. 사람의 리뷰와 승인이 완료될 때까지 자동 병합 및 자동 처리는 일시 중지됩니다.`,
  metaPathNoticePathsHeading: "**일치하는 경로 및 위반 세부 정보**:",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `Gate 2에서 meta path(${ruleLabel}) 변경이 감지되어 Draft PR #${pullRequestNumber}을(를) 생성(또는 전환)하고 \`${discussionLabel}\` 라벨을 부착한 뒤 \`Wait\`로 이동했습니다.`,
  metaPathMatchedPathsHeading: "**일치하는 경로**:",
  metaPathBlockedExecutionPathsReason:
    "CI 또는 빌드 실행 내용을 정의하는 보호 경로(실행 정의 파일) 변경이 포함되어 있어 브랜치 푸시 및 Pull Request 생성을 건너뛰고 `Wait`로 이동했습니다.",
  metaPathSecretDetectedReason:
    "추가된 줄에서 비밀 정보(개인 키 헤더 또는 토큰 패턴)가 감지되어 브랜치 푸시 및 Pull Request 생성을 건너뛰고 `Wait`로 이동했습니다(감지된 값은 생략됨).",
  metaPathPushFailedReason:
    "meta path 변경이 포함된 브랜치 푸시에 실패하여(토큰 권한 부족 또는 브랜치 보호 등) Pull Request 생성을 건너뛰고 `Wait`로 이동했습니다.",
  metaPathEmptyThinkDiffReason:
    "Think 단계까지 실행했으나 생성된 코드 변경(diff)이 비어 있어 Pull Request 생성을 건너뛰고 `Wait`로 이동했습니다.",
  metaPathDecideStoppedHeader:
    "**Decide 단계에서 중단되었습니다** (후속 구현 및 Pull Request 생성은 수행하지 않았습니다).",
  agentConfigDiffToolBlockedReason:
    "베이스 브랜치 대비 또는 작업 트리에서 Claude Code 실행 설정·지시 파일(`.claude/**`·`CLAUDE.md`·`.mcp.json`)의 변경이 감지되어, hooks 실행이나 프롬프트 인젝션을 방지하기 위해 도구가 활성화된 AI 실행을 건너뛰고 `Wait`로 이동했습니다.",
  agentConfigInspectionFailedReason:
    "베이스 브랜치 대비 Claude Code 실행 설정·지시 파일(`.claude/**`·`CLAUDE.md`·`.mcp.json`)의 변경 여부를 확인할 수 없어, 안전 측(fail-closed)으로 도구가 활성화된 AI 실행을 건너뛰고 `Wait`로 이동했습니다.",
};

export const koMessages: MessageCatalog = {
  ...koMetaPathMessages,
  none: "(없음)",
  noBody: "(본문 없음)",
  unlimited: "무제한",
  noInvestigation: "(조사 메모 없음)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (실행 로그: ${trimmed})` : "";
  },
  detectedHardViolationsHeader: "**감지된 하드 가드레일 위반**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- 대기 중 (모든 하위 Issue가 \`Release\`에 도달하면 자동으로 생성됩니다)`,
  waitReasonLabels: {
    human_decision_required: "사람의 판단 필요",
    gate_rejected: "게이트에서 거부됨",
    review_limit_exceeded: "리뷰 반복 한도 초과",
    execution_error: "실행 오류",
    release_hold: "릴리스 보류",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **사람의 판단이 필요하여 \`Wait\`로 이동했습니다**\n\n${reason}`,
  noOverview: "(개요 없음)",
  noSubIssues: "(하위 Issue 없음)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 이 PR은 상위 Project #${parentIssueNumber}의 통합 브랜치(base: \`${baseBranch}\`)를 대상으로 합니다.`,
  allowedRiskCellSeparator: ", ",
  noAllowedRiskCells: "없음 (모두 사람의 판단 필요)",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `\`${label}\` 라벨이 부착되어 있어 사람의 조치가 필요합니다.`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `위험 수준(Impact × Severity)이 AI 자율 구현 허용 매트릭스를 벗어나 사람의 조치가 필요합니다 (허용: ${allowedCells}).`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI 리뷰 게이트: 자동 릴리스 가능 (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI 리뷰 게이트: Wait로 에스컬레이션 (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "사람 리뷰어가 이 PR을 **Approve**하면 병합 및 릴리스 검증을 위해 자동으로 `Release` 레인으로 이동합니다.",
  gate2NextStepWait:
    "위험 임계값을 초과했거나 사양 정합성 검토가 필요하여 칸반 상태를 **`Wait`**로 이동했습니다.",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### 코멘트 ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(길이 제한으로 생략됨)",
  noSupplementalComments: "(보충 코멘트 없음)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(문자 수 제한으로 이전 코멘트 ${count}개 생략)*`,
  revisionReviewWord: "리뷰",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}${reviewRef}의 피드백을 반영했습니다 (${iteration}/${maxIterations}회차).`,
  revisionResumedFromWaitNote:
    "⏯️ 사람의 지시(`status:ready`)로 `Wait`에서 재개한 후 반영했습니다.",
  revisionCommitLabel: (commitSha: string): string => `**커밋**: ${commitSha}`,
  revisionSummaryHeading: "### 수정 요약",
  revisionSummaryFailed: "(요약 생성 실패)",
  revisionChangedFilesHeading: "### 변경된 파일",
  revisionSummaryTruncatedNotice: "\n\n…(문자 수 제한으로 생략됨)",
  reviewOverallCommentHeading: (author: string): string =>
    `### 리뷰 전체 코멘트 (@${author})`,
  reviewInlineCommentsHeading: "### 파일·행 인라인 코멘트",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### 코멘트 ${index}: \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `자동 수정 횟수 상한(${maxIterations}회)을 초과했습니다 (${iteration}회째).`,
  revisionNoActionableFeedbackReason:
    "변경 요청에 조치 가능한 피드백이 없습니다.",
  autoRebaseDisabledWaitReason:
    "자동 리베이스가 비활성화되어 있어 Wait로 에스컬레이션합니다.",
  protectedPathConflictReason: (filePath: string): string =>
    `보호 경로(\`${filePath}\`)에서 충돌이 발생했습니다.`,
  anthropicAuthMissingReason: "Anthropic 인증이 설정되어 있지 않습니다.",
  specBlankDecisionDefaultReason:
    "사양을 확정하려면 설계 판단 또는 요구 사항 명확화가 필요합니다.",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **사람의 판단 필요 (Status: \`Backlog\`)**: 제목만 있는 Issue 본문은 변경하지 않고 Status를 **\`Backlog\`**로 유지했으며 \`${h}\` 라벨을 부착했습니다.\n\n**질문**: ${r}\n\n- 초기 Impact: **${imp}** / 초기 Severity: **${sev}**`,
  specBannerDefaultReason: "사양을 확정하려면 설계 판단이 필요합니다.",
  specHumanDecisionBanner: (_h, r): string =>
    `> ⚠️ **사람의 확인을 권장합니다**: ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **작성자 메모**: ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` 및 \`${t}\`가 오류 없이 통과한다.`,
  defaultTestPlanLine: (t): string =>
    `- \`${t}\`를 실행하여 모든 테스트가 통과하는지 확인한다.`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **사전 조사 중 오류가 발생했습니다**: Status를 **\`Backlog\`**로 유지하고 \`${h}\` 라벨을 부착했습니다.`,
  decomposeNeedsDecisionDefault:
    "Project 요구 사항에 설계 판단이 포함되어 있어 안전한 하위 Issue 분할을 일의적으로 결정할 수 없었습니다.",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\nIssue 본문이나 코멘트에 세부 사항을 추가한 후 \`status:taskgroup\` (및 \`${ai}\`) 라벨을 다시 부착해 주세요.`,
  projectIntegrationBranchNote: (proj, def): string =>
    `통합 브랜치: \`${proj}\` (base: \`${def}\`) — 하위 Issue의 PR은 이 브랜치를 대상으로 합니다.`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **사람이 담당하는 작업 (Status: \`Backlog\`)**: 보호 경로를 변경하거나 위험 임계값을 초과하므로 \`${ai}\` 라벨을 부착하지 않았습니다.\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **상위 Project**: #${p} (권장 착수 순서: Step ${s}/${tot})\n\n`,
  humanHandledBadge: "👤 사람",
  decomposedSubIssuesHeading: "## 분할된 하위 Issue",
  decomposeCriticalPathHeading: "### 크리티컬 패스",
  decomposeCriticalPathAdvisoryNote:
    "_참고: 참고용 표시입니다. 하위 Issue의 착수 순서와 상태 전이는 강제되지 않습니다._",
  decomposeCriticalPathLine: (path, steps): string => `${path} (${steps}단계)`,
  decomposeDependsOnNote: (refs): string => ` / 선행: ${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **Project 작업 분할 완료 (하위 Issue ${cnt}개 생성)**:\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ 작업 ${step}: 대상 저장소 \`${repo}\`가 등록되어 있지 않아 이 저장소로 폴백하여 하위 Issue를 생성했습니다.`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## 개요\n\n${overview}\n\n## 상위 Issue\n\n${parentRef} (통합 문서를 참조하세요. 상세 사양은 이 저장소의 \`write-spec\`에서 작성합니다.)\n\n## 인수 기준 메모\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ 이미 생성된 하위 Issue: ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Project 작업 분할 중 오류가 발생했습니다${log}.${partial}`,
  releaseDeploySuccessComment:
    "🚀 **릴리스 배포 및 스모크 헬스 체크 성공**: **`Release`**에 도달하여 이 Issue를 완료로 닫았습니다.",
  releaseDeployErrorWaitReason: (log): string =>
    `릴리스 배포 또는 스모크 검증 중 문제가 발생했습니다${log}.`,
  discoveryDefaultFocusAreas: "저장소 전체 (보호 경로 제외)",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `상위 저장소 ${parent}의 Issue에 접근할 수 없어(${code}) ${child}의 개선 Issue 생성을 건너뛰었습니다. GitHub App이 상위 저장소에 설치되어 있고 \`Issues: Read and write\` 권한이 있는지 확인하세요.`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `상위 저장소 ${parent}의 \`repositories.children\`에 ${child}가 등록되어 있지 않아 개선 Issue 생성을 건너뛰었습니다.`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `상위 저장소 ${parent}의 설정을 읽을 수 없어 ${child}의 개선 Issue 생성을 건너뛰었습니다.`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: 상한 ${limit} / 현재 ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `상위 저장소 ${parent}에 대한 Issue 생성 상한에 도달하여(${reachedLimitsSummary}) ${child}의 개선 Issue 생성을 건너뛰었습니다.`,
  noFeedbackBody: "(피드백 본문 없음)",
  noDiff: "(diff 없음)",
  noLinkedIssue: "(연결된 Issue 없음)",
  noLinkedIssueBody: "(연결된 Issue 본문 없음)",
  allQualityGatesPassed: "모든 품질 게이트 통과",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## 기존 PR #${pr}에 대한 리뷰 피드백 (Wait에서 재개)\n기존 PR 브랜치에서 작업을 이어갑니다. 아래의 모든 리뷰 피드백을 반영해 주세요.\n\n${fb}\n\n### 현재 PR diff\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `자율 구현 또는 품질 게이트 중 문제가 발생했습니다${log}.`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **품질 게이트가 실패했습니다**. 실패 내용(끝부분 발췌):${truncated ? "\n(출력이 길어 끝부분만 표시합니다.)" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **Gate 2 (PR #${pr} CI 품질 검사) 실패 — \`Wait\`로 이동**: 사람의 검토와 판단이 필요합니다.${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **AI 리뷰 게이트: 자동 릴리스 가능 (설정에 의해 Gate 2 diff·위험 감사 생략)**\n\nCI 품질 검사를 통과하여 PR #${pr}에 \`auto-release:eligible\`을 부착했습니다.`,
  gate2SkipAiHardViolationReason:
    "결정적 판정으로 AI 판단을 생략했습니다 (하드 가드레일 위반으로 `Wait` 확정).",
  gate2SkipAiChecksDisabledReason:
    "결정적 판정으로 AI 판단을 생략했습니다 (`gate2.checkRiskMatrix`와 `gate2.checkSpecAlignment`가 모두 비활성화됨).",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `gate2.riskMatrix에서 \`${impact} × ${severity}\`는 허용되지 않습니다 (허용: ${allowedCells}).`,
  gate2SpecAlignmentDisallowedReason:
    "gate2.checkSpecAlignment에서 사양 불일치(`spec_aligned: false`)로 판정되었습니다.",
  gate3ReasonOk: "Gate 3 의 모든 조건을 충족했습니다.",
  gate3ReasonDisabled: "Gate 3 자동 머지가 비활성화되어 있습니다.",
  gate3ReasonMissingAiLabel: "`AI` 라벨이 없습니다.",
  gate3ReasonMissingEligibleLabel: "`auto-release:eligible` 라벨이 없습니다.",
  gate3ReasonBlockedLabel: "머지를 막는 라벨이 부여되어 있습니다.",
  gate3ReasonWaitLabel: "`Wait` 라벨이 부여되어 있습니다.",
  gate3ReasonMissingRiskLabels: "리스크 라벨(Impact / Severity)이 없습니다.",
  gate3ReasonRiskNotAllowed: "리스크 매트릭스에서 허용되지 않는 리스크입니다.",
  gate3ReasonTooManyFiles: "변경 파일 수가 상한을 초과했습니다.",
  gate3ReasonTooManyLines: "변경 줄 수가 상한을 초과했습니다.",
  gate3ReasonProtectedPathChanged: "보호 경로가 변경되었습니다.",
  gate3ReasonCiNotSuccess: "CI 가 성공하지 않았습니다.",
  gate3ReasonNotMergeable: "PR 을 머지할 수 없는 상태입니다.",
  gate3ReasonDirty: "베이스 브랜치와 충돌이 있습니다.",
  gate3ReasonUnresolvedReviewComments:
    "해결되지 않은 리뷰 코멘트가 남아 있습니다.",
  gate3ReasonReleaseCandidatePr:
    "릴리스 후보 PR(feature/tag-*)은 자동 병합되지 않으며 사람이 판단합니다.",
  gate3ReasonParentProjectPr: "상위 Project 통합 PR 입니다.",
  gate3ReasonProjectChildPr:
    "Project 하위 PR(통합 브랜치 대상)은 자동 병합에서 제외되어 있습니다.",
  gate3MergedComment: (pr): string =>
    `✅ **Gate 3: PR #${pr} 을(를) 자동 머지했습니다.**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3: PR #${pr} 은(는) 자동 머지되지 않았습니다** (${reason})\n\n사람의 Approve 와 머지를 기다리고 있습니다.`,
  reviseHoldWaitReason: (pr, r): string =>
    `PR #${pr}의 자동 수정을 보류했습니다: ${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **PR #${pr}에 리뷰 수정 사항을 푸시했습니다 (${it}/${mx}회차)**: 재감사를 위해 상태를 \`InReview\`로 되돌렸습니다.`,
  reviseErrorWaitReason: (pr, log): string =>
    `PR #${pr} 수정 중 문제가 발생했습니다${log}.`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `PR #${pr}의 자동 병합을 보류했습니다: ${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "직접 병합에 실패했으며 자동 리베이스가 비활성화되어 있습니다.",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **PR #${pr}을 최신 \`${base}\`로 자동 리베이스하고 품질 게이트 및 가드레일 재검증을 통과하여 자동 병합했습니다**.`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **통합 PR 생성됨**: 모든 하위 Issue가 \`Release\`에 도달하여 통합 PR ${prRef} (\`${head}\` → \`${base}\`)을 생성했습니다. 사람이 리뷰하고 병합하면 이 Project Issue는 자동으로 닫히고 \`Done\`으로 이동합니다.`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **판단 모델의 추정에 따라 리스크 라벨을 상향 조정했습니다** (${changes})${detail ? `\n\n${detail}` : ""}`,
};
