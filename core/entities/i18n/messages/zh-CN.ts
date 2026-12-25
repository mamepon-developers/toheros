import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const zhCNMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading: "### ⚠️ 检测到 Meta Path 变更（等待人工审查）",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `检测到与 ${ruleLabel} 匹配的变更。本 Pull Request 已设为 **Draft**，添加了 \`${discussionLabel}\` 标签并移除了 \`${aiLabel}\` 标签。在完成人工审查与批准前，自动合并与自动处理将保持暂停。`,
  metaPathNoticePathsHeading: "**匹配路径与违规详情**：",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `在 Gate 2 中检测到 meta path（${ruleLabel}）变更，已创建（或转换）Draft PR #${pullRequestNumber} 并移至 \`Wait\`。已为 Issue 和 PR 添加 \`${discussionLabel}\` 标签，在人工确认完成前暂停自动处理。`,
  metaPathMatchedPathsHeading: "**匹配路径**：",
  metaPathBlockedExecutionPathsReason:
    "由于变更包含定义 CI 或构建执行内容的受保护路径（执行定义文件），已跳过分支推送与 Pull Request 创建，并移至 `Wait`。",
  metaPathSecretDetectedReason:
    "由于在新增行中检测到疑似机密信息（私钥头或令牌格式），已跳过分支推送与 Pull Request 创建，并移至 `Wait`（未输出检测到的具体值）。",
  metaPathPushFailedReason:
    "由于推送包含 meta path 变更的分支失败（令牌权限不足或分支保护等），已跳过 Pull Request 创建并移至 `Wait`。",
  metaPathEmptyThinkDiffReason:
    "已执行至 Think 阶段，但生成的差异为空，因此跳过 Pull Request 创建并移至 `Wait`。",
  metaPathDecideStoppedHeader:
    "**已在 Decide 阶段停止**（未执行后续实现与 Pull Request 创建）。",
  agentConfigDiffToolBlockedReason:
    "由于与基础分支之间或工作树中检测到 Claude Code 执行配置或指令文件（`.claude/**`、`CLAUDE.md`、`.mcp.json`）的差异，为防止触发 hooks 执行或提示词注入，已跳过启用工具的 AI 执行并移至 `Wait`。",
  agentConfigInspectionFailedReason:
    "由于无法验证与基础分支之间 Claude Code 执行配置或指令文件（`.claude/**`、`CLAUDE.md`、`.mcp.json`）的差异，已按故障安全策略跳过启用工具的 AI 执行并移至 `Wait`。",
};

