import { LABEL_DISCUSSION } from "../constants/LabelsConst.ts";
import {
  HUMAN_DECISION_COMMENT_MARKER,
  META_PATH_NOTICE_END_MARKER,
  META_PATH_NOTICE_START_MARKER,
  META_PATH_WAIT_MARKER_PREFIX,
} from "../constants/WorkflowDefaultsConst.ts";
import type { ClientIssueCommentDto } from "../dto/ClientDto.ts";
import { DEFAULT_LOCALE, type SupportedLocale } from "./Locale.ts";

export type MetaPathViolationSource = "protectedGlobs" | "riskFloors";

export function buildMetaPathWaitMarker(key: string): string {
  const safe = key.replace(/-->/g, "").replace(/\s+/g, " ").trim();
  return `${META_PATH_WAIT_MARKER_PREFIX}${safe} -->`;
}

/**
 * 直近の Wait コメント以降に人間（非システム）コメントが無く、同一マーカーの Wait コメントが
 * 既に存在する場合は重複投稿を防ぐため true を返す。
 */
export function hasActiveDuplicateWaitMarker(
  comments: readonly ClientIssueCommentDto[] | undefined,
  marker: string,
): boolean {
  if (!comments || comments.length === 0 || !marker) return false;
  for (let i = comments.length - 1; i >= 0; i--) {
    const body = (comments[i]?.body?.getValue() ?? "").trim();
    if (!body) continue;
    if (body.includes(marker)) return true;
    const isSystemWait =
      body.includes(HUMAN_DECISION_COMMENT_MARKER) ||
      body.startsWith("⏸️") ||
      body.startsWith("⚠️") ||
      body.startsWith("🛑");
    if (!isSystemWait) return false;
  }
  return false;
}

export function formatMetaPathNoticeBlock(input: {
  readonly source: MetaPathViolationSource;
  readonly entries: readonly string[];
  readonly aiLabel: string;
  readonly locale?: SupportedLocale;
}): string {
  const isJa = (input.locale ?? DEFAULT_LOCALE) === "ja",
    ruleLabel =
      input.source === "protectedGlobs"
        ? "`guardrails.protectedGlobs`"
        : "`guardrails.riskFloors`",
    list = input.entries.map((e) => `- ${e}`).join("\n");
  const content = isJa
    ? [
        "### ⚠️ Meta Path 変更の検出（人間レビュー待ち）",
        "",
        `${ruleLabel} に一致する変更が検出されたため、本 Pull Request を **Draft** とし、\`${LABEL_DISCUSSION}\` ラベルを付与して \`${input.aiLabel}\` ラベルを外しました。人間の承認・レビュー完了まで自動マージや自動処理は行われません。`,
        "",
        "**該当パス・違反内容**:",
        list,
      ].join("\n")
    : [
        "### ⚠️ Meta Path Changes Detected (Awaiting Human Review)",
        "",
        `Changes matching ${ruleLabel} were detected. This Pull Request has been kept as **Draft** with the \`${LABEL_DISCUSSION}\` label attached and the \`${input.aiLabel}\` label removed. Automated merge and processing remain paused until human review and approval.`,
        "",
        "**Matched Paths & Violation Details**:",
        list,
      ].join("\n");
  return `${META_PATH_NOTICE_START_MARKER}\n${content}\n${META_PATH_NOTICE_END_MARKER}`;
}

export function upsertMetaPathNoticeInBody(
  body: string,
  noticeBlock: string,
): string {
  const cur = String(body ?? ""),
    s = cur.indexOf(META_PATH_NOTICE_START_MARKER),
    e = cur.indexOf(META_PATH_NOTICE_END_MARKER);
  if (s !== -1 && e !== -1 && e > s) {
    const before = cur.slice(0, s).trimEnd(),
      after = cur.slice(e + META_PATH_NOTICE_END_MARKER.length).trimStart();
    return [before, noticeBlock, after].filter(Boolean).join("\n\n");
  }
  const trimmed = cur.trimEnd();
  return trimmed ? `${trimmed}\n\n${noticeBlock}` : noticeBlock;
}

export function formatMetaPathDraftWaitReason(input: {
  readonly source: MetaPathViolationSource;
  readonly entries: readonly string[];
  readonly pullRequestNumber: number;
  readonly marker: string;
  readonly detail?: string;
  readonly locale?: SupportedLocale;
}): string {
  const isJa = (input.locale ?? DEFAULT_LOCALE) === "ja",
    ruleLabel =
      input.source === "protectedGlobs"
        ? "`guardrails.protectedGlobs`"
        : "`guardrails.riskFloors`",
    list = input.entries.map((e) => `- ${e}`).join("\n"),
    head = isJa
      ? `Gate 2 の meta path（${ruleLabel}）変更を検出したため、Draft PR #${input.pullRequestNumber} を作成（または変換）して \`Wait\` に移行しました。Issue と PR に \`${LABEL_DISCUSSION}\` ラベルを付与し、人間の確認が完了するまで自動処理を停止しています。`
      : `Detected meta path (${ruleLabel}) changes in Gate 2; opened/converted Draft PR #${input.pullRequestNumber}, attached \`${LABEL_DISCUSSION}\`, and moved to \`Wait\`.`;
  return [
    input.marker,
    head,
    isJa ? `**該当パス**:\n${list}` : `**Matched paths**:\n${list}`,
    ...(input.detail ? [input.detail] : []),
  ].join("\n\n");
}

