import { DEFAULT_LOCALE, type SupportedLocale } from "../Locale.ts";
import type { MetaPathMessageCatalog } from "../MessageCatalog.ts";
import { deMetaPathMessages } from "./de.ts";
import { enMetaPathMessages } from "./en.ts";
import { esMetaPathMessages } from "./es.ts";
import { frMetaPathMessages } from "./fr.ts";
import { jaMetaPathMessages } from "./ja.ts";
import { koMetaPathMessages } from "./ko.ts";
import { ptMetaPathMessages } from "./pt.ts";
import { zhCNMetaPathMessages } from "./zh-CN.ts";
import { zhTWMetaPathMessages } from "./zh-TW.ts";

export const META_PATH_LOCALE_MESSAGES: Partial<
  Record<SupportedLocale, MetaPathMessageCatalog>
> = {
  ja: jaMetaPathMessages,
  en: enMetaPathMessages,
  "zh-CN": zhCNMetaPathMessages,
  "zh-TW": zhTWMetaPathMessages,
  es: esMetaPathMessages,
  fr: frMetaPathMessages,
  de: deMetaPathMessages,
  ko: koMetaPathMessages,
  pt: ptMetaPathMessages,
};

export function getMetaPathMessages(
  locale: SupportedLocale = DEFAULT_LOCALE,
): MetaPathMessageCatalog {
  return META_PATH_LOCALE_MESSAGES[locale] ?? enMetaPathMessages;
}

export {
  deMetaPathMessages,
  enMetaPathMessages,
  esMetaPathMessages,
  frMetaPathMessages,
  jaMetaPathMessages,
  koMetaPathMessages,
  ptMetaPathMessages,
  zhCNMetaPathMessages,
  zhTWMetaPathMessages,
};
