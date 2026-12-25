import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const zhTWMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading: "### ⚠️ 偵測到 Meta Path 變更（等待人工審查）",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `偵測到符合 ${ruleLabel} 的變更。本 Pull Request 已設為 **Draft**，附加了 \`${discussionLabel}\` 標籤並移除了 \`${aiLabel}\` 標籤。在完成人工審查與核准前，自動合併與自動處理將維持暫停。`,
  metaPathNoticePathsHeading: "**符合路徑與違規詳情**：",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `於 Gate 2 偵測到 meta path（${ruleLabel}）變更，已建立（或轉換）Draft PR #${pullRequestNumber} 並移至 \`Wait\`。已為 Issue 與 PR 附加 \`${discussionLabel}\` 標籤，在人工確認完成前暫停自動處理。`,
  metaPathMatchedPathsHeading: "**符合路徑**：",
  metaPathBlockedExecutionPathsReason:
    "因變更包含定義 CI 或建置執行內容的受保護路徑（執行定義檔案），已略過分支推送與 Pull Request 建立，並移至 `Wait`。",
  metaPathSecretDetectedReason:
    "因在新增行中偵測到疑似機密資訊（私鑰標頭或權杖格式），已略過分支推送與 Pull Request 建立，並移至 `Wait`（未輸出偵測到的實際值）。",
  metaPathPushFailedReason:
    "因推送包含 meta path 變更的分支失敗（權杖權限不足或分支保護等），已略過 Pull Request 建立並移至 `Wait`。",
  metaPathEmptyThinkDiffReason:
    "已執行至 Think 階段，但產生的差異為空，因此略過 Pull Request 建立並移至 `Wait`。",
  metaPathDecideStoppedHeader:
    "**已在 Decide 階段停止**（未執行後續實作與 Pull Request 建立）。",
  agentConfigDiffToolBlockedReason:
    "因與基礎分支之間或工作樹中偵測到 Claude Code 執行設定或指示檔案（`.claude/**`、`CLAUDE.md`、`.mcp.json`）的差異，為防止觸發 hooks 執行或提示詞注入，已略過啟用工具的 AI 執行並移至 `Wait`。",
  agentConfigInspectionFailedReason:
    "因無法驗證與基礎分支之間 Claude Code 執行設定或指示檔案（`.claude/**`、`CLAUDE.md`、`.mcp.json`）的差異，已採故障安全策略略過啟用工具的 AI 執行並移至 `Wait`。",
};

