import { LABEL_DISCUSSION } from "../constants/LabelsConst.ts";
import {
  HUMAN_DECISION_COMMENT_MARKER,
  META_PATH_NOTICE_END_MARKER,
  META_PATH_NOTICE_START_MARKER,
  META_PATH_WAIT_MARKER_PREFIX,
} from "../constants/WorkflowDefaultsConst.ts";
import type { ClientIssueCommentDto } from "../dto/ClientDto.ts";
import { DEFAULT_LOCALE, type SupportedLocale } from "./Locale.ts";
import { getMetaPathMessages } from "./messages/metaPath.ts";

export type MetaPathViolationSource = "protectedGlobs" | "riskFloors";

export const META_PATH_RULE_LABELS: Readonly<
  Record<MetaPathViolationSource, string>
> = {
  protectedGlobs: "`guardrails.protectedGlobs`",
  riskFloors: "`guardrails.riskFloors`",
};

export const AGENT_CONFIG_TOOL_GUARD_KEY_PREFIX = "agent-config-tool-guard:";

const AGENT_CONFIG_DIFF_MARKER_KEY_PREFIX = "diff:";
const AGENT_CONFIG_INSPECTION_FAILED_MARKER_KEY = "inspection-failed";
const MAX_AGENT_CONFIG_ERROR_DETAIL_CHARS = 300;
const HTML_COMMENT_CLOSE_SUFFIX = " -->";
const MARKDOWN_LIST_BULLET_PREFIX = "- ";
const SYSTEM_WAIT_EMOJI_PREFIXES = ["⏸️", "⚠️", "🛑"] as const;

export function buildMetaPathWaitMarker(key: string): string {
  const safe = key.replace(/-->/g, "").replace(/\s+/g, " ").trim();
  return `${META_PATH_WAIT_MARKER_PREFIX}${safe}${HTML_COMMENT_CLOSE_SUFFIX}`;
}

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
      SYSTEM_WAIT_EMOJI_PREFIXES.some((prefix) => body.startsWith(prefix));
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
  const msgs = getMetaPathMessages(input.locale ?? DEFAULT_LOCALE),
    ruleLabel = META_PATH_RULE_LABELS[input.source],
    list = input.entries
      .map((e) => `${MARKDOWN_LIST_BULLET_PREFIX}${e}`)
      .join("\n"),
    content = [
      msgs.metaPathNoticeHeading,
      "",
      msgs.metaPathNoticeBody(ruleLabel, LABEL_DISCUSSION, input.aiLabel),
      "",
      msgs.metaPathNoticePathsHeading,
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
  const msgs = getMetaPathMessages(input.locale ?? DEFAULT_LOCALE),
    ruleLabel = META_PATH_RULE_LABELS[input.source],
    list = input.entries
      .map((e) => `${MARKDOWN_LIST_BULLET_PREFIX}${e}`)
      .join("\n"),
    head = msgs.metaPathDraftWaitIntro(
      ruleLabel,
      input.pullRequestNumber,
      LABEL_DISCUSSION,
    );
  return [
    input.marker,
    head,
    `${msgs.metaPathMatchedPathsHeading}\n${list}`,
    ...(input.detail ? [input.detail] : []),
  ].join("\n\n");
}

export function formatBlockedExecutionPathsWaitReason(input: {
  readonly paths: readonly string[];
  readonly marker: string;
  readonly locale?: SupportedLocale;
}): string {
  const msgs = getMetaPathMessages(input.locale ?? DEFAULT_LOCALE),
    list = input.paths
      .map((p) => `${MARKDOWN_LIST_BULLET_PREFIX}\`${p}\``)
      .join("\n");
  return `${input.marker}\n\n${msgs.metaPathBlockedExecutionPathsReason}\n\n${list}`;
}

export function formatSecretDetectedWaitReason(input: {
  readonly findings: ReadonlyArray<{
    readonly filePath: string;
    readonly kind: string;
  }>;
  readonly marker: string;
  readonly locale?: SupportedLocale;
}): string {
  const msgs = getMetaPathMessages(input.locale ?? DEFAULT_LOCALE),
    list = input.findings
      .map((f) => `${MARKDOWN_LIST_BULLET_PREFIX}\`${f.filePath}\` (${f.kind})`)
      .join("\n");
  return `${input.marker}\n\n${msgs.metaPathSecretDetectedReason}\n\n${list}`;
}

export function formatMetaPathPushFailedWaitReason(input: {
  readonly entries: readonly string[];
  readonly errorDetail: string;
  readonly marker: string;
  readonly locale?: SupportedLocale;
}): string {
  const msgs = getMetaPathMessages(input.locale ?? DEFAULT_LOCALE),
    list = input.entries
      .map((e) => `${MARKDOWN_LIST_BULLET_PREFIX}${e}`)
      .join("\n");
  return `${input.marker}\n\n${msgs.metaPathPushFailedReason}\n\n${list}\n\n\`${input.errorDetail}\``;
}

export function formatEmptyThinkDiffWaitReason(
  marker: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const msgs = getMetaPathMessages(locale);
  return `${marker}\n\n${msgs.metaPathEmptyThinkDiffReason}`;
}

export function formatDecideStoppedWaitReason(
  reason: string,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const header = getMetaPathMessages(locale).metaPathDecideStoppedHeader,
    trimmed = reason.trim();
  return trimmed ? `${header}\n\n${trimmed}` : header;
}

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
  const msgs = getMetaPathMessages(input.locale ?? DEFAULT_LOCALE),
    marker =
      input.marker ??
      buildAgentConfigToolGuardMarker(
        `${AGENT_CONFIG_DIFF_MARKER_KEY_PREFIX}${input.paths.join(",")}`,
      ),
    list = input.paths
      .map((p) => `${MARKDOWN_LIST_BULLET_PREFIX}\`${p}\``)
      .join("\n");
  return `${marker}\n\n${msgs.agentConfigDiffToolBlockedReason}\n\n${list}`;
}

export function formatAgentConfigInspectionFailedWaitReason(input: {
  readonly errorDetail?: string | null;
  readonly marker?: string;
  readonly locale?: SupportedLocale;
}): string {
  const msgs = getMetaPathMessages(input.locale ?? DEFAULT_LOCALE),
    marker =
      input.marker ??
      buildAgentConfigToolGuardMarker(
        AGENT_CONFIG_INSPECTION_FAILED_MARKER_KEY,
      ),
    detail = String(input.errorDetail ?? "")
      .replace(/`/g, "'")
      .trim()
      .slice(0, MAX_AGENT_CONFIG_ERROR_DETAIL_CHARS);
  return detail
    ? `${marker}\n\n${msgs.agentConfigInspectionFailedReason}\n\n\`${detail}\``
    : `${marker}\n\n${msgs.agentConfigInspectionFailedReason}`;
}
