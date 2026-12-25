import {
  type DecisionItemsText,
  getDecisionItemsText,
  renderDecisionComment,
  renderDecisionItems,
  renderUnifiedHumanDecisionComment,
} from "./DecisionItemsRenderer.ts";
import {
  DEFAULT_LOCALE,
  isSupportedLocale,
  localeToLanguageName,
  parseLocaleAlias,
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "./Locale.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "./MessageCatalog.ts";
import {
  AGENT_CONFIG_TOOL_GUARD_KEY_PREFIX,
  buildAgentConfigToolGuardMarker,
  buildMetaPathWaitMarker,
  formatAgentConfigDiffToolBlockedWaitReason,
  formatAgentConfigInspectionFailedWaitReason,
  formatBlockedExecutionPathsWaitReason,
  formatDecideStoppedWaitReason,
  formatEmptyThinkDiffWaitReason,
  formatMetaPathDraftWaitReason,
  formatMetaPathNoticeBlock,
  formatMetaPathPushFailedWaitReason,
  formatSecretDetectedWaitReason,
  hasActiveDuplicateWaitMarker,
  isAgentConfigToolGuardReason,
  META_PATH_RULE_LABELS,
  type MetaPathViolationSource,
  upsertMetaPathNoticeInBody,
} from "./MetaPathMessages.ts";
import { deMessages } from "./messages/de.ts";
import { enMessages } from "./messages/en.ts";
import { esMessages } from "./messages/es.ts";
import { frMessages } from "./messages/fr.ts";
import { jaMessages } from "./messages/ja.ts";
import { koMessages } from "./messages/ko.ts";
import {
  deMetaPathMessages,
  enMetaPathMessages,
  esMetaPathMessages,
  frMetaPathMessages,
  getMetaPathMessages,
  jaMetaPathMessages,
  koMetaPathMessages,
  META_PATH_LOCALE_MESSAGES,
  ptMetaPathMessages,
  zhCNMetaPathMessages,
  zhTWMetaPathMessages,
} from "./messages/metaPath.ts";
import { ptMessages } from "./messages/pt.ts";
import { zhCNMessages } from "./messages/zh-CN.ts";
import { zhTWMessages } from "./messages/zh-TW.ts";
import {
  getParentSplitMessages,
  type ParentSplitLocaleMessages,
} from "./ParentSplitMessages.ts";
import { SECTION_HEADINGS, type SectionHeadingSet } from "./SectionHeadings.ts";
import { renderSyncAssessmentBlock } from "./SyncAssessmentMessages.ts";
import {
  appendSyncSupplement,
  buildSyncChildMarker,
  buildSyncedParentSection,
  buildSyncParentMarker,
  getSyncMessages,
  renderSyncedChildIssueBody,
  renderVerbatimSyncedChildIssueBody,
  type SyncLocaleMessages,
  stripProjectSyncedSection,
} from "./SyncMessages.ts";

export {
  AGENT_CONFIG_TOOL_GUARD_KEY_PREFIX,
  appendSyncSupplement,
  buildAgentConfigToolGuardMarker,
  buildMetaPathWaitMarker,
  buildSyncChildMarker,
  buildSyncedParentSection,
  buildSyncParentMarker,
  DEFAULT_LOCALE,
  type DecisionItemsText,
  deMessages,
  deMetaPathMessages,
  enMessages,
  enMetaPathMessages,
  esMessages,
  esMetaPathMessages,
  formatAgentConfigDiffToolBlockedWaitReason,
  formatAgentConfigInspectionFailedWaitReason,
  formatBlockedExecutionPathsWaitReason,
  formatDecideStoppedWaitReason,
  formatEmptyThinkDiffWaitReason,
  formatMetaPathDraftWaitReason,
  formatMetaPathNoticeBlock,
  formatMetaPathPushFailedWaitReason,
  formatSecretDetectedWaitReason,
  frMessages,
  frMetaPathMessages,
  getDecisionItemsText,
  getMetaPathMessages,
  getParentSplitMessages,
  getSyncMessages,
  hasActiveDuplicateWaitMarker,
  isAgentConfigToolGuardReason,
  isSupportedLocale,
  jaMessages,
  jaMetaPathMessages,
  koMessages,
  koMetaPathMessages,
  localeToLanguageName,
  META_PATH_LOCALE_MESSAGES,
  META_PATH_RULE_LABELS,
  type MessageCatalog,
  type MetaPathMessageCatalog,
  type MetaPathViolationSource,
  type ParentSplitLocaleMessages,
  parseLocaleAlias,
  ptMessages,
  ptMetaPathMessages,
  renderDecisionComment,
  renderDecisionItems,
  renderSyncAssessmentBlock,
  renderSyncedChildIssueBody,
  renderUnifiedHumanDecisionComment,
  renderVerbatimSyncedChildIssueBody,
  resolveLocale,
  SECTION_HEADINGS,
  type SectionHeadingSet,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  type SyncLocaleMessages,
  stripProjectSyncedSection,
  upsertMetaPathNoticeInBody,
  zhCNMessages,
  zhCNMetaPathMessages,
  zhTWMessages,
  zhTWMetaPathMessages,
};

/** カタログ登録済みのロケール。未登録のロケールは `en` へ代替する。 */
const LOCALE_CATALOGS: Partial<Record<SupportedLocale, MessageCatalog>> = {
  ja: jaMessages,
  en: enMessages,
  "zh-CN": zhCNMessages,
  "zh-TW": zhTWMessages,
  es: esMessages,
  fr: frMessages,
  de: deMessages,
  ko: koMessages,
  pt: ptMessages,
};

export function getMessages(
  locale: SupportedLocale = DEFAULT_LOCALE,
): MessageCatalog {
  return LOCALE_CATALOGS[locale] ?? enMessages;
}
