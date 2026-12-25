import {
  PROJECT_SYNCED_MARKER,
  SYNC_CHILD_MARKER_PREFIX,
  SYNC_PARENT_MARKER_PREFIX,
} from "../constants/WorkflowDefaultsConst.ts";
import type { VersionBumpVo } from "../vo/index.ts";
import type { SupportedLocale } from "./Locale.ts";
import type { MessageCatalog } from "./MessageCatalog.ts";

export interface SyncLocaleMessages {
  readonly syncedIssuesHeading: string;
  readonly parentIssueHeading: string;
  readonly supplementHeading: string;
  readonly splitPreservationRules: (repositories: readonly string[]) => string;
  readonly emptyChildrenWaitReason: string;
  readonly noImpactedReposWaitReason: (detail?: string) => string;
  readonly needsDecisionWaitReason: (reason?: string) => string;
  readonly unregisteredIgnoredWarning: (repos: readonly string[]) => string;
  readonly syncCompleteComment: (
    newCount: number,
    summary: string,
    list: string,
  ) => string;
  readonly syncErrorWaitReason: (log: string, partial: string) => string;
}

const JA_SYNC: SyncLocaleMessages = {
  syncedIssuesHeading: "## 同期発行された子 Issue（Synced Child Issues）",
  parentIssueHeading: "## 親 Issue",
  supplementHeading: "## 補足",
  splitPreservationRules: (repositories): string =>
    `## 本文の維持ルール（必須）\n影響対象の子リポジトリは ${repositories.join(", ")} です。\n各 \`overview\` は親 Issue 本文を要約・言い換えせず、記述・表現・構成をなるべく維持したまま、そのリポジトリに関係する仕様だけを抜き出して分割してください。`,
  emptyChildrenWaitReason:
    "`repositories.children` が未設定または空のため、`status:sync` による子リポジトリへの Issue 発行対象がありません。\n\n`.github/toheros.config.json` の `repositories.children` を設定したうえで、再度 `status:sync` ラベルを付与してください。",
  noImpactedReposWaitReason: (detail): string =>
    `${detail?.trim() || "親 Issue の要件から影響のある子リポジトリ（`repositories.children`）が 0 件と判定されたため、子 Issue は発行しませんでした。"}\n\n要件や対象子リポジトリを補足したうえで、再度 \`status:sync\` ラベルを付与してください。`,
  needsDecisionWaitReason: (reason): string =>
    `${reason?.trim() || "親 Issue の要件に判断が必要な箇所があり、影響のある子リポジトリを一意に確定できませんでした。"}\n\n補足コメントまたは本文を追記のうえ、再度 \`status:sync\` ラベルを付与してください。`,
  unregisteredIgnoredWarning: (repos): string =>
    `⚠️ \`repositories.children\` に未登録のリポジトリ指定（${repos.map((r) => `\`${r}\``).join(", ")}）は発行対象から除外しました。`,
  syncCompleteComment: (cnt, sum, list): string =>
    `🔄 **Sync 子リポジトリ Issue 発行完了（${cnt} 件を作成）**:\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  syncErrorWaitReason: (log, partial): string =>
    `Sync による子リポジトリ Issue 発行中にエラーが発生しました${log}。${partial}`,
};

const EN_SYNC: SyncLocaleMessages = {
  syncedIssuesHeading: "## Synced Child Issues",
  parentIssueHeading: "## Parent Issue",
  supplementHeading: "## Supplementary Notes",
  splitPreservationRules: (repositories): string =>
    `## Body Preservation Rules (Required)\nImpacted child repositories: ${repositories.join(", ")}.\nFor each \`overview\`, do not summarize or paraphrase the parent Issue body; preserve its wording and structure as much as possible while extracting only the specifications relevant to that repository.`,
  emptyChildrenWaitReason:
    "`repositories.children` is unset or empty, so there are no child repositories to emit issues to for `status:sync`.\n\nPlease configure `repositories.children` in `.github/toheros.config.json` and re-apply the `status:sync` label.",
  noImpactedReposWaitReason: (detail): string =>
    `${detail?.trim() || "No impacted child repositories in `repositories.children` were identified from the parent Issue requirements, so no child issues were created."}\n\nPlease clarify the requirements or target repositories and re-apply the \`status:sync\` label.`,
  needsDecisionWaitReason: (reason): string =>
    `${reason?.trim() || "The parent Issue requirements involve design decisions that prevented uniquely determining the impacted child repositories."}\n\nPlease add details to the Issue body or comments and re-apply the \`status:sync\` label.`,
  unregisteredIgnoredWarning: (repos): string =>
    `⚠️ Ignored repository targets not registered in \`repositories.children\`: ${repos.map((r) => `\`${r}\``).join(", ")}.`,
  syncCompleteComment: (cnt, sum, list): string =>
    `🔄 **Sync Child Repository Issue Emission Complete (created ${cnt} issue(s))**:\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  syncErrorWaitReason: (log, partial): string =>
    `An error occurred during Sync child repository issue emission${log}.${partial}`,
};

