import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN,
} from "../core/entities/constants/index.ts";
import {
  DEFAULT_LOCALE,
  enMessages,
  getMessages,
  isSupportedLocale,
  jaMessages,
  resolveLocale,
  SUPPORTED_LOCALES,
} from "../core/entities/i18n/index.ts";
import {
  normalizeConfig,
  normalizeLocale,
} from "./helpers/di-policy-adapters.ts";

const ROOT = resolve(import.meta.dirname, "..");

function collectTsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) return collectTsFiles(fullPath);
    return entry.name.endsWith(".ts") ? [fullPath] : [];
  });
}

describe("core/entities/i18n Locale resolution", () => {
  it("exports supported locales and defaults to ja", () => {
    assert.deepEqual(SUPPORTED_LOCALES, [
      "ja",
      "en",
      "zh-CN",
      "zh-TW",
      "es",
      "fr",
      "de",
      "ko",
      "pt",
    ]);
    assert.equal(DEFAULT_LOCALE, "ja");
    assert.equal(isSupportedLocale("ja"), true);
    assert.equal(isSupportedLocale("en"), true);
    assert.equal(isSupportedLocale("fr"), true);
    assert.equal(isSupportedLocale("it"), false);
  });

  it("prioritizes explicit valid locale over language", () => {
    assert.equal(resolveLocale("en", "Japanese"), "en");
    assert.equal(resolveLocale("ja", "English"), "ja");
    assert.equal(resolveLocale("  EN  ", "Japanese"), "en");
    assert.equal(resolveLocale(" JA ", "English"), "ja");
  });

  it("derives locale from language when explicit locale is omitted", () => {
    for (const lang of [
      "Japanese",
      "japanese",
      "日本語",
      "ja",
      "ja-JP",
      "ja_JP",
    ]) {
      assert.equal(
        resolveLocale(undefined, lang),
        "ja",
        `expected ja for ${lang}`,
      );
    }
    for (const lang of [
      "English",
      "english",
      "en",
      "en-US",
      "en_GB",
      "Italian",
      "Javanese",
    ]) {
      assert.equal(
        resolveLocale(undefined, lang),
        "en",
        `expected en for ${lang}`,
      );
    }
    for (const [lang, expected] of [
      ["French", "fr"],
      ["Spanish", "es"],
      ["Chinese", "zh-CN"],
    ] as const) {
      assert.equal(
        resolveLocale(undefined, lang),
        expected,
        `expected ${expected} for ${lang}`,
      );
    }
  });

  it("falls back to ja when both explicit locale and language are omitted or blank", () => {
    assert.equal(resolveLocale(undefined, undefined), "ja");
    assert.equal(resolveLocale(null, ""), "ja");
    assert.equal(resolveLocale("", "   "), "ja");
  });

  it("ignores invalid explicit locale values and falls back to language derivation", () => {
    for (const invalid of ["it", "xx", "", "   ", 123, true, {}, []]) {
      assert.equal(resolveLocale(invalid, "English"), "en");
      assert.equal(resolveLocale(invalid, "Japanese"), "ja");
      assert.equal(resolveLocale(invalid, undefined), "ja");
    }
  });
});

describe("ConfigLogic locale and default project integration PR title", () => {
  it("normalizes locale in normalizeConfig and normalizeLocale", () => {
    assert.equal(normalizeLocale(undefined, "English"), "en");
    assert.equal(normalizeConfig({}).locale, "ja");
    assert.equal(normalizeConfig({ language: "English" }).locale, "en");
    assert.equal(normalizeConfig({ locale: "en" }).locale, "ja");
    assert.equal(
      normalizeConfig({ language: "Japanese", locale: "en" }).locale,
      "ja",
    );
    assert.equal(
      normalizeConfig({ language: "English", locale: "ja" }).locale,
      "en",
    );
    assert.equal(
      normalizeConfig({ language: "English", locale: "it" }).locale,
      "en",
    );
    assert.equal(
      normalizeConfig({ language: "English", locale: "fr" }).locale,
      "en",
    );
  });

  it("selects localized default projectIntegration.titleTemplate while respecting explicit overrides", () => {
    assert.equal(
      normalizeConfig({}).pullRequest.projectIntegration.titleTemplate,
      DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
    );
    assert.equal(
      normalizeConfig({ language: "English" }).pullRequest.projectIntegration
        .titleTemplate,
      DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN,
    );
    assert.equal(
      normalizeConfig({ language: "Japanese", locale: "en" }).pullRequest
        .projectIntegration.titleTemplate,
      DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
    );

    const customTitle = "Custom Project #{{ISSUE_NUMBER}} Integration";
    assert.equal(
      normalizeConfig({
        language: "en",
        pullRequest: { projectIntegration: { titleTemplate: customTitle } },
      }).pullRequest.projectIntegration.titleTemplate,
      customTitle,
    );
  });
});

describe("MessageCatalog parity and purity", () => {
  it("keeps jaMessages and enMessages keys identical and all values non-empty", () => {
    const jaKeys = Object.keys(jaMessages).sort();
    const enKeys = Object.keys(enMessages).sort();
    assert.ok(jaKeys.length > 0);
    assert.deepEqual(jaKeys, enKeys);

    for (const key of jaKeys as Array<keyof typeof jaMessages>) {
      const jaVal = jaMessages[key];
      const enVal = enMessages[key];
      assert.equal(
        typeof jaVal,
        typeof enVal,
        `type mismatch on ${String(key)}`,
      );
      if (typeof jaVal === "string" && typeof enVal === "string") {
        assert.ok(
          jaVal.trim().length > 0,
          `ja.${String(key)} must not be empty`,
        );
        assert.ok(
          enVal.trim().length > 0,
          `en.${String(key)} must not be empty`,
        );
      } else if (typeof jaVal === "function" && typeof enVal === "function") {
        const sampleArgs = [
          "sample-1",
          "sample-2",
          "sample-3",
          "sample-4",
          "sample-5",
        ];
        const jaOut = (jaVal as (...args: unknown[]) => string)(...sampleArgs);
        const enOut = (enVal as (...args: unknown[]) => string)(...sampleArgs);
        assert.ok(
          jaOut.trim().length > 0,
          `ja.${String(key)}() must not be empty`,
        );
        assert.ok(
          enOut.trim().length > 0,
          `en.${String(key)}() must not be empty`,
        );
      }
    }

    assert.equal(getMessages(), jaMessages);
    assert.equal(getMessages("ja"), jaMessages);
    assert.equal(getMessages("en"), enMessages);
    assert.equal(jaMessages.runLogSuffix(""), "");
    assert.equal(enMessages.runLogSuffix(""), "");
  });

  it("ensures core/entities/i18n/** does not import src/ or Node I/O built-ins", () => {
    const i18nDir = join(ROOT, "core", "entities", "i18n");
    const srcDir = join(ROOT, "src");
    const files = collectTsFiles(i18nDir);
    assert.ok(files.length >= 5);

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      const specs = [
        ...content.matchAll(
          /(?:from|import)\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
        ),
      ]
        .map((m) => (m[1] ?? m[2] ?? "").trim())
        .filter(Boolean);

      for (const spec of specs) {
        assert.doesNotMatch(
          spec,
          /^(?:node:|fs$|path$|child_process$|http$|https$|net$|os$)/,
          `Node I/O import forbidden in ${file}: ${spec}`,
        );
        if (spec.startsWith(".")) {
          assert.equal(
            resolve(dirname(file), spec).startsWith(`${srcDir}/`),
            false,
            `core/entities/i18n -> src forbidden in ${file}: ${spec}`,
          );
        }
      }
    }
  });
});
