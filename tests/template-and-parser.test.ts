import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  applyVerifiedChecklistIndices,
  buildProjectIntegrationPrVariables,
  extractJsonFromModelOutput,
  extractLinkedIssueNumber,
  extractUncheckedChecklistItems,
  formatGitHubNoreplyIdentity,
  hasSpecMarker,
  renderMarkdownTemplate,
  renderMarkdownTemplateWithOverride,
  renderPrompt,
  renderTemplateString,
  resolveRepoTemplatePath,
  upsertChildPullRequestLink,
  upsertPullRequestSection,
} from "./helpers/di-policy-adapters.ts";

describe("template-engine & claude JSON parser", () => {
  it("renders placeholders safely without recursive expansion or $-pattern bugs", () => {
    const out = renderTemplateString("Title: {{TITLE}}\nDiff: {{DIFF}}", {
      TITLE: "Fix `foo` & {{DIFF}}",
      DIFF: "+ const price = '$&100';",
    });
    assert.equal(
      out,
      "Title: Fix `foo` & {{DIFF}}\nDiff: + const price = '$&100';",
    );
  });

  it("loads and renders prompt and markdown template files", () => {
    const specPrompt = renderPrompt("spec-writer.md", {
      ISSUE_TITLE: "Add health metadata",
      ISSUE_NOTES: "None",
      REPO_CONFIG_JSON: "{}",
      MAX_CHANGED_FILES: 12,
      MAX_CHANGED_LINES: 400,
    });
    assert.ok(specPrompt.includes("Add health metadata"));
    assert.ok(specPrompt.includes("400"));

    const specBody = renderMarkdownTemplate("github/issue/spec-body.md", {
      AUTHOR_NOTES_BLOCK: "",
      HUMAN_DECISION_BANNER: "",
      AI_LABEL: "AI",
      IMPACT: "Low",
      SEVERITY: "Low",
      OVERVIEW_SECTION: "概要テキスト",
      INVESTIGATION_SECTION: "- `src/foo.ts`",
      ACCEPTANCE_CRITERIA_SECTION: "- [ ] ケースAを通す",
      TEST_PLAN_SECTION: "- `pnpm test` を実行",
      RISK_RATIONALE_SECTION: "- 1ファイル変更のみ",
    });
    assert.ok(specBody.includes("status:ready"));
    assert.ok(specBody.includes("## 1. 概要・目的"));
    assert.ok(
      specBody.includes("## 3. 実装仕様・受け入れ条件 (Acceptance Criteria)"),
    );
    assert.ok(specBody.includes("- [ ] ケースAを通す"));

    const prBody = renderMarkdownTemplate("github/pull-request/body.md", {
      ISSUE_NUMBER: 99,
      ISSUE_REFERENCE: "Refs #99 Add health metadata",
    });
    assert.ok(prBody.includes("- Refs #99 Add health metadata"));

    const issueGateComment = renderMarkdownTemplate(
      "github/issue/review-gate-comment.md",
      {
        VERDICT_HEADER: "Header",
        PR_NUMBER: 46,
        CHANGED_FILES_COUNT: 1,
        TOTAL_LINES_CHANGED: 10,
        HARD_GUARDRAIL_PASSED: true,
        AI_IMPACT: "Low",
        AI_SEVERITY: "Low",
        SPEC_ALIGNED: true,
        AI_REASON: "OK",
        VIOLATIONS_SECTION: "",
        NEXT_STEP_GUIDE: "Approve",
      },
    );
    assert.ok(issueGateComment.includes("Header"));
    assert.ok(issueGateComment.includes("#46"));
  });

  it("renders the built-in project integration PR body template", () => {
    const vars = buildProjectIntegrationPrVariables({
      parentNumber: 71,
      parentTitle: "親 Project",
      parentBody:
        "<!-- ai-spec-generated -->\n| a | b |\n| --- | --- |\n\n## 1. 概要・目的\n統合の目的です。\n\n## 2. 調査\n- x",
      subIssues: [
        { number: 73, title: "子 B" },
        { number: 72, title: "子 A" },
      ],
      headBranch: "ai/project-71",
      baseBranch: "main",
    });
    const body = renderMarkdownTemplate(
      "github/pull-request/project-body.md",
      vars,
    );
    assert.ok(body.includes("## 概要"));
    assert.ok(body.includes("- Closes #71 親 Project"));
    assert.ok(body.includes("統合の目的です。"));
    assert.ok(body.includes("## 変更内容"));
    assert.ok(body.includes("- Refs #72 子 A\n- Refs #73 子 B"));
    assert.ok(body.includes("`ai/project-71`"));
    assert.ok(body.includes("`main`"));
    assert.ok(body.includes("自動マージ"));
    assert.ok(!body.includes("{{"));
    assert.equal(extractLinkedIssueNumber(body), 71);
  });

  it("extracts JSON from Claude CLI envelope and fenced markdown responses", () => {
    const envelope = JSON.stringify({
      type: "result",
      result: '```json\n{"impact":"Low","severity":"Low"}\n```',
    });
    assert.deepEqual(extractJsonFromModelOutput(envelope), {
      impact: "Low",
      severity: "Low",
    });

    const noisy =
      'Here is the analysis:\n{"title":" utility-service の単体テスト追加 "}\nThanks!';
    assert.equal(
      extractJsonFromModelOutput<{ title: string }>(noisy).title.trim(),
      "utility-service の単体テスト追加",
    );
  });

  it("prepends and updates the Pull Request section at the top of an Issue body idempotently", () => {
    const specBody =
      "<!-- ai-spec-generated -->\n## 1. 概要・目的\nテスト仕様です。";
    const first = upsertPullRequestSection(
      specBody,
      "https://github.com/owner/repo/pull/44",
      "feat: first PR (#10)",
    );

    assert.ok(
      first.startsWith(
        "<!-- toheros:pr-section:start -->\n## Pull Request\n- Refs #44 feat: first PR (#10)\n<!-- toheros:pr-section:end -->\n\n<!-- ai-spec-generated -->",
      ),
    );
    assert.equal(hasSpecMarker(first), true);

    const second = upsertPullRequestSection(
      first,
      "https://github.com/owner/repo/pull/45",
      "feat: second PR (#10)",
    );
    assert.equal(second.includes("#44"), false);
    assert.equal(second.includes("- Refs #45 feat: second PR (#10)"), true);
    assert.equal((second.match(/## Pull Request/g) ?? []).length, 1);
    assert.equal(hasSpecMarker(second), true);
  });

  it("親Issue本文の子PRリンク区間を冪等に追記・更新し、別の子と共存させる", () => {
    const u1 = "https://github.com/o/r/pull/1",
      u2 = "https://github.com/o/r/pull/2",
      u1b = "https://github.com/o/r/pull/3";
    assert.ok(
      upsertChildPullRequestLink("", 10, u1, "PR 1").includes(
        "- Refs #10: Refs #1 PR 1",
      ),
    );
    const body = "<!-- ai-spec-generated -->\n本文",
      a = upsertChildPullRequestLink(body, 10, u1, "PR 1");
    assert.ok(
      a.startsWith("<!-- toheros:pr-section:start -->\n## Pull Request\n"),
    );
    assert.ok(a.endsWith(body));
    const b = upsertChildPullRequestLink(a, 11, u2, "PR 2"),
      c = upsertChildPullRequestLink(b, 10, u1b, "PR 3");
    assert.ok(c.includes("  - Refs #11: Refs #2 PR 2"));
    assert.ok(c.includes("  - Refs #10: Refs #3 PR 3"));
    assert.equal(c.includes("Refs #1 PR 1"), false);
    assert.equal((c.match(/Refs #10:/g) ?? []).length, 1);
    assert.equal(upsertChildPullRequestLink(c, 10, u1b, "PR 3"), c);
    assert.ok(c.includes("<!-- ai-spec-generated -->"));
  });

  it("extracts and checks off acceptance criteria checkboxes while ignoring fenced code blocks", () => {
    const sampleSpec = [
      "## 3. 実装仕様・受け入れ条件 (Acceptance Criteria)",
      "- [ ] **ケースA（失敗 × 既知の code）**",
      "  - 入力: `{ ok: false }`",
      "  - 期待値: エラー文言を返す",
      "- [ ] **（任意）ケースE**",
      "  - 任意の追加ケース",
      "```markdown",
      "- [ ] コードブロック内のサンプルは対象外",
      "```",
      "- [ ] `pnpm lint` / `pnpm test` が通る。",
    ].join("\n");

    const items = extractUncheckedChecklistItems(sampleSpec);
    assert.equal(items.length, 3);
    assert.equal(items[0].index, 0);
    assert.equal(items[0].text, "**ケースA（失敗 × 既知の code）**");
    assert.ok(items[0].details.includes("期待値: エラー文言を返す"));
    assert.equal(items[1].index, 1);
    assert.equal(items[2].index, 2);

    // Check off indices 0 and 2 while leaving optional index 1 and fenced block untouched
    const updated = applyVerifiedChecklistIndices(sampleSpec, [0, 2]);
    assert.ok(updated.includes("- [x] **ケースA（失敗 × 既知の code）**"));
    assert.ok(updated.includes("- [ ] **（任意）ケースE**"));
    assert.ok(updated.includes("- [ ] コードブロック内のサンプルは対象外"));
    assert.ok(updated.includes("- [x] `pnpm lint` / `pnpm test` が通る。"));
  });

  it("checks off CRLF checklist items while preserving line endings", () => {
    const countCrlf = (s: string) => (s.match(/\r\n/g) ?? []).length;
    const input = "## AC\r\n- [ ] A\r\n- [ ] B\r\n- [ ] C";
    const updated = applyVerifiedChecklistIndices(input, [0, 2]);
    assert.equal(updated, "## AC\r\n- [x] A\r\n- [ ] B\r\n- [x] C");
    assert.equal(countCrlf(updated), countCrlf(input));

    // Both functions detect the same set of items for CRLF input
    const items = extractUncheckedChecklistItems(input);
    const all = applyVerifiedChecklistIndices(
      input,
      items.map((item) => item.index),
    );
    assert.equal(items.length, 3);
    assert.equal((all.match(/\[x\]/g) ?? []).length, items.length);
    assert.equal(countCrlf(all), countCrlf(input));

    // Empty indices return the input unchanged
    assert.equal(applyVerifiedChecklistIndices(input, []), input);
  });

  it("skips fenced checklist items in CRLF bodies", () => {
    const input = "- [ ] A\r\n```\r\n- [ ] in-fence\r\n```\r\n- [ ] B\r\n";
    const updated = applyVerifiedChecklistIndices(input, [0, 1]);
    assert.equal(
      updated,
      "- [x] A\r\n```\r\n- [ ] in-fence\r\n```\r\n- [x] B\r\n",
    );
    assert.equal(
      (updated.match(/\r\n/g) ?? []).length,
      (input.match(/\r\n/g) ?? []).length,
    );
  });

  it("keeps checklist indices aligned with extraction for mixed line endings", () => {
    const input = "## AC\r\n- [ ] A\n- [ ] B\r\n- [ ] C\n- [ ] D";
    const items = extractUncheckedChecklistItems(input);
    assert.equal(items.length, 4);
    const last = items[items.length - 1];
    assert.equal(last.text, "D");

    const updated = applyVerifiedChecklistIndices(input, [last.index]);
    assert.equal(updated, "## AC\r\n- [ ] A\n- [ ] B\r\n- [ ] C\n- [x] D");

    const onlyB = applyVerifiedChecklistIndices(input, [items[1].index]);
    assert.equal(items[1].text, "B");
    assert.equal(onlyB, "## AC\r\n- [ ] A\n- [x] B\r\n- [ ] C\n- [ ] D");
  });

  it("formats GitHub noreply commit identities for GitHub App bots and users", () => {
    assert.deepEqual(
      formatGitHubNoreplyIdentity({
        id: 12345678,
        login: "example-toheros[bot]",
      }),
      {
        name: "example-toheros[bot]",
        email: "12345678+example-toheros[bot]@users.noreply.github.com",
      },
    );
    assert.deepEqual(
      formatGitHubNoreplyIdentity({ login: "example-toheros[bot]" }),
      {
        name: "example-toheros[bot]",
        email: "example-toheros[bot]@users.noreply.github.com",
      },
    );
  });

  describe("renderMarkdownTemplateWithOverride", () => {
    const builtin = "github/pull-request/body.md";
    const vars = { ISSUE_NUMBER: 72, BASE_BRANCH_NOTE: "note" };

    const withRepo = (fn: (root: string) => void) => {
      const root = mkdtempSync(join(tmpdir(), "toheros-tpl-"));
      try {
        fn(root);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    };

    const captureWarn = (fn: () => void): string[] => {
      const original = console.warn;
      const messages: string[] = [];
      console.warn = (...args: unknown[]) => {
        messages.push(args.map(String).join(" "));
      };
      try {
        fn();
      } finally {
        console.warn = original;
      }
      return messages;
    };

    it("returns the built-in template unchanged when overridePath is empty", () => {
      withRepo((root) => {
        const warnings = captureWarn(() => {
          assert.equal(
            renderMarkdownTemplateWithOverride(builtin, "", vars, {
              repoRoot: root,
            }),
            renderMarkdownTemplate(builtin, vars),
          );
        });
        assert.equal(warnings.length, 0);
      });
    });

    it("renders a custom template inside repoRoot", () => {
      withRepo((root) => {
        mkdirSync(join(root, ".github"), { recursive: true });
        writeFileSync(
          join(root, ".github", "pr-body.md"),
          "Custom body for #{{ISSUE_NUMBER}} ({{UNKNOWN}})",
          "utf8",
        );
        assert.equal(
          renderMarkdownTemplateWithOverride(
            builtin,
            ".github/pr-body.md",
            vars,
            {
              repoRoot: root,
            },
          ),
          "Custom body for #72 ({{UNKNOWN}})",
        );
        assert.equal(
          resolveRepoTemplatePath("./.github/pr-body.md", root)?.endsWith(
            "pr-body.md",
          ),
          true,
        );
      });
    });

    it("warns and falls back for missing, absolute, or outside paths without throwing", () => {
      withRepo((root) => {
        const outside = mkdtempSync(join(tmpdir(), "toheros-outside-"));
        try {
          writeFileSync(join(outside, "outside.md"), "OUTSIDE", "utf8");
          const expected = renderMarkdownTemplate(builtin, vars);
          const paths = [
            "missing.md",
            "../outside.md",
            "sub/../../outside.md",
            join(outside, "outside.md"),
          ];
          for (const p of paths) {
            const warnings = captureWarn(() => {
              assert.equal(
                renderMarkdownTemplateWithOverride(builtin, p, vars, {
                  repoRoot: root,
                }),
                expected,
              );
            });
            assert.equal(warnings.length, 1, `expected warning for ${p}`);
            assert.equal(resolveRepoTemplatePath(p, root), null);
          }
        } finally {
          rmSync(outside, { recursive: true, force: true });
        }
      });
    });
  });
});
