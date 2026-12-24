import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { SUPPORTED_LOCALES } from "../core/entities/i18n/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const ROOT = resolve(import.meta.dirname, "..");
const configLogic = createContainer({}).get<IConfigLogic>(DI_TYPES.ConfigLogic);

describe("統合キー language の正規化", () => {
  it("language のロケールコードから locale と自然言語名を導出する", () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ["ja", "ja", "Japanese"],
      ["en", "en", "English"],
      ["zh-CN", "zh-CN", "Simplified Chinese"],
      ["zh-TW", "zh-TW", "Traditional Chinese"],
      ["es", "es", "Spanish"],
      ["fr", "fr", "French"],
      ["de", "de", "German"],
      ["ko", "ko", "Korean"],
      ["pt", "pt", "Portuguese"],
    ];
    for (const [input, locale, language] of cases) {
      const normalized = configLogic.normalizeConfig({ language: input });
      assert.equal(normalized.locale.getValue(), locale, `locale for ${input}`);
      assert.equal(
        normalized.language.getValue(),
        language,
        `language for ${input}`,
      );
    }
  });

  it("別名（大文字小文字・地域付きコード・自然言語名）も正規ロケールへ解決する", () => {
    const zhHant = configLogic.normalizeConfig({ language: " zh_hant " });
    assert.equal(zhHant.locale.getValue(), "zh-TW");
    assert.equal(zhHant.language.getValue(), "Traditional Chinese");
    const ptBr = configLogic.normalizeConfig({ language: "pt-BR" });
    assert.equal(ptBr.locale.getValue(), "pt");
    assert.equal(ptBr.language.getValue(), "Portuguese");
    const nihongo = configLogic.normalizeConfig({ language: "日本語" });
    assert.equal(nihongo.locale.getValue(), "ja");
    assert.equal(nihongo.language.getValue(), "Japanese");
  });

  it("language・locale を省略した場合は Japanese / ja を既定値とする", () => {
    for (const raw of [{}, { language: "" }, { language: "   " }]) {
      const normalized = configLogic.normalizeConfig(raw);
      assert.equal(normalized.language.getValue(), "Japanese");
      assert.equal(normalized.locale.getValue(), "ja");
    }
  });

  it("旧キー locale は無視し、language からの導出のみを使用する", () => {
    const legacyOnly = configLogic.normalizeConfig({
      locale: "en",
    });
    assert.equal(legacyOnly.locale.getValue(), "ja");
    assert.equal(legacyOnly.language.getValue(), "Japanese");
    const legacy = configLogic.normalizeConfig({
      language: "en",
      locale: "ja",
    });
    assert.equal(legacy.locale.getValue(), "en");
    assert.equal(legacy.language.getValue(), "English");
    const invalid = configLogic.normalizeConfig({
      language: "ko",
      locale: "xx-invalid",
    });
    assert.equal(invalid.locale.getValue(), "ko");
    assert.equal(invalid.language.getValue(), "Korean");
  });

  it("自由記述の言語名は原文のまま保持し、表示ロケールは en にする", () => {
    const italian = configLogic.normalizeConfig({ language: "  Italian  " });
    assert.equal(italian.language.getValue(), "Italian");
    assert.equal(italian.locale.getValue(), "en");
    assert.equal(configLogic.normalizeOutputLanguage("Italian"), "Italian");
  });
});

describe("スターター設定と CLAUDE.md の統合キー記載", () => {
  it("スターター設定は language: ja のみを持ち locale キーを持たない", () => {
    const parsed = configLogic.parseConfigJson(
      readFileSync(
        join(
          ROOT,
          "templates",
          "caller-repo",
          "child",
          ".github",
          "toheros.config.json",
        ),
        "utf8",
      ),
      "caller-repo config",
    );
    assert.equal(parsed.language, "ja");
    assert.ok(!("locale" in parsed));
  });

  it("caller-repo の CLAUDE.md が統合キー language と 9 ロケールを説明している", () => {
    const claudeMd = readFileSync(
      join(ROOT, "templates", "caller-repo", "shared", "CLAUDE.md"),
      "utf8",
    );
    assert.ok(claudeMd.includes("統合キー `language`"));
    for (const locale of SUPPORTED_LOCALES) {
      assert.ok(
        claudeMd.includes(`\`${locale}\``),
        `CLAUDE.md should include ${locale}`,
      );
    }
  });
});
