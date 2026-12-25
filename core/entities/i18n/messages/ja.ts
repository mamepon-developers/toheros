import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const jaMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading: "### ⚠️ Meta Path 変更の検出（人間レビュー待ち）",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `${ruleLabel} に一致する変更が検出されたため、本 Pull Request を **Draft** とし、\`${discussionLabel}\` ラベルを付与して \`${aiLabel}\` ラベルを外しました。人間の承認・レビュー完了まで自動マージや自動処理は行われません。`,
  metaPathNoticePathsHeading: "**該当パス・違反内容**:",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `Gate 2 の meta path（${ruleLabel}）変更を検出したため、Draft PR #${pullRequestNumber} を作成（または変換）して \`Wait\` に移行しました。Issue と PR に \`${discussionLabel}\` ラベルを付与し、人間の確認が完了するまで自動処理を停止しています。`,
  metaPathMatchedPathsHeading: "**該当パス**:",
  metaPathBlockedExecutionPathsReason:
    "CI やビルドの実行内容を定義する保護パス（実行定義ファイル）の変更が含まれているため、ブランチへの push および Pull Request の作成を行わず `Wait` に移行しました。",
  metaPathSecretDetectedReason:
    "追加行に秘密情報（秘密鍵ヘッダーまたはトークン形式）の混入が検出されたため、ブランチへの push および Pull Request の作成を行わず `Wait` に移行しました（検出値そのものは記載していません）。",
  metaPathPushFailedReason:
    "meta path を含むブランチの push に失敗したため（権限不足またはブランチ保護等）、Pull Request を作成せず `Wait` に移行しました。",
  metaPathEmptyThinkDiffReason:
    "Think ステージまで実行しましたが生成された差分が空のため、Pull Request を作成せず `Wait` に移行しました。",
  metaPathDecideStoppedHeader:
    "**Decide ステージで停止しました**（後続の実装および Pull Request 作成は行っていません）。",
  agentConfigDiffToolBlockedReason:
    "ベースブランチとの間または作業ツリーに Claude Code の実行設定・指示ファイル（`.claude/**`・`CLAUDE.md`・`.mcp.json`）の差分が検出されたため、hooks 実行や指示注入を防ぐためツール付きの AI 実行を行わず `Wait` に移行しました。",
  agentConfigInspectionFailedReason:
    "ベースブランチとの間で Claude Code の実行設定・指示ファイル（`.claude/**`・`CLAUDE.md`・`.mcp.json`）の差分を判定できなかったため、安全側に倒してツール付きの AI 実行を行わず `Wait` に移行しました。",
};