export function formatBlockedExecutionPathsWaitReason(input: {
  readonly paths: readonly string[];
  readonly marker: string;
  readonly locale?: SupportedLocale;
}): string {
  const isJa = (input.locale ?? DEFAULT_LOCALE) === "ja",
    list = input.paths.map((p) => `- \`${p}\``).join("\n"),
    msg = isJa
      ? "CI やビルドの実行内容を定義する保護パス（実行定義ファイル）の変更が含まれているため、ブランチへの push および Pull Request の作成を行わず `Wait` に移行しました。"
      : "Skipped branch push and Pull Request creation because changes include CI/build execution definition files; moved to `Wait`.";
  return `${input.marker}\n\n${msg}\n\n${list}`;
}

export function formatSecretDetectedWaitReason(input: {
  readonly findings: ReadonlyArray<{
    readonly filePath: string;
    readonly kind: string;
  }>;
  readonly marker: string;
  readonly locale?: SupportedLocale;
}): string {
  const isJa = (input.locale ?? DEFAULT_LOCALE) === "ja",
    list = input.findings
      .map((f) => `- \`${f.filePath}\` (${f.kind})`)
      .join("\n"),
    msg = isJa
      ? "追加行に秘密情報（秘密鍵ヘッダーまたはトークン形式）の混入が検出されたため、ブランチへの push および Pull Request の作成を行わず `Wait` に移行しました（検出値そのものは記載していません）。"
      : "Skipped branch push and Pull Request creation because potential secret material (private key header or token pattern) was detected in added lines (values omitted).";
  return `${input.marker}\n\n${msg}\n\n${list}`;
}

export function formatMetaPathPushFailedWaitReason(input: {
  readonly entries: readonly string[];
  readonly errorDetail: string;
  readonly marker: string;
  readonly locale?: SupportedLocale;
}): string {
  const isJa = (input.locale ?? DEFAULT_LOCALE) === "ja",
    list = input.entries.map((e) => `- ${e}`).join("\n"),
    msg = isJa
      ? "meta path を含むブランチの push に失敗したため（権限不足またはブランチ保護等）、Pull Request を作成せず `Wait` に移行しました。"
      : "Failed to push branch containing meta path changes (insufficient token permissions or branch protection); skipped Pull Request creation and moved to `Wait`.";
  return `${input.marker}\n\n${msg}\n\n${list}\n\n\`${input.errorDetail}\``;
}

export function formatEmptyThinkDiffWaitReason(
  marker: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const msg =
    locale === "ja"
      ? "Think ステージまで実行しましたが生成された差分が空のため、Pull Request を作成せず `Wait` に移行しました。"
      : "Reached the Think stage, but no code changes (empty diff) were produced; skipped Pull Request creation and moved to `Wait`.";
  return `${marker}\n\n${msg}`;
}

export function formatDecideStoppedWaitReason(
  reason: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const header =
    locale === "ja"
      ? "**Decide ステージで停止しました**（後続の実装および Pull Request 作成は行っていません）。"
      : "**Stopped at the Decide stage** (subsequent implementation and Pull Request creation were skipped).";
  const trimmed = reason.trim();
  return trimmed ? `${header}\n\n${trimmed}` : header;
}

export const AGENT_CONFIG_TOOL_GUARD_KEY_PREFIX = "agent-config-tool-guard:";

export function buildAgentConfigToolGuardMarker(detailKey: string): string {
  return buildMetaPathWaitMarker(
    `${AGENT_CONFIG_TOOL_GUARD_KEY_PREFIX}${detailKey}`,
  );
}

export function isAgentConfigToolGuardReason(
  text: string | null | undefined,
): boolean {
  return String(text ?? "").includes(
    `${META_PATH_WAIT_MARKER_PREFIX}${AGENT_CONFIG_TOOL_GUARD_KEY_PREFIX}`,
  );
}

export function formatAgentConfigDiffToolBlockedWaitReason(input: {
  readonly paths: readonly string[];
  readonly marker?: string;
  readonly locale?: SupportedLocale;
}): string {
  const isJa = (input.locale ?? DEFAULT_LOCALE) === "ja",
    marker =
      input.marker ??
      buildAgentConfigToolGuardMarker(`diff:${input.paths.join(",")}`),
    list = input.paths.map((p) => `- \`${p}\``).join("\n"),
    msg = isJa
      ? "ベースブランチとの間または作業ツリーに Claude Code の実行設定・指示ファイル（`.claude/**`・`CLAUDE.md`・`.mcp.json`）の差分が検出されたため、hooks 実行や指示注入を防ぐためツール付きの AI 実行を行わず `Wait` に移行しました。"
      : "Detected differences in Claude Code configuration or instruction files (`.claude/**`, `CLAUDE.md`, `.mcp.json`) against the base branch or in the working tree; skipped tool-enabled AI execution to prevent hook execution or prompt injection and moved to `Wait`.";
  return `${marker}\n\n${msg}\n\n${list}`;
}

export function formatAgentConfigInspectionFailedWaitReason(input: {
  readonly errorDetail?: string | null;
  readonly marker?: string;
  readonly locale?: SupportedLocale;
}): string {
  const isJa = (input.locale ?? DEFAULT_LOCALE) === "ja",
    marker =
      input.marker ?? buildAgentConfigToolGuardMarker("inspection-failed"),
    detail = String(input.errorDetail ?? "")
      .replace(/`/g, "'")
      .trim()
      .slice(0, 300),
    msg = isJa
      ? "ベースブランチとの間で Claude Code の実行設定・指示ファイル（`.claude/**`・`CLAUDE.md`・`.mcp.json`）の差分を判定できなかったため、安全側に倒してツール付きの AI 実行を行わず `Wait` に移行しました。"
      : "Could not verify differences in Claude Code configuration or instruction files (`.claude/**`, `CLAUDE.md`, `.mcp.json`) against the base branch; skipped tool-enabled AI execution (fail-closed) and moved to `Wait`.";
  return detail
    ? `${marker}\n\n${msg}\n\n\`${detail}\``
    : `${marker}\n\n${msg}`;
}
