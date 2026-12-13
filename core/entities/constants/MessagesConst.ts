import {
  getMessages as getI18nMessages,
  type MessageCatalog,
} from "../i18n/index.ts";
import {
  DISPLAY_LOCALE_VALUES,
  DisplayLocale,
  type DisplayLocaleValue,
} from "../vo/WorkflowDomainVo.ts";

export type { MessageCatalog };

export const MESSAGES: Readonly<Record<DisplayLocaleValue, MessageCatalog>> =
  Object.freeze(
    Object.fromEntries(
      DISPLAY_LOCALE_VALUES.map((locale) => [locale, getI18nMessages(locale)]),
    ) as Record<DisplayLocaleValue, MessageCatalog>,
  );

export function getMessages(
  locale?: DisplayLocaleValue | DisplayLocale,
): MessageCatalog {
  const code =
    locale instanceof DisplayLocale ? locale.getValue() : (locale ?? "ja");
  return getI18nMessages(code);
}

function resolveLocaleCode(
  locale?: DisplayLocaleValue | DisplayLocale,
): DisplayLocaleValue {
  return locale instanceof DisplayLocale ? locale.getValue() : (locale ?? "ja");
}

/** 実装エージェントが未完了（max turns 等）で終了した際の PR コメント本文を整形する。 */
export function formatAgentExecutionFailureComment(
  block: string,
  truncated: boolean,
  locale?: DisplayLocaleValue | DisplayLocale,
): string {
  if (resolveLocaleCode(locale) === "ja") {
    return `⚠️ **実装エージェントが未完了のまま終了しました**（作業ツリーの変更から PR を作成しました）。エラー詳細:${truncated ? "\n（出力が長いため末尾のみ表示しています）" : ""}\n\n${block}`;
  }
  return `⚠️ **The implementation agent exited before completing** (created PR from the working tree changes). Error details:${truncated ? "\n(Output was long; only the tail is shown.)" : ""}\n\n${block}`;
}

/** 必須の受け入れ条件が未達のまま PR を作成した際の PR コメント本文を整形する。 */
export function formatUnmetAcceptanceComment(
  unmetIndices: readonly number[],
  unmetItems: readonly string[],
  locale?: DisplayLocaleValue | DisplayLocale,
): string {
  const indicesText = `[${unmetIndices.join(", ")}]`;
  const listSection =
    unmetItems.length > 0
      ? `\n\n${unmetItems.map((t) => `- [ ] ${t}`).join("\n")}`
      : "";
  if (resolveLocaleCode(locale) === "ja") {
    return `⚠️ **必須の受け入れ条件が未達のため \`Wait\` へ退避しました**（未達インデックス: \`${indicesText}\`）。人間の確認・追補をお願いします。${listSection}`;
  }
  return `⚠️ **Required acceptance criteria were not met — moved to \`Wait\`** (unmet indices: \`${indicesText}\`). Human review or follow-up is required.${listSection}`;
}
