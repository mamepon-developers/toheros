import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { SemVerVo, VersionBumpVo } from "../core/entities/vo/index.ts";

const ROOT = join(import.meta.dirname, "..");

const VERSION_BUMP_PROMPTS = [
  "prompts/spec-writer.md",
  "prompts/project-decomposer.md",
  "prompts/review-judge.md",
] as const;

const REQUIRED_LABELS = [
  "version:patch",
  "version:minor",
  "version:major",
] as const;

const REQUIRED_UPDATE_FORMULAS = [
  "x.y.(z+1)",
  "x.(y+1).0",
  "(x+1).0.0",
] as const;

const REQUIRED_CRITERIA_KEYWORDS = [
  // patch
  "後方互換のある非破壊的変更",
  "バグ修正",
  "内部リファクタリング",
  "ドキュメント、テスト、文言のみの変更",
  // minor
  "後方互換のある機能追加",
  "サービス内部の非互換変更",
  "公開仕様（設定項目・出力）の後方互換な追加",
  "内部 IF / DTO のシグネチャ変更",
  // major
  "サービス外部での破壊的変更",
  "公開 API（エンドポイント等）や外部契約の削除・非互換変更",
  "利用者の設定キーや出力形式の削除・意味変更",
] as const;

describe("version_bump プロンプト定義と SemVer 3区分基準 (#920)", () => {
  for (const promptPath of VERSION_BUMP_PROMPTS) {
    it(`${promptPath} が version:* ラベルと SemVer 更新式（x.y.(z+1) / x.(y+1).0 / (x+1).0.0）を含む`, () => {
      const content = readFileSync(join(ROOT, promptPath), "utf8");
      for (const label of REQUIRED_LABELS) {
        assert.ok(
          content.includes(`\`${label}\``),
          `${promptPath} に ${label} が記載されていません`,
        );
      }
      for (const formula of REQUIRED_UPDATE_FORMULAS) {
        assert.ok(
          content.includes(`\`${formula}\``),
          `${promptPath} に更新式 ${formula} が記載されていません`,
        );
      }
    });

    it(`${promptPath} が 3区分の判定基準・厳密参照ルール・minor フォールバック・出力 JSON スキーマを維持している`, () => {
      const content = readFileSync(join(ROOT, promptPath), "utf8");
      for (const keyword of REQUIRED_CRITERIA_KEYWORDS) {
        assert.ok(
          content.includes(keyword),
          `${promptPath} に判定基準「${keyword}」が記載されていません`,
        );
      }
      assert.ok(
        content.includes("厳密に参照"),
        `${promptPath} に定義を厳密に参照する旨が記載されていません`,
      );
      assert.match(
        content,
        /迷う場合.*省略.*不正値.*`minor`/,
        `${promptPath} に迷う場合・省略・不正値は minor 扱いである旨が記載されていません`,
      );
      assert.ok(
        content.includes('"version_bump": "patch | minor | major"'),
        `${promptPath} の出力 JSON スキーマが変更されています`,
      );
    });
  }

  it("templates/caller-repo/CLAUDE.md が SemVer 3区分ラベルと更新式を含み整合している", () => {
    const content = readFileSync(
      join(ROOT, "templates/caller-repo/shared/CLAUDE.md"),
      "utf8",
    );
    for (const label of REQUIRED_LABELS) {
      assert.ok(content.includes(`\`${label}\``), `${label} が未記載`);
    }
    for (const formula of REQUIRED_UPDATE_FORMULAS) {
      assert.ok(content.includes(`\`${formula}\``), `${formula} が未記載`);
    }
  });

  it("SemVerVo / VersionBumpVo が現行 1.0.0 の更新式および minor フォールバックと一致する", () => {
    const base = new SemVerVo("1.0.0");
    assert.equal(base.bump(new VersionBumpVo("patch")).toString(), "1.0.1");
    assert.equal(base.bump(new VersionBumpVo("minor")).toString(), "1.1.0");
    assert.equal(base.bump(new VersionBumpVo("major")).toString(), "2.0.0");
    assert.equal(VersionBumpVo.fromValue(undefined).getValue(), "minor");
    assert.equal(VersionBumpVo.fromValue("invalid").getValue(), "minor");
  });
});