export const zhTWMessages: MessageCatalog = {
  ...zhTWMetaPathMessages,
  none: "（無）",
  noBody: "（無內文）",
  unlimited: "無限制",
  noInvestigation: "（無調查紀錄）",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? `（執行日誌：${trimmed}）` : "";
  },
  detectedHardViolationsHeader: "**偵測到的硬性防護規則違規**：",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- 待建立（所有子 Issue 進入 \`Release\` 後自動建立）`,
  waitReasonLabels: {
    human_decision_required: "需要人工判斷",
    gate_rejected: "被閘門拒絕",
    review_limit_exceeded: "超出審查迭代上限",
    execution_error: "執行錯誤",
    release_hold: "發布暫緩",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **因需要人工判斷，已移至 \`Wait\`**\n\n${reason}`,
  noOverview: "（無概述）",
  noSubIssues: "（無子 Issue）",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 此 PR 的目標為上層 Project #${parentIssueNumber} 的整合分支（base：\`${baseBranch}\`）。`,
  allowedRiskCellSeparator: "、",
  noAllowedRiskCells: "無（全部需要人工判斷）",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `因已附加 \`${label}\` 標籤，需要人工處理。`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `風險等級（Impact × Severity）超出 AI 自主實作的允許範圍，需要人工處理（允許：${allowedCells}）。`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI 審查關卡：符合自動發布條件（\`Impact: ${impact}\` / \`Severity: ${severity}\`）**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI 審查關卡：已升級至 Wait（\`Impact: ${impact}\` / \`Severity: ${severity}\`）**`,
  gate2NextStepEligible:
    "人工審查者 **Approve** 此 PR 後，將自動移至 `Release` 欄位進行合併與發布驗證。",
  gate2NextStepWait:
    "由於超出風險門檻或需確認規格一致性，已將看板狀態移至 **`Wait`**。",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### 留言 ${index}：@${author}${createdAt ? `（${createdAt}）` : ""}`,
  commentTruncatedSuffix: "…（因長度過長已截斷）",
  noSupplementalComments: "（無補充留言）",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*（因字數限制，已省略 ${count} 則較舊的留言）*`,
  revisionReviewWord: "審查",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}已處理 ${reviewRef} 的意見（第 ${iteration}/${maxIterations} 輪）。`,
  revisionResumedFromWaitNote:
    "⏯️ 依人工指示（`status:ready`）從 `Wait` 恢復後進行處理。",
  revisionCommitLabel: (commitSha: string): string =>
    `**Commit**：${commitSha}`,
  revisionSummaryHeading: "### 修正摘要",
  revisionSummaryFailed: "（摘要產生失敗）",
  revisionChangedFilesHeading: "### 變更的檔案",
  revisionSummaryTruncatedNotice: "\n\n…（因字數限制已截斷）",
  reviewOverallCommentHeading: (author: string): string =>
    `### 整體審查意見（@${author}）`,
  reviewInlineCommentsHeading: "### 檔案與行內留言",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### 留言 ${index}：\`${location}\`（@${author}）`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `已超過自動修正次數上限（${maxIterations}）（第 ${iteration} 次）。`,
  revisionNoActionableFeedbackReason: "變更請求中沒有可處理的意見。",
  autoRebaseDisabledWaitReason: "因自動 rebase 已停用，升級至 Wait。",
  protectedPathConflictReason: (filePath: string): string =>
    `受保護路徑（\`${filePath}\`）發生衝突。`,
  anthropicAuthMissingReason: "尚未設定 Anthropic 驗證。",
  specBlankDecisionDefaultReason: "需要設計決策或需求釐清才能確定規格。",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **需要人工判斷（Status：\`Backlog\`）**：保留僅有標題的 Issue 內文不變，Status 維持 **\`Backlog\`**，並附加 \`${h}\` 標籤。\n\n**待確認事項**：${r}\n\n- 初始 Impact：**${imp}** / 初始 Severity：**${sev}**`,
  specBannerDefaultReason: "需要設計決策才能確定規格。",
  specHumanDecisionBanner: (_h, r): string => `> ⚠️ **建議人工確認**：${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **建立者備註**：${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` 與 \`${t}\` 皆無錯誤通過。`,
  defaultTestPlanLine: (t): string => `- 執行 \`${t}\` 並確認所有測試通過。`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **事前調查時發生錯誤**：Status 維持 **\`Backlog\`**，並附加 \`${h}\` 標籤。`,
  decomposeNeedsDecisionDefault:
    "Project 需求涉及設計決策，無法唯一確定安全的子 Issue 拆分方式。",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\n請在 Issue 內文或留言中補充詳細資訊，並重新附加 \`status:taskgroup\`（以及 \`${ai}\`）標籤。`,
  projectIntegrationBranchNote: (proj, def): string =>
    `整合分支：\`${proj}\`（base：\`${def}\`）— 子 Issue 的 PR 將以此分支為目標。`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **人工處理任務（Status：\`Backlog\`）**：此任務涉及受保護路徑或超出風險門檻，因此未附加 \`${ai}\` 標籤。\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **上層 Project**：#${p}（建議執行順序：步驟 ${s}/${tot}）\n\n`,
  humanHandledBadge: "👤 人工",
  decomposedSubIssuesHeading: "## 已拆分的子 Issue",
  decomposeCriticalPathHeading: "### 關鍵路徑",
  decomposeCriticalPathAdvisoryNote:
    "_註：僅供參考顯示，不會強制子 Issue 的開工順序與狀態轉換。_",
  decomposeCriticalPathLine: (path, steps): string =>
    `${path}（${steps} 步驟）`,
  decomposeDependsOnNote: (refs): string => ` ／ 前置依賴：${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **Project 任務拆分完成（已建立 ${cnt} 個子 Issue）**：\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ 任務 ${step}：目標儲存庫 \`${repo}\` 未註冊，已退回至本儲存庫建立子 Issue。`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## 概述\n\n${overview}\n\n## 上層 Issue\n\n${parentRef}（請參閱整合文件。詳細規格將由本儲存庫的 \`write-spec\` 制定）\n\n## 驗收要點備註\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ 已建立的子 Issue：${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Project 任務拆分時發生錯誤${log}。${partial}`,
  releaseDeploySuccessComment:
    "🚀 **Release 部署與冒煙健康檢查成功**：已進入 **`Release`**，並將此 Issue 以完成狀態關閉。",
  releaseDeployErrorWaitReason: (log): string =>
    `Release 部署或冒煙驗證時發生問題${log}。`,
  discoveryDefaultFocusAreas: "整個儲存庫（不含受保護路徑）",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `無法存取父儲存庫 ${parent} 的 Issue（${code}），已略過由 ${child} 建立改善 Issue。請確認 GitHub App 已安裝至父儲存庫，並擁有 \`Issues: Read and write\` 權限。`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `由於 ${child} 未在父儲存庫 ${parent} 的 \`repositories.children\` 中註冊，已略過建立改善 Issue。`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `無法讀取父儲存庫 ${parent} 的設定，已略過由 ${child} 建立改善 Issue。`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: 上限 ${limit} / 目前 ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `已達到父儲存庫 ${parent} 的探索 Issue 上限（${reachedLimitsSummary}），已略過由 ${child} 建立改善 Issue。`,
  noFeedbackBody: "（無意見內文）",
  noDiff: "（無差異）",
  noLinkedIssue: "（無關聯的 Issue）",
  noLinkedIssueBody: "（無關聯 Issue 內文）",
  allQualityGatesPassed: "所有品質關卡皆已通過",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## 現有 PR #${pr} 的審查意見（從 Wait 恢復）\n延續現有 PR 分支繼續作業。請處理以下所有審查意見。\n\n${fb}\n\n### 目前的 PR 差異\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `自主實作或品質關卡執行時發生問題${log}。`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **品質關卡失敗**。失敗詳情（末尾摘錄）：${truncated ? "\n（輸出過長，僅顯示末尾部分。）" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **Gate 2（PR #${pr} 的 CI 品質檢查）失敗 — 已移至 \`Wait\`**：需要人工審查與判斷。${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **AI 審查關卡：符合自動發布條件（依設定略過 Gate 2 差異與風險稽核）**\n\n已通過 CI 品質檢查，並為 PR #${pr} 附加 \`auto-release:eligible\`。`,
  gate2SkipAiHardViolationReason:
    "因確定性判定（已確認硬性防護規則違規而轉為 `Wait`），略過 AI 判斷。",
  gate2SkipAiChecksDisabledReason:
    "因確定性判定（`gate2.checkRiskMatrix` 與 `gate2.checkSpecAlignment` 皆已停用），略過 AI 判斷。",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `gate2.riskMatrix 不允許 \`${impact} × ${severity}\`（允許：${allowedCells}）。`,
  gate2SpecAlignmentDisallowedReason:
    "經 gate2.checkSpecAlignment 判定為與規格不一致（`spec_aligned: false`）。",
  gate3ReasonOk: "已滿足 Gate 3 的所有條件。",
  gate3ReasonDisabled: "Gate 3 自動合併已停用。",
  gate3ReasonMissingAiLabel: "缺少 `AI` 標籤。",
  gate3ReasonMissingEligibleLabel: "缺少 `auto-release:eligible` 標籤。",
  gate3ReasonBlockedLabel: "存在阻止合併的標籤。",
  gate3ReasonWaitLabel: "已加上 `Wait` 標籤。",
  gate3ReasonMissingRiskLabels: "缺少風險標籤（Impact / Severity）。",
  gate3ReasonRiskNotAllowed: "風險矩陣不允許該風險。",
  gate3ReasonTooManyFiles: "變更檔案數超過上限。",
  gate3ReasonTooManyLines: "變更行數超過上限。",
  gate3ReasonProtectedPathChanged: "修改了受保護路徑。",
  gate3ReasonCiNotSuccess: "CI 未成功。",
  gate3ReasonNotMergeable: "PR 無法合併。",
  gate3ReasonDirty: "PR 與基礎分支存在衝突。",
  gate3ReasonUnresolvedReviewComments: "仍有未解決的審查留言。",
  gate3ReasonReleaseCandidatePr:
    "發布候選 PR（feature/tag-*）不會自動合併，必須由人工決定。",
  gate3ReasonParentProjectPr: "這是父 Project 的整合 PR。",
  gate3ReasonProjectChildPr:
    "針對整合分支的 Project 子 PR 已被排除在自動合併之外。",
  gate3MergedComment: (pr): string => `✅ **Gate 3：PR #${pr} 已自動合併。**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3：PR #${pr} 未自動合併**（${reason}）\n\n正在等待人工 Approve 並合併。`,
  reviseHoldWaitReason: (pr, r): string => `已暫停 PR #${pr} 的自動修正：${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **已推送 PR #${pr} 的審查修正（第 ${it}/${mx} 輪）**：狀態已返回 \`InReview\` 以重新稽核。`,
  reviseErrorWaitReason: (pr, log): string =>
    `修正 PR #${pr} 時發生問題${log}。`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `已暫停 PR #${pr} 的自動合併：${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "直接合併失敗，且自動 rebase 已停用。",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **PR #${pr} 已自動 rebase 至最新的 \`${base}\`，通過品質關卡與防護規則重新驗證後已自動合併**。`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **已建立整合 PR**：由於所有子 Issue 皆已進入 \`Release\`，已開啟整合 PR ${prRef}（\`${head}\` → \`${base}\`）。經人工審查並合併後，此 Project Issue 將自動關閉並移至 \`Done\`。`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **已依據決策模型評估上調風險標籤**（${changes}）${detail ? `\n\n${detail}` : ""}`,
};