export const jaMessages: MessageCatalog = {
  ...jaMetaPathMessages,
  none: "(なし)",
  noBody: "(本文なし)",
  unlimited: "上限なし",
  noInvestigation: "（調査結果なし）",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? `（実行ログ: ${trimmed}）` : "";
  },
  detectedHardViolationsHeader: "**検出されたハード制約違反**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- 未作成（全子 Issue が \`Release\` に到達した時点で自動作成されます）`,
  waitReasonLabels: {
    human_decision_required: "人間の判断が必要",
    gate_rejected: "ゲートで拒否",
    review_limit_exceeded: "レビュー反復の上限超過",
    execution_error: "実行エラー",
    release_hold: "リリース保留",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **人間の判断が必要なため \`Wait\` へ移動しました**\n\n${reason}`,
  noOverview: "(概要なし)",
  noSubIssues: "(子 Issue なし)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 親 TaskGroup #${parentIssueNumber} の統合ブランチ向け PR です（base: \`${baseBranch}\`）。`,
  allowedRiskCellSeparator: "・",
  noAllowedRiskCells: "なし（すべて人間判断）",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `\`${label}\` ラベルが付与されているため、人間の対応が必要です。`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `リスク判定（Impact × Severity）が AI 自動実装の許可範囲外のため、人間の対応が必要です（許可: ${allowedCells}）。`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI Review Gate: Auto-Release Eligible (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI Review Gate: Escalated to Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "人間のレビュアーがこのPRを **Approve** すると、自動的に `Release` レーンへ移動し、マージ＆リリース検証が実行されます。",
  gate2NextStepWait:
    "リスク基準超過または仕様確認事項が検出されたため、カンバンを **`Wait`** に移動しました。",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### コメント ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(長文のため省略)",
  noSupplementalComments: "(補足コメントなし)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(古いコメント ${count} 件は文字数上限のため省略されました)*`,
  revisionReviewWord: "レビュー",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}${reviewRef}の指摘（Round ${iteration}/${maxIterations}）を反映しました。`,
  revisionResumedFromWaitNote:
    "⏯️ `Wait` から人間の再開指示（`status:ready`）を受けて対応しました。",
  revisionCommitLabel: (commitSha: string): string =>
    `**コミット**: ${commitSha}`,
  revisionSummaryHeading: "### 修正サマリー",
  revisionSummaryFailed: "（要約生成に失敗しました）",
  revisionChangedFilesHeading: "### 変更ファイル",
  revisionSummaryTruncatedNotice: "\n\n…(文字数上限のため省略)",
  reviewOverallCommentHeading: (author: string): string =>
    `### レビュー全体コメント (@${author})`,
  reviewInlineCommentsHeading: "### ファイル・行単位のインライン指摘",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### 指摘 ${index}: \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `自動手直し回数が上限（${maxIterations}回）を超過しました（今回: ${iteration}回目）。`,
  revisionNoActionableFeedbackReason:
    "変更要求に具体的な指摘が含まれていません。",
  autoRebaseDisabledWaitReason: "自動リベース無効のため Wait へ退避。",
  protectedPathConflictReason: (filePath: string): string =>
    `保護パス（\`${filePath}\`）にコンフリクト。`,
  anthropicAuthMissingReason: "Anthropic 認証未設定。",
  specBlankDecisionDefaultReason:
    "仕様確定にあたり設計判断・要件の確認が必要です。",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **人間の判断が必要です（Status: \`Backlog\`）**: タイトルのみの Issue のため本文は変更せず、Status は **\`Backlog\`** のまま \`${h}\` ラベルを付与しました。\n\n**確認事項**: ${r}\n\n- 初期 Impact: **${imp}** / 初期 Severity: **${sev}**`,
  specBannerDefaultReason: "仕様確定にあたり設計判断が必要です。",
  specHumanDecisionBanner: (_h, r): string =>
    `> ⚠️ **人間による確認を推奨します**: ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **作成者初期メモ**: ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` および \`${t}\` がエラーなしで通る。`,
  defaultTestPlanLine: (t): string =>
    `- \`${t}\` を実行し全テストが pass することを確認します。`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **事前調査中にエラーが発生しました**: Status は **\`Backlog\`** のまま \`${h}\` ラベルを付与しました。`,
  decomposeNeedsDecisionDefault:
    "TaskGroup 要件に設計判断が必要な箇所があり、安全な子 Issue 分割を一意に確定できませんでした。",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\n補足コメントまたは本文を追記のうえ、再度 \`status:taskgroup\`（および \`${ai}\`）ラベルを付与してください。`,
  projectIntegrationBranchNote: (proj, def): string =>
    `統合ブランチ: \`${proj}\`（base: \`${def}\`）— 子 Issue の PR はこのブランチ向けに作成されます。`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **人間対応タスク（Status: \`Backlog\`）**: 保護パス変更またはリスク基準超過を伴うため \`${ai}\` ラベルは付与していません。\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **親 TaskGroup**: #${p}（推奨着手順: Step ${s}/${tot}）\n\n`,
  humanHandledBadge: "👤 人間対応",
  decomposedSubIssuesHeading: "## 分割された子 Issue（Sub-issues）",
  decomposeCriticalPathHeading: "### クリティカルパス",
  decomposeCriticalPathAdvisoryNote:
    "※ 参考表示です。子 Issue の着手順やステータス遷移は強制されません。",
  decomposeCriticalPathLine: (path, steps): string =>
    `${path}（${steps} ステップ）`,
  decomposeDependsOnNote: (refs): string => ` ／ 前提: ${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **TaskGroup タスク分割完了（子 Issue ${cnt} 件を作成）**:\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ タスク ${step}: 対象リポジトリ \`${repo}\` は未登録のため、本リポジトリへフォールバックして起票しました。`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## 概要\n\n${overview}\n\n## 親 Issue\n\n${parentRef}（統合ドキュメントを参照。詳細仕様は本リポジトリの \`write-spec\` で策定します）\n\n## 受け入れ観点メモ\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ 作成済みの子 Issue: ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `TaskGroup タスク分割中にエラーが発生しました${log}。${partial}`,
  releaseDeploySuccessComment:
    "🚀 **Release デプロイ＆疎通ヘルスチェック検証に成功しました**: **`Release`** に到達したため、本 Issue を完了クローズしました。",
  releaseDeployErrorWaitReason: (log): string =>
    `Release デプロイまたは疎通検証で問題が発生しました${log}。`,
  discoveryDefaultFocusAreas: "リポジトリ全体（保護パスを除く）",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `親リポジトリ ${parent} の Issue を操作する権限がないため（${code}）、${child} からの改善 Issue の起票をスキップしました。GitHub App が親リポジトリにインストールされ、\`Issues: Read and write\` 権限があることを確認してください。`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `親リポジトリ ${parent} の \`repositories.children\` に ${child} が未登録のため、改善 Issue の起票をスキップしました。`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `親リポジトリ ${parent} の設定を読めないため、${child} からの改善 Issue の起票をスキップしました。`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: 上限 ${limit} / 現在 ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `親リポジトリ ${parent} への起票数の上限に達したため（${reachedLimitsSummary}）、${child} からの改善 Issue の起票をスキップしました。`,
  noFeedbackBody: "(指摘本文なし)",
  noDiff: "(差分なし)",
  noLinkedIssue: "(関連Issueなし)",
  noLinkedIssueBody: "(関連Issue本文なし)",
  allQualityGatesPassed: "全品質ゲート通過済み",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## 既存 PR #${pr} へのレビュー指摘（Wait からの再開）\n既存 PR のブランチを引き継いでいます。以下のレビュー指摘をすべて反映してください。\n\n${fb}\n\n### 現在の PR 差分\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `自動実装または品質ゲートで問題が発生しました${log}。`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **品質ゲートが失敗しました**。失敗内容（末尾の抜粋）:${truncated ? "\n（出力が長いため末尾のみ表示しています）" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **関門②（PR #${pr} CI 品質検証）に失敗したため \`Wait\` へ移動しました**: 人間の確認・判断をお願いします。${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **AI Review Gate: Auto-Release Eligible（関門② 差分・リスク監査スキップ設定）**\n\nCI 品質検証を通過し PR #${pr} に \`auto-release:eligible\` を付与しました。`,
  gate2SkipAiHardViolationReason:
    "決定論的判定のため AI 判定を省略しました（ハード制約違反により `Wait` が確定）。",
  gate2SkipAiChecksDisabledReason:
    "決定論的判定のため AI 判定を省略しました（`gate2.checkRiskMatrix` / `gate2.checkSpecAlignment` がいずれも無効）。",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `gate2.riskMatrix で \`${impact} × ${severity}\` は不許可です（許可: ${allowedCells}）。`,
  gate2SpecAlignmentDisallowedReason:
    "gate2.checkSpecAlignment で仕様不整合（`spec_aligned: false`）と判定されました。",
  gate3ReasonOk: "Gate 3 の全条件を満たしています。",
  gate3ReasonDisabled: "Gate 3 自動マージは無効です。",
  gate3ReasonMissingAiLabel: "`AI` ラベルがありません。",
  gate3ReasonMissingEligibleLabel:
    "`auto-release:eligible` ラベルがありません。",
  gate3ReasonBlockedLabel: "マージを阻害するラベルが付与されています。",
  gate3ReasonWaitLabel: "`Wait` ラベルが付与されています。",
  gate3ReasonMissingRiskLabels:
    "リスクラベル（Impact / Severity）がありません。",
  gate3ReasonRiskNotAllowed: "リスクマトリクスで許可されていないリスクです。",
  gate3ReasonTooManyFiles: "変更ファイル数が上限を超えています。",
  gate3ReasonTooManyLines: "変更行数が上限を超えています。",
  gate3ReasonProtectedPathChanged: "保護パスが変更されています。",
  gate3ReasonCiNotSuccess: "CI が成功していません。",
  gate3ReasonNotMergeable: "PR がマージ可能な状態ではありません。",
  gate3ReasonDirty: "ベースブランチと競合しています。",
  gate3ReasonUnresolvedReviewComments:
    "未解決のレビューコメントが残っています。",
  gate3ReasonReleaseCandidatePr:
    "リリース候補 PR（feature/tag-* → develop）は人間が判断するため自動マージできません。",
  gate3ReasonParentProjectPr: "親 TaskGroup 統合 PR です。",
  gate3ReasonProjectChildPr:
    "TaskGroup 子 PR（統合ブランチ向け）は自動マージ対象外に設定されています。",
  gate3MergedComment: (pr): string =>
    `✅ **Gate 3: PR #${pr} を自動マージしました。**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3: PR #${pr} は自動マージされませんでした**（${reason}）\n\n人間の Approve とマージを待っています。`,
  reviseHoldWaitReason: (pr, r): string =>
    `PR #${pr} の自動手直しを保留しました: ${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **PR #${pr} のレビュー指摘（Round ${it}/${mx}）を反映して Push しました**: ステータスを \`InReview\` へ戻し再監査を実行します。`,
  reviseErrorWaitReason: (pr, log): string =>
    `PR #${pr} のレビュー手直し中に問題が発生しました${log}。`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `PR #${pr} の自動マージを保留しました: ${r}${log ? `\n${log}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "直接マージに失敗し、自動リベースが無効です。",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: 承認対象コミット(\`${sha}\`)以降に新しいコミットが push されているため自動マージを見送りました。最新コミットを再 Approve してください。`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **PR #${pr} を \`${base}\` 最新コミットへ自動リベースし、品質ゲート＆ガードレール再検証を通過したため自動マージしました**。`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **統合 PR を作成しました**: 全子 Issue が \`Release\` に到達したため、統合 PR ${prRef}（\`${head}\` → \`${base}\`）を作成しました。人間のレビュー・マージ後に本 TaskGroup Issue は自動でクローズされ \`Done\` へ移動します。`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **判断モデルの見積もりに基づきリスクラベルを引き上げました**（${changes}）${detail ? `\n\n${detail}` : ""}`,
};