export function getSyncMessages(locale: SupportedLocale): SyncLocaleMessages {
  return locale === "ja" ? JA_SYNC : EN_SYNC;
}

export function buildSyncParentMarker(parentRef: string): string {
  return `${SYNC_PARENT_MARKER_PREFIX} ${parentRef.trim().toLowerCase()} -->`;
}

export function buildSyncChildMarker(childRef: string): string {
  return `${SYNC_CHILD_MARKER_PREFIX} ${childRef.trim().toLowerCase()} -->`;
}

export function renderSyncedChildIssueBody(input: {
  readonly parentRef: string;
  readonly overview: string;
  readonly acceptanceCriteria: string;
  readonly msg: MessageCatalog;
  /** 親マーカー直後に挿入する表示ブロック */
  readonly assessmentBlock?: string;
}): string {
  const normalizedRef = input.parentRef.trim().toLowerCase();
  const requirementBody = input.msg.decomposeChildRepositoryRequirementBody(
    normalizedRef,
    input.overview,
    input.acceptanceCriteria,
  );
  const block = input.assessmentBlock ? `${input.assessmentBlock}\n\n` : "";
  return `${buildSyncParentMarker(normalizedRef)}\n${block}${requirementBody}`;
}

/** 行全体を占める `<!-- ai-* -->` 自動化マーカー（親の状態メタデータ）を除去する。 */
export function stripAutomationMarkers(text: string): string {
  return text
    .replace(
      /^[ \t]*<!--\s*ai-[a-z0-9-]+(?::.*?)?\s*-->[ \t]*(?:\r?\n|$)/gm,
      "",
    )
    .trim();
}

/** 親本文を再要約せずにそのまま引き継ぐ子 Issue 本文を生成する。 */
export function renderVerbatimSyncedChildIssueBody(input: {
  readonly parentRef: string;
  readonly parentBody: string;
  readonly syncMsg: SyncLocaleMessages;
  readonly assessmentBlock?: string;
}): string {
  const ref = input.parentRef.trim().toLowerCase();
  return [
    buildSyncParentMarker(ref),
    input.assessmentBlock ?? "",
    stripAutomationMarkers(stripProjectSyncedSection(input.parentBody)),
    `${input.syncMsg.parentIssueHeading}\n\n${ref}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** 人間コメントを整理した「補足」セクションを追記する。空の場合は本文を変えない。 */
export function appendSyncSupplement(
  body: string,
  supplement: string,
  syncMsg: SyncLocaleMessages,
): string {
  const text = stripAutomationMarkers(supplement);
  return text ? `${body}\n\n${syncMsg.supplementHeading}\n\n${text}` : body;
}

export function stripProjectSyncedSection(body: string): string {
  const raw = String(body ?? "");
  const markerIdx = raw.indexOf(PROJECT_SYNCED_MARKER);
  if (markerIdx < 0) return raw.trim();
  const before = raw
    .slice(0, markerIdx)
    .replace(/\n*---\s*\n*$/, "")
    .trim();
  return before;
}

export function buildSyncedParentSection(input: {
  readonly parentBump: VersionBumpVo | null;
  readonly summary: string;
  readonly lines: readonly string[];
  readonly syncMsg: SyncLocaleMessages;
}): string {
  const { parentBump, summary, lines, syncMsg } = input;
  return [
    PROJECT_SYNCED_MARKER,
    syncMsg.syncedIssuesHeading,
    `**Version impact (SemVer)**: \`${parentBump?.toLabel() ?? "-"}\`\n`,
    summary ? `${summary}\n` : "",
    ...lines,
  ]
    .filter(Boolean)
    .join("\n");
}
