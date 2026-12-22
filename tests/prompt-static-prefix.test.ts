import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { renderPrompt } from "./helpers/di-policy-adapters.ts";

const ROOT = join(import.meta.dirname, "..");
const PROMPTS_DIR = join(ROOT, "prompts");

type PromptStaticPrefixSpec = {
  /** リポジトリ設定由来で同一リポジトリ内の連続実行で固定となるプレフィックス側のプレースホルダー */
  readonly staticPlaceholders: readonly string[];
  /** 動的ブロック側（末尾）にのみ出現すべき Issue / PR / 実行単位のプレースホルダー */
  readonly dynamicPlaceholders: readonly string[];
  /** 動的ブロックより前（静的プレフィックス内）に出現すべき固定セクション見出し・スキーマ断片 */
  readonly staticAnchors: readonly string[];
};

const PROMPT_SPECS: Record<string, PromptStaticPrefixSpec> = {
  "acceptance-checker.md": {
    staticPlaceholders: ["OUTPUT_LANGUAGE"],
    dynamicPlaceholders: [
      "ISSUE_NUMBER",
      "ISSUE_TITLE",
      "ISSUE_BODY",
      "HUMAN_COMMENTS",
      "CHECKLIST_ITEMS_JSON",
      "QUALITY_GATES_STATUS",
      "IMPLEMENTED_DIFF",
    ],
    staticAnchors: [
      "## 判定ルール",
      "## 出力フォーマット（厳守）",
      '"verified_indices"',
    ],
  },
  "conflict-resolver.md": {
    staticPlaceholders: ["REPO_CONFIG_JSON", "OUTPUT_LANGUAGE"],
    dynamicPlaceholders: [
      "PR_NUMBER",
      "BASE_BRANCH",
      "ISSUE_NUMBER",
      "ISSUE_TITLE",
      "ISSUE_BODY",
      "CONFLICTED_FILES_LIST",
    ],
    staticAnchors: [
      "## リポジトリ設定・ガードレール制約（厳守）",
      "## 競合解消ルール（絶対遵守）",
    ],
  },
  "implement-decider.md": {
    staticPlaceholders: [
      "PROTECTED_GLOBS",
      "REPO_CONFIG_JSON",
      "OUTPUT_LANGUAGE",
    ],
    dynamicPlaceholders: [
      "ISSUE_NUMBER",
      "ISSUE_TITLE",
      "ISSUE_BODY",
      "HUMAN_COMMENTS",
      "WAIT_RESUME_ANSWERS",
      "REVIEW_FEEDBACK_SECTION",
    ],
    staticAnchors: [
      "## 判定ルール",
      "## 出力フォーマット（厳守）",
      '"can_implement"',
    ],
  },
  "implementer.md": {
    staticPlaceholders: [
      "REPO_CONFIG_JSON",
      "CMD_LINT",
      "CMD_TYPECHECK",
      "CMD_BUILD",
      "CMD_TEST",
      "OUTPUT_LANGUAGE",
    ],
    dynamicPlaceholders: [
      "ISSUE_NUMBER",
      "ISSUE_TITLE",
      "ISSUE_BODY",
      "HUMAN_COMMENTS",
      "REVIEW_FEEDBACK_SECTION",
      "CHANGED_FILE_BUNDLE",
    ],
    staticAnchors: [
      "## 厳守すべきガードレール設定 (`toheros.config.json`)",
      "## 作業手順・省コンテキスト方針",
      "## 必須品質ゲート検証ステップ",
      "## 注意事項",
    ],
  },
  "issue-discoverer.md": {
    staticPlaceholders: ["FOCUS_AREAS", "REPO_CONFIG_JSON", "OUTPUT_LANGUAGE"],
    dynamicPlaceholders: ["RECENT_ISSUES_LIST", "MERGED_PR_CONTEXT"],
    staticAnchors: [
      "## 重点探索ディレクトリ",
      "## 出力フォーマット（厳守）",
      '"title"',
    ],
  },
  "pr-reviser.md": {
    staticPlaceholders: [
      "REPO_CONFIG_JSON",
      "CMD_LINT",
      "CMD_TYPECHECK",
      "CMD_BUILD",
      "CMD_TEST",
      "OUTPUT_LANGUAGE",
    ],
    dynamicPlaceholders: [
      "PR_NUMBER",
      "ISSUE_NUMBER",
      "ISSUE_TITLE",
      "ISSUE_BODY",
      "HUMAN_COMMENTS",
      "ITERATION",
      "REVIEW_FEEDBACK_MARKDOWN",
      "CURRENT_PR_DIFF",
    ],
    staticAnchors: [
      "## 厳守すべきガードレール設定 (`toheros.config.json`)",
      "## 作業手順・省コンテキスト方針",
      "## 必須品質ゲート検証ステップ",
      "## 注意事項",
    ],
  },
  "project-decomposer.md": {
    staticPlaceholders: [
      "REPO_CONFIG_JSON",
      "ALLOWED_RISK_CELLS",
      "MAX_CHANGED_FILES",
      "MAX_CHANGED_LINES",
      "PROTECTED_GLOBS",
      "OUTPUT_LANGUAGE",
    ],
    dynamicPlaceholders: ["ISSUE_TITLE", "ISSUE_BODY", "HUMAN_COMMENTS"],
    staticAnchors: [
      "## タスク分割の絶対ルール",
      "## バージョン影響度（SemVer 3区分・`version_bump`）",
      "## 出力フォーマット（厳守）",
      '"decomposition_summary"',
    ],
  },
  "project-sync.md": {
    staticPlaceholders: ["REPO_CONFIG_JSON", "OUTPUT_LANGUAGE"],
    dynamicPlaceholders: ["ISSUE_TITLE", "ISSUE_BODY", "HUMAN_COMMENTS"],
    staticAnchors: [
      "## 子リポジトリ Issue 発行の絶対ルール（1Repo1Issue）",
      "## バージョン影響度（SemVer 3区分・`version_bump`）",
      "## 出力フォーマット（厳守）",
      '"sync_summary"',
    ],
  },
  "review-judge.md": {
    staticPlaceholders: ["OUTPUT_LANGUAGE"],
    dynamicPlaceholders: [
      "CURRENT_VERSION_LABEL",
      "ISSUE_TITLE",
      "ISSUE_BODY",
      "HUMAN_COMMENTS",
      "GUARDRAIL_REPORT_JSON",
      "PR_DIFF",
    ],
    staticAnchors: [
      "## version:* 影響度の判定基準（SemVer 3区分）",
      "## 出力フォーマット（厳守）",
      '"spec_aligned"',
    ],
  },
  "revise-decider.md": {
    staticPlaceholders: [
      "PROTECTED_GLOBS",
      "REPO_CONFIG_JSON",
      "OUTPUT_LANGUAGE",
    ],
    dynamicPlaceholders: [
      "PR_NUMBER",
      "ISSUE_NUMBER",
      "ISSUE_TITLE",
      "ISSUE_BODY",
      "HUMAN_COMMENTS",
      "WAIT_RESUME_ANSWERS",
      "ITERATION",
      "REVIEW_FEEDBACK_MARKDOWN",
    ],
    staticAnchors: [
      "## 判定ルール",
      "## 出力フォーマット（厳守）",
      '"can_revise"',
    ],
  },
  "revision-summarizer.md": {
    staticPlaceholders: ["OUTPUT_LANGUAGE"],
    dynamicPlaceholders: [
      "PR_NUMBER",
      "ITERATION",
      "REVIEW_FEEDBACK_MARKDOWN",
      "REPLY_TARGET_COMMENTS_JSON",
      "REVISION_DIFF",
    ],
    staticAnchors: [
      "## 作成ルール",
      "## 出力フォーマット（厳守）",
      '"replies"',
    ],
  },
  "spec-decider.md": {
    staticPlaceholders: ["REPO_CONFIG_JSON", "OUTPUT_LANGUAGE"],
    dynamicPlaceholders: ["ISSUE_TITLE", "ISSUE_NOTES", "HUMAN_COMMENTS"],
    staticAnchors: [
      "## 判定ルール",
      "## 出力フォーマット（厳守）",
      '"can_proceed"',
    ],
  },
  "spec-writer.md": {
    staticPlaceholders: [
      "REPO_CONFIG_JSON",
      "ALLOWED_RISK_CELLS",
      "MAX_CHANGED_FILES",
      "MAX_CHANGED_LINES",
      "OUTPUT_LANGUAGE",
    ],
    dynamicPlaceholders: ["ISSUE_TITLE", "ISSUE_NOTES", "HUMAN_COMMENTS"],
    staticAnchors: [
      "## リスク初期判定ルール・人間判断フラグ",
      "## 各セクションの記述ガイドライン",
      "## バージョン影響度（SemVer 3区分・`version_bump`）",
      "## 出力フォーマット（厳守）",
      '"acceptance_criteria"',
    ],
  },
  "translate-readme.md": {
    staticPlaceholders: ["OUTPUT_LANGUAGE"],
    dynamicPlaceholders: [
      "FULL_TRANSLATION",
      "CHANGED_RANGES",
      "README_DIFF_PATH",
      "README_JA_PATH",
      "README_EN_PATH",
      "OUTPUT_PATH",
    ],
    staticAnchors: ["## 翻訳ルール"],
  },
};

