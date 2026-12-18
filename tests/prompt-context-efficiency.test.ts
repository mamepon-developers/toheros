import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { renderPrompt } from "./helpers/di-policy-adapters.ts";

const ROOT = join(import.meta.dirname, "..");

describe("Prompt context-efficiency guidance (implementer.md / pr-reviser.md)", () => {
  for (const file of ["implementer.md", "pr-reviser.md"]) {
    it(`prompts/${file} instructs starting from pre-investigated files and avoiding broad repository exploration`, () => {
      const content = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(content.includes("事前調査"), file);
      assert.ok(content.includes("優先して確認"), file);
      assert.ok(content.includes("リポジトリ全体の広範な探索を避け"), file);
    });

    it(`prompts/${file} instructs running targeted single test files during iteration, restraining log output, and full quality gates at final verification`, () => {
      const content = readFileSync(join(ROOT, "prompts", file), "utf8");
      assert.ok(content.includes("テストファイル単体"), file);
      assert.ok(content.includes("必要な範囲だけ出力を参照"), file);
      assert.ok(content.includes("最終確認"), file);
      for (const placeholder of [
        "{{CMD_LINT}}",
        "{{CMD_TYPECHECK}}",
        "{{CMD_BUILD}}",
      ]) {
        assert.ok(
          content.includes(placeholder),
          `${file} missing ${placeholder}`,
        );
      }
    });

    it(`prompts/${file} prohibits full test-suite execution at final verification, limits tests to modified/added single files, and delegates full regression to GitHub Actions CI (#977)`, () => {
      const content = readFileSync(join(ROOT, "prompts", file), "utf8");
      const gateSection =
        content.split("## 必須品質ゲート検証ステップ")[1]?.split(/\n## /)[0] ??
        "";
      assert.ok(gateSection.length > 0, `${file} missing quality gate section`);

      // `4. {{CMD_TEST}}` のような全件テスト実行ステップが存在しないこと
      assert.doesNotMatch(
        content,
        /^\s*\d+\.\s*`?\{\{CMD_TEST\}\}`?\s*$/m,
        `${file} must not list {{CMD_TEST}} as a full-suite execution step`,
      );
      assert.ok(
        gateSection.includes("変更・追加したテストファイル単体"),
        `${file} must restrict final test verification to modified/added single test files`,
      );
      assert.ok(
        gateSection.includes("全件回帰テスト") &&
          gateSection.includes("GitHub Actions CI") &&
          gateSection.includes("test.yml") &&
          gateSection.includes("Gate 3") &&
          gateSection.includes("委譲"),
        `${file} must state that full regression tests are delegated to GitHub Actions CI (test.yml / Gate 3)`,
      );

      // TemplateRenderer で未解決プレースホルダや例外なく描画できること
      const rendered = renderPrompt(file, {
        REPO_CONFIG_JSON: "{}",
        CMD_LINT: "pnpm lint:check",
        CMD_TYPECHECK: "pnpm typecheck",
        CMD_BUILD: "",
        CMD_TEST: "pnpm test",
        OUTPUT_LANGUAGE: "ja",
        ISSUE_NUMBER: 977,
        ISSUE_TITLE: "test title",
        ISSUE_BODY: "body",
        HUMAN_COMMENTS: "",
        REVIEW_FEEDBACK_SECTION: "",
        CHANGED_FILE_BUNDLE: "",
        PR_NUMBER: 984,
        ITERATION: 1,
        MAX_ITERATIONS: 3,
        REVIEW_FEEDBACK_MARKDOWN: "",
        CURRENT_PR_DIFF: "",
      });
      assert.equal(
        rendered.includes("{{"),
        false,
        `${file} rendered prompt must not contain unresolved placeholders`,
      );
    });
  }
});