export const zhCNMessages: MessageCatalog = {
  ...zhCNMetaPathMessages,
  none: "（无）",
  noBody: "（无正文）",
  unlimited: "无上限",
  noInvestigation: "（无调查结果）",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? `（运行日志：${trimmed}）` : "";
  },
  detectedHardViolationsHeader: "**检测到的硬性约束违规**：",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- 未创建（所有子 Issue 到达 \`Release\` 后将自动创建）`,
  waitReasonLabels: {
    human_decision_required: "需要人工判断",
    gate_rejected: "被门禁拒绝",
    review_limit_exceeded: "超出评审迭代上限",
    execution_error: "执行错误",
    release_hold: "发布暂缓",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **需要人工判断，已移至 \`Wait\`**\n\n${reason}`,
  noOverview: "（无概述）",
  noSubIssues: "（无子 Issue）",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 此 PR 面向父 Project #${parentIssueNumber} 的集成分支（base：\`${baseBranch}\`）。`,
  allowedRiskCellSeparator: "、",
  noAllowedRiskCells: "无（全部需要人工判断）",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `由于已添加 \`${label}\` 标签，需要人工处理。`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `风险等级（Impact × Severity）超出了允许 AI 自主实现的矩阵范围，需要人工处理（允许：${allowedCells}）。`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI 审查门禁：可自动发布（\`Impact: ${impact}\` / \`Severity: ${severity}\`）**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI 审查门禁：已升级至 Wait（\`Impact: ${impact}\` / \`Severity: ${severity}\`）**`,
  gate2NextStepEligible:
    "人工审查者 **Approve** 此 PR 后，将自动移至 `Release` 泳道以进行合并和发布验证。",
  gate2NextStepWait:
    "由于超出风险阈值或需要审查规格一致性，已将看板状态移至 **`Wait`**。",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### 评论 ${index}：@${author}${createdAt ? `（${createdAt}）` : ""}`,
  commentTruncatedSuffix: "...（因长度限制已截断）",
  noSupplementalComments: "（无补充评论）",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*（因字数限制，已省略 ${count} 条较早的评论）*`,
  revisionReviewWord: "审查",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}已处理 ${reviewRef} 中的反馈（第 ${iteration}/${maxIterations} 轮）。`,
  revisionResumedFromWaitNote:
    "⏯️ 已根据人工指示（`status:ready`）从 `Wait` 恢复后处理。",
  revisionCommitLabel: (commitSha: string): string => `**提交**：${commitSha}`,
  revisionSummaryHeading: "### 修改摘要",
  revisionSummaryFailed: "（摘要生成失败）",
  revisionChangedFilesHeading: "### 变更文件",
  revisionSummaryTruncatedNotice: "\n\n…（因字数限制已截断）",
  reviewOverallCommentHeading: (author: string): string =>
    `### 审查总评（@${author}）`,
  reviewInlineCommentsHeading: "### 文件与行内评论",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### 评论 ${index}：\`${location}\`（@${author}）`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `已超出自动修改次数上限（${maxIterations} 次）（第 ${iteration} 次尝试）。`,
  revisionNoActionableFeedbackReason: "变更请求中没有可执行的反馈。",
  autoRebaseDisabledWaitReason: "由于自动 rebase 已禁用，升级至 Wait。",
  protectedPathConflictReason: (filePath: string): string =>
    `受保护路径（\`${filePath}\`）中存在冲突。`,
  anthropicAuthMissingReason: "未配置 Anthropic 认证。",
  specBlankDecisionDefaultReason: "需要做出设计决策或澄清需求才能确定规格。",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **需要人工判断（Status：\`Backlog\`）**：保留仅有标题的 Issue 正文不变，Status 保持为 **\`Backlog\`**，并添加了 \`${h}\` 标签。\n\n**问题**：${r}\n\n- 初始 Impact：**${imp}** / 初始 Severity：**${sev}**`,
  specBannerDefaultReason: "需要做出设计决策才能确定规格。",
  specHumanDecisionBanner: (_h, r): string => `> ⚠️ **建议人工确认**：${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **作者备注**：${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` 和 \`${t}\` 均无错误通过。`,
  defaultTestPlanLine: (t): string => `- 运行 \`${t}\` 并确认所有测试通过。`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **预调查过程中发生错误**：Status 保持为 **\`Backlog\`**，并添加了 \`${h}\` 标签。`,
  decomposeNeedsDecisionDefault:
    "Project 需求涉及设计决策，无法唯一确定安全的子 Issue 拆分方案。",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\n请在 Issue 正文或评论中补充详细信息，然后重新添加 \`status:taskgroup\`（以及 \`${ai}\`）标签。`,
  projectIntegrationBranchNote: (proj, def): string =>
    `集成分支：\`${proj}\`（base：\`${def}\`）— 子 Issue 的 PR 将以此分支为目标。`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **人工处理任务（Status：\`Backlog\`）**：由于此任务涉及受保护路径或超出风险阈值，未添加 \`${ai}\` 标签。\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **父 Project**：#${p}（推荐顺序：Step ${s}/${tot}）\n\n`,
  humanHandledBadge: "👤 人工",
  decomposedSubIssuesHeading: "## 已拆分的子 Issue",
  decomposeCriticalPathHeading: "### 关键路径",
  decomposeCriticalPathAdvisoryNote:
    "_注：仅供参考展示，不会强制子 Issue 的开工顺序和状态流转。_",
  decomposeCriticalPathLine: (path, steps): string => `${path}（${steps} 步）`,
  decomposeDependsOnNote: (refs): string => ` ／ 依赖：${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **Project 任务拆分完成（已创建 ${cnt} 个子 Issue）**：\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ 任务 ${step}：目标仓库 \`${repo}\` 未注册，已回退为在本仓库创建子 Issue。`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## 概述\n\n${overview}\n\n## 父 Issue\n\n${parentRef}（请参考集成文档。详细规范将由本仓库的 \`write-spec\` 制定）\n\n## 验收要点备注\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ 已创建的子 Issue：${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Project 任务拆分过程中发生错误${log}。${partial}`,
  releaseDeploySuccessComment:
    "🚀 **发布部署与冒烟健康检查成功**：已到达 **`Release`**，并将此 Issue 作为已完成关闭。",
  releaseDeployErrorWaitReason: (log): string =>
    `发布部署或冒烟验证过程中发生问题${log}。`,
  discoveryDefaultFocusAreas: "整个仓库（不含受保护路径）",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `无法访问父仓库 ${parent} 的 Issue（${code}），已跳过由 ${child} 创建改进 Issue。请确认 GitHub App 已安装到父仓库，并拥有 \`Issues: Read and write\` 权限。`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `由于 ${child} 未在父仓库 ${parent} 的 \`repositories.children\` 中注册，已跳过创建改进 Issue。`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `无法读取父仓库 ${parent} 的配置，已跳过由 ${child} 创建改进 Issue。`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: 上限 ${limit} / 当前 ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `已达到父仓库 ${parent} 的发现 Issue 上限（${reachedLimitsSummary}），已跳过由 ${child} 创建改进 Issue。`,
  noFeedbackBody: "（无反馈正文）",
  noDiff: "（无差异）",
  noLinkedIssue: "（无关联 Issue）",
  noLinkedIssueBody: "（无关联 Issue 正文）",
  allQualityGatesPassed: "所有质量门禁均已通过",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## 现有 PR #${pr} 的审查反馈（从 Wait 恢复）\n在现有 PR 分支上继续工作。请处理以下所有审查反馈。\n\n${fb}\n\n### 当前 PR 差异\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `自主实现或质量门禁过程中发生问题${log}。`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **质量门禁失败**。失败详情（末尾摘录）：${truncated ? "\n（输出过长，仅显示末尾部分。）" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **Gate 2（PR #${pr} 的 CI 质量检查）失败，已移至 \`Wait\`**：需要人工审查和判断。${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **AI 审查门禁：可自动发布（根据配置跳过了 Gate 2 差异与风险审计）**\n\n已通过 CI 质量检查，并为 PR #${pr} 添加了 \`auto-release:eligible\`。`,
  gate2SkipAiHardViolationReason:
    "由于判定已确定（确认存在硬性约束违规，结果为 `Wait`），跳过了 AI 判断。",
  gate2SkipAiChecksDisabledReason:
    "由于判定已确定（`gate2.checkRiskMatrix` 和 `gate2.checkSpecAlignment` 均已禁用），跳过了 AI 判断。",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `gate2.riskMatrix 不允许 \`${impact} × ${severity}\`（允许：${allowedCells}）。`,
  gate2SpecAlignmentDisallowedReason:
    "被 gate2.checkSpecAlignment 判定为与规范不一致（`spec_aligned: false`）。",
  gate3ReasonOk: "已满足 Gate 3 的所有条件。",
  gate3ReasonDisabled: "Gate 3 自动合并已禁用。",
  gate3ReasonMissingAiLabel: "缺少 `AI` 标签。",
  gate3ReasonMissingEligibleLabel: "缺少 `auto-release:eligible` 标签。",
  gate3ReasonBlockedLabel: "存在阻止合并的标签。",
  gate3ReasonWaitLabel: "已添加 `Wait` 标签。",
  gate3ReasonMissingRiskLabels: "缺少风险标签（Impact / Severity）。",
  gate3ReasonRiskNotAllowed: "风险矩阵不允许该风险。",
  gate3ReasonTooManyFiles: "变更文件数超过上限。",
  gate3ReasonTooManyLines: "变更行数超过上限。",
  gate3ReasonProtectedPathChanged: "修改了受保护路径。",
  gate3ReasonCiNotSuccess: "CI 未成功。",
  gate3ReasonNotMergeable: "PR 无法合并。",
  gate3ReasonDirty: "PR 与基础分支存在冲突。",
  gate3ReasonUnresolvedReviewComments: "仍有未解决的评审评论。",
  gate3ReasonReleaseCandidatePr:
    "发布候选 PR（feature/tag-*）不会自动合并，必须由人工决定。",
  gate3ReasonParentProjectPr: "这是父 Project 的集成 PR。",
  gate3ReasonProjectChildPr:
    "面向集成分支的 Project 子 PR 已被排除在自动合并之外。",
  gate3MergedComment: (pr): string => `✅ **Gate 3：PR #${pr} 已自动合并。**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3：PR #${pr} 未自动合并**（${reason}）\n\n正在等待人工 Approve 并合并。`,
  reviseHoldWaitReason: (pr, r): string => `已暂停 PR #${pr} 的自动修改：${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **已推送 PR #${pr} 的审查修改（第 ${it}/${mx} 轮）**：已将状态恢复为 \`InReview\` 以重新审计。`,
  reviseErrorWaitReason: (pr, log): string =>
    `修改 PR #${pr} 的过程中发生问题${log}。`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `已暂停 PR #${pr} 的自动合并：${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "直接合并失败，且自动 rebase 已禁用。",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **PR #${pr} 已自动 rebase 到最新的 \`${base}\`，通过了质量门禁与护栏复验，并已自动合并**。`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **已创建集成 PR**：由于所有子 Issue 已到达 \`Release\`，已创建集成 PR ${prRef}（\`${head}\` → \`${base}\`）。人工审查并合并后，此 Project Issue 将自动关闭并移至 \`Done\`。`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **已根据决策模型评估上调风险标签**（${changes}）${detail ? `\n\n${detail}` : ""}`,
};