const SHARED_STATIC_VARS: Record<string, string | number> = {
  REPO_CONFIG_JSON: '{"aiLabel":"AI","language":"ja","commands":{}}',
  OUTPUT_LANGUAGE: "ja",
  CMD_LINT: "pnpm lint:check",
  CMD_TYPECHECK: "pnpm typecheck",
  CMD_BUILD: "",
  CMD_TEST: "pnpm test",
  ALLOWED_RISK_CELLS: "`Low × Low`・`Low × Medium`・`Medium × Low`",
  MAX_CHANGED_FILES: "25",
  MAX_CHANGED_LINES: "500",
  PROTECTED_GLOBS: ".github/**, CLAUDE.md, prompts/**",
  FOCUS_AREAS: "core, src, tests",
  MAX_ITERATIONS: 3,
};

function buildDynamicVars(variant: "A" | "B"): Record<string, string | number> {
  const isA = variant === "A";
  return {
    ISSUE_NUMBER: isA ? 101 : 999,
    ISSUE_TITLE: isA ? "feat: First issue title" : "fix: Second issue title",
    ISSUE_BODY: isA
      ? "## 1. 概要\nBody A"
      : "## 1. 概要\nCompletely different B",
    ISSUE_NOTES: isA ? "Memo A" : "Memo B",
    HUMAN_COMMENTS: isA ? "- comment A" : "- comment B",
    WAIT_RESUME_ANSWERS: isA ? "Answer A" : "Answer B",
    REVIEW_FEEDBACK_SECTION: isA ? "## Review A" : "## Review B",
    CHANGED_FILE_BUNDLE: isA ? "### `src/a.ts`" : "### `src/b.ts`",
    REVIEW_FEEDBACK_MARKDOWN: isA ? "- Fix A" : "- Fix B",
    PR_NUMBER: isA ? 201 : 888,
    ITERATION: isA ? 1 : 2,
    CURRENT_PR_DIFF: isA ? "+const a = 1;" : "+const b = 2;",
    PR_DIFF: isA ? "+const prA = 1;" : "+const prB = 2;",
    IMPLEMENTED_DIFF: isA ? "+const implA = 1;" : "+const implB = 2;",
    REVISION_DIFF: isA ? "+const revA = 1;" : "+const revB = 2;",
    CHECKLIST_ITEMS_JSON: isA ? '[{"index":0}]' : '[{"index":1},{"index":2}]',
    QUALITY_GATES_STATUS: isA ? "All passed (run A)" : "All passed (run B)",
    GUARDRAIL_REPORT_JSON: isA
      ? '{"passed":true,"n":1}'
      : '{"passed":true,"n":9}',
    CURRENT_VERSION_LABEL: isA ? "version:patch" : "version:minor",
    REPLY_TARGET_COMMENTS_JSON: isA ? '[{"id":1}]' : '[{"id":999}]',
    BASE_BRANCH: isA ? "feature/tag-2.8.1" : "feature/base-issue-500",
    CONFLICTED_FILES_LIST: isA ? "- `src/a.ts`" : "- `src/b.ts`",
    RECENT_ISSUES_LIST: isA ? "- Issue A" : "- Issue B",
    MERGED_PR_CONTEXT: isA
      ? "#10 feat: A (feature/issue-10 -> feature/tag-1.0.0)"
      : "#20 fix: B (feature/issue-20 -> feature/base-issue-5)",
    FULL_TRANSLATION: isA ? "false" : "true",
    CHANGED_RANGES: isA ? "10-20" : "1-500",
    README_DIFF_PATH: isA ? "/tmp/a/README.diff" : "/tmp/b/README.diff",
    README_JA_PATH: isA ? "/tmp/a/README.ja.md" : "/tmp/b/README.ja.md",
    README_EN_PATH: isA ? "/tmp/a/README.en.md" : "/tmp/b/README.en.md",
    OUTPUT_PATH: isA ? "/tmp/a/out.md" : "/tmp/b/out.md",
  };
}

function commonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) {
    i++;
  }
  return i;
}

describe("Prompt static-prefix ordering for Prompt Caching (#978)", () => {
  it("covers all prompt files under prompts/", () => {
    const actualFiles = readdirSync(PROMPTS_DIR)
      .filter((f) => f.endsWith(".md"))
      .sort();
    assert.deepEqual(actualFiles, Object.keys(PROMPT_SPECS).sort());
  });

  for (const [file, spec] of Object.entries(PROMPT_SPECS)) {
    it(`prompts/${file} places all static placeholders, rules, and output schemas before the first dynamic placeholder`, () => {
      const raw = readFileSync(join(PROMPTS_DIR, file), "utf8");

      // テンプレート内の全プレースホルダーが static / dynamic（または Round 表示用の MAX_ITERATIONS）として分類済みであること
      const allTokens = [
        ...new Set([...raw.matchAll(/\{\{([A-Z0-9_]+)\}\}/g)].map((m) => m[1])),
      ];
      const known = new Set([
        ...spec.staticPlaceholders,
        ...spec.dynamicPlaceholders,
        "MAX_ITERATIONS",
      ]);
      for (const token of allTokens) {
        assert.ok(
          known.has(token),
          `${file} contains unclassified placeholder {{${token}}}`,
        );
      }

      let lastStaticIndex = -1;
      for (const name of spec.staticPlaceholders) {
        const token = `{{${name}}}`;
        const idx = raw.lastIndexOf(token);
        assert.notEqual(idx, -1, `${file} must contain ${token}`);
        if (idx > lastStaticIndex) {
          lastStaticIndex = idx;
        }
      }

      let firstDynamicIndex = Number.POSITIVE_INFINITY;
      for (const name of spec.dynamicPlaceholders) {
        const token = `{{${name}}}`;
        const idx = raw.indexOf(token);
        assert.notEqual(idx, -1, `${file} must contain ${token}`);
        if (idx < firstDynamicIndex) {
          firstDynamicIndex = idx;
        }
      }

      assert.ok(
        firstDynamicIndex > lastStaticIndex,
        `${file}: first dynamic placeholder (${firstDynamicIndex}) must appear after last static placeholder (${lastStaticIndex})`,
      );

      for (const anchor of spec.staticAnchors) {
        const anchorIdx = raw.lastIndexOf(anchor);
        assert.notEqual(
          anchorIdx,
          -1,
          `${file} must contain static anchor "${anchor}"`,
        );
        assert.ok(
          firstDynamicIndex > anchorIdx,
          `${file}: static anchor "${anchor}" (${anchorIdx}) must appear before first dynamic placeholder (${firstDynamicIndex})`,
        );
      }

      // 先頭から最初の動的プレースホルダーまでの静的プレフィックス領域に動的プレースホルダーが一切含まれないこと
      const rawStaticPrefix = raw.slice(0, firstDynamicIndex);
      for (const name of spec.dynamicPlaceholders) {
        assert.equal(
          rawStaticPrefix.includes(`{{${name}}}`),
          false,
          `${file} static prefix must not contain {{${name}}}`,
        );
      }
    });

    it(`prompts/${file} produces an identical leading prefix across different Issues/PRs when repo config is the same`, () => {
      const raw = readFileSync(join(PROMPTS_DIR, file), "utf8");
      const firstDynamicIndex = Math.min(
        ...spec.dynamicPlaceholders.map((name) => raw.indexOf(`{{${name}}}`)),
      );
      const expectedStaticPrefix = renderPrompt(file, {
        ...SHARED_STATIC_VARS,
        ...buildDynamicVars("A"),
      }).slice(
        0,
        // テンプレート先頭から最初の動的プレースホルダー直前までを固定変数のみで描画した長さと完全一致すること
        raw
          .slice(0, firstDynamicIndex)
          .replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, k: string) =>
            String(SHARED_STATIC_VARS[k] ?? ""),
          ).length,
      );

      const renderedA = renderPrompt(file, {
        ...SHARED_STATIC_VARS,
        ...buildDynamicVars("A"),
      });
      const renderedB = renderPrompt(file, {
        ...SHARED_STATIC_VARS,
        ...buildDynamicVars("B"),
      });

      assert.equal(
        renderedA.includes("{{"),
        false,
        `${file} renderedA must not have leftover placeholders`,
      );
      assert.equal(
        renderedB.includes("{{"),
        false,
        `${file} renderedB must not have leftover placeholders`,
      );
      assert.notEqual(renderedA, renderedB);

      const sharedLen = commonPrefixLength(renderedA, renderedB);
      assert.ok(
        sharedLen >= expectedStaticPrefix.length,
        `${file}: shared prefix length (${sharedLen}) must be >= static prefix length (${expectedStaticPrefix.length})`,
      );
      assert.equal(
        renderedA.slice(0, expectedStaticPrefix.length),
        expectedStaticPrefix,
      );
      assert.equal(
        renderedB.slice(0, expectedStaticPrefix.length),
        expectedStaticPrefix,
      );
    });
  }
});
