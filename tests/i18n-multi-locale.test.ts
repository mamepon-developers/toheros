import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { MESSAGES } from "../core/entities/constants/index.ts";
import {
  buildMetaPathWaitMarker,
  enMessages,
  enMetaPathMessages,
  formatAgentConfigDiffToolBlockedWaitReason,
  formatAgentConfigInspectionFailedWaitReason,
  formatBlockedExecutionPathsWaitReason,
  formatDecideStoppedWaitReason,
  formatEmptyThinkDiffWaitReason,
  formatMetaPathDraftWaitReason,
  formatMetaPathNoticeBlock,
  formatMetaPathPushFailedWaitReason,
  formatSecretDetectedWaitReason,
  getMessages,
  getMetaPathMessages,
  isSupportedLocale,
  jaMessages,
  jaMetaPathMessages,
  localeToLanguageName,
  META_PATH_LOCALE_MESSAGES,
  parseLocaleAlias,
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "../core/entities/i18n/index.ts";
import {
  DISPLAY_LOCALE_VALUES,
  DisplayLocale,
} from "../core/entities/vo/index.ts";

const ALIAS_CASES: ReadonlyArray<readonly [string, SupportedLocale]> = [
  ["zh-Hans", "zh-CN"],
  ["zh-SG", "zh-CN"],
  ["zh", "zh-CN"],
  ["zh_cn", "zh-CN"],
  ["Chinese", "zh-CN"],
  ["Simplified Chinese", "zh-CN"],
  ["中文", "zh-CN"],
  ["zh-Hant", "zh-TW"],
  ["zh-HK", "zh-TW"],
  ["zh_TW", "zh-TW"],
  ["Traditional Chinese", "zh-TW"],
  ["繁體中文", "zh-TW"],
  ["Spanish", "es"],
  ["es-MX", "es"],
  ["Español", "es"],
  ["French", "fr"],
  ["fr-CA", "fr"],
  ["German", "de"],
  ["Deutsch", "de"],
  ["Korean", "ko"],
  ["ko-KR", "ko"],
  ["한국어", "ko"],
  ["Portuguese", "pt"],
  ["pt-BR", "pt"],
  ["pt-PT", "pt"],
  ["Japanese", "ja"],
  ["ja-JP", "ja"],
  ["ja_JP", "ja"],
  ["日本語", "ja"],
  ["English", "en"],
  ["en_GB", "en"],
];

describe("9 ロケールの解決と別名の正規化 (#341)", () => {
  it("SUPPORTED_LOCALES と DISPLAY_LOCALE_VALUES が同じ 9 値の集合である", () => {
    const expected = [
      "ja",
      "en",
      "zh-CN",
      "zh-TW",
      "es",
      "fr",
      "de",
      "ko",
      "pt",
    ];
    assert.deepEqual([...SUPPORTED_LOCALES].sort(), [...expected].sort());
    assert.deepEqual([...DISPLAY_LOCALE_VALUES].sort(), [...expected].sort());
  });

  it("isSupportedLocale が 9 値のみを受け付ける", () => {
    assert.equal(isSupportedLocale("fr"), true);
    assert.equal(isSupportedLocale("zh-CN"), true);
    assert.equal(isSupportedLocale("it"), false);
    assert.equal(isSupportedLocale("zh-cn"), false);
    assert.equal(isSupportedLocale(1), false);
  });

  it("別名を明示値・language のどちらで与えても正規ロケールへ解決する", () => {
    for (const [input, expected] of ALIAS_CASES) {
      assert.equal(
        resolveLocale(input, undefined),
        expected,
        `explicit ${input}`,
      );
      assert.equal(
        resolveLocale(undefined, input),
        expected,
        `language ${input}`,
      );
      assert.equal(parseLocaleAlias(input), expected, `alias ${input}`);
    }
  });

  it("既存の判定を維持する", () => {
    assert.equal(resolveLocale(undefined, "Javanese"), "en");
    assert.equal(resolveLocale(undefined, "Italian"), "en");
    assert.equal(resolveLocale(undefined, undefined), "ja");
    assert.equal(resolveLocale("  ", "   "), "ja");
    assert.equal(resolveLocale("  EN  ", "Japanese"), "en");
    assert.equal(resolveLocale("ko", "French"), "ko");
    assert.equal(resolveLocale("it", "German"), "de");
  });

  it("parseLocaleAlias は未知の値で null を返す", () => {
    assert.equal(parseLocaleAlias("Italian"), null);
    assert.equal(parseLocaleAlias("Javanese"), null);
    assert.equal(parseLocaleAlias(""), null);
    assert.equal(parseLocaleAlias(undefined), null);
    assert.equal(parseLocaleAlias("ko"), "ko");
  });

  it("localeToLanguageName が 9 ロケールの自然言語名を返す", () => {
    const expected: Record<SupportedLocale, string> = {
      ja: "Japanese",
      en: "English",
      "zh-CN": "Simplified Chinese",
      "zh-TW": "Traditional Chinese",
      es: "Spanish",
      fr: "French",
      de: "German",
      ko: "Korean",
      pt: "Portuguese",
    };
    for (const locale of SUPPORTED_LOCALES) {
      assert.equal(localeToLanguageName(locale), expected[locale]);
      assert.equal(parseLocaleAlias(localeToLanguageName(locale)), locale);
    }
  });

  it("DisplayLocale.from が 9 値を受け付け、不正値で RangeError を投げる", () => {
    for (const value of DISPLAY_LOCALE_VALUES) {
      const locale = DisplayLocale.from(value);
      assert.equal(locale.getValue(), value);
      assert.equal(DisplayLocale.from(value), locale);
    }
    assert.equal(DisplayLocale.from("ko").getValue(), "ko");
    assert.equal(DisplayLocale.from("en").equals(DisplayLocale.En), true);
    assert.equal(DisplayLocale.from("ja"), DisplayLocale.Ja);
    for (const invalid of ["it", "JA", ""]) {
      assert.throws(() => DisplayLocale.from(invalid), RangeError);
    }
  });

  it("getMessages は未登録ロケールで en カタログへ代替する", () => {
    assert.equal(getMessages("it" as SupportedLocale), enMessages);
    assert.equal(getMessages("ja"), jaMessages);
    assert.equal(getMessages("en"), enMessages);
    assert.equal(getMessages(), jaMessages);
  });

  it("MESSAGES が 9 キーすべてを持ち ja / en は従来のカタログを指す", () => {
    assert.deepEqual(
      Object.keys(MESSAGES).sort(),
      [...DISPLAY_LOCALE_VALUES].sort(),
    );
    assert.equal(MESSAGES.ja, jaMessages);
    assert.equal(MESSAGES.en, enMessages);
  });

  it("MetaPathMessages が 9 ロケールすべての messages 定数を返し未登録ロケールは en へ代替する", () => {
    assert.deepEqual(
      Object.keys(META_PATH_LOCALE_MESSAGES).sort(),
      [...SUPPORTED_LOCALES].sort(),
    );
    assert.equal(getMetaPathMessages(), jaMetaPathMessages);
    assert.equal(getMetaPathMessages("ja"), jaMetaPathMessages);
    assert.equal(getMetaPathMessages("en"), enMetaPathMessages);
    assert.equal(
      getMetaPathMessages("it" as SupportedLocale),
      enMetaPathMessages,
    );

    const marker = buildMetaPathWaitMarker("test-key");
    const renderAll = (locale: SupportedLocale): readonly string[] => [
      formatMetaPathNoticeBlock({
        source: "protectedGlobs",
        entries: ["prompts/implement.md"],
        aiLabel: "ai",
        locale,
      }),
      formatMetaPathDraftWaitReason({
        source: "riskFloors",
        entries: ["core/entities/i18n/MetaPathMessages.ts"],
        pullRequestNumber: 42,
        marker,
        locale,
      }),
      formatBlockedExecutionPathsWaitReason({
        paths: [".github/workflows/ci.yml"],
        marker,
        locale,
      }),
      formatSecretDetectedWaitReason({
        findings: [{ filePath: ".env", kind: "token" }],
        marker,
        locale,
      }),
      formatMetaPathPushFailedWaitReason({
        entries: ["prompts/implement.md"],
        errorDetail: "permission denied",
        marker,
        locale,
      }),
      formatEmptyThinkDiffWaitReason(marker, locale),
      formatDecideStoppedWaitReason("manual confirmation needed", locale),
      formatAgentConfigDiffToolBlockedWaitReason({
        paths: [".claude/settings.json"],
        marker,
        locale,
      }),
      formatAgentConfigInspectionFailedWaitReason({
        errorDetail: "git diff failed",
        marker,
        locale,
      }),
    ];

    const enRendered = renderAll("en");
    for (const locale of SUPPORTED_LOCALES) {
      const catalog = getMetaPathMessages(locale);
      assert.ok(catalog);
      const rendered = renderAll(locale);
      for (let i = 0; i < rendered.length; i++) {
        assert.ok(rendered[i] && rendered[i].trim().length > 0);
        if (locale !== "en") {
          assert.notEqual(
            rendered[i],
            enRendered[i],
            `expected ${locale} formatter #${i} to be localized (differ from en)`,
          );
        }
      }
    }

    assert.deepEqual(renderAll("it" as SupportedLocale), enRendered);
  });

  it("MetaPathMessages.ts 本体に直書きの日本語メッセージが残っておらず messages 配下へ切り出されている", () => {
    const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
    const metaPathFile = join(
      rootDir,
      "core",
      "entities",
      "i18n",
      "MetaPathMessages.ts",
    );
    const source = readFileSync(metaPathFile, "utf8");
    assert.match(source, /from "\.\/messages\/metaPath\.ts"/);
    assert.doesNotMatch(source, /[\u3040-\u30ff\u4e00-\u9faf]/);
  });
});
