import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../core/entities/constants/index.ts";
import {
  buildProjectIntegrationPrVariables,
  ensureLinkedIssueReference,
  extractLinkedIssueNumber,
  extractProjectOverview,
  formatProjectIntegrationPrLine,
  formatSubIssueList,
  isProjectIntegrationPrLinePending,
  PROJECT_OVERVIEW_MAX_CHARS,
  renderPullRequestTitle,
  upsertProjectIntegrationPrLine,
} from "./helpers/di-policy-adapters.ts";

const DEFAULT_TITLE = "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})";

describe("pull-request-policy", () => {
  describe("renderPullRequestTitle", () => {
    it("matches the current implement.ts title format with the default template", () => {
      const issueTitle = "feat(api): add health endpoint";
      const issueNumber = 72;
      const safeTitle = issueTitle.replace(/"/g, "'");
      assert.equal(
        renderPullRequestTitle(
          DEFAULT_TITLE,
          { ISSUE_NUMBER: issueNumber, ISSUE_TITLE: issueTitle },
          DEFAULT_TITLE,
        ),
        `feat: ${safeTitle} (#${issueNumber})`,
      );
    });

    it("expands branch variables", () => {
      assert.equal(
        renderPullRequestTitle(
          "[{{HEAD_BRANCH}} -> {{BASE_BRANCH}}] {{ISSUE_TITLE}} #{{ISSUE_NUMBER}}",
          {
            ISSUE_NUMBER: 5,
            ISSUE_TITLE: "Fix bug",
            HEAD_BRANCH: "ai/issue-5",
            BASE_BRANCH: "main",
          },
          DEFAULT_TITLE,
        ),
        "[ai/issue-5 -> main] Fix bug #5",
      );
    });

    it("replaces newlines/control chars with spaces and strips shell-dangerous characters", () => {
      assert.equal(
        renderPullRequestTitle(
          "  feat: {{ISSUE_TITLE}}\n(#{{ISSUE_NUMBER}})\t ",
          {
            ISSUE_NUMBER: 9,
            ISSUE_TITLE: 'say "hi" `rm -rf` $(whoami) \\ok\r\nnext\u0007end',
          },
          DEFAULT_TITLE,
        ),
        "feat: say hi rm -rf (whoami) ok next end (#9)",
      );
    });

    it("falls back to the fallback template when the result is empty", () => {
      const vars = { ISSUE_NUMBER: 3, ISSUE_TITLE: "Title" };
      assert.equal(
        renderPullRequestTitle("{{HEAD_BRANCH}}", vars, DEFAULT_TITLE),
        "feat: Title (#3)",
      );
      assert.equal(
        renderPullRequestTitle(' $`"\\\n ', vars, DEFAULT_TITLE),
        "feat: Title (#3)",
      );
      assert.equal(
        renderPullRequestTitle("", vars, DEFAULT_TITLE),
        "feat: Title (#3)",
      );
    });
  });

  describe("ensureLinkedIssueReference", () => {
    it("returns the body unchanged when the linked Issue is already extractable", () => {
      for (const body of [
        "- Refs #72 Title\n\nBody",
        "Refs #72\n\nBody",
        "Body\n\nCloses #72",
        "fixes #72",
      ]) {
        assert.equal(ensureLinkedIssueReference(body, 72, "Refs"), body);
      }
    });

    it("prepends the reference and a blank line when missing", () => {
      const out = ensureLinkedIssueReference(
        "## Summary\nCustom body",
        72,
        "Refs",
      );
      assert.equal(out, "- Refs #72\n\n## Summary\nCustom body");
      assert.equal(extractLinkedIssueNumber(out), 72);
    });

    it("prepends when the body references a different Issue first", () => {
      const out = ensureLinkedIssueReference(
        "Refs #5 related work",
        72,
        "Closes",
      );
      assert.equal(out, "- Closes #72\n\nRefs #5 related work");
      assert.equal(extractLinkedIssueNumber(out), 72);
    });

    it("handles empty bodies", () => {
      assert.equal(ensureLinkedIssueReference("", 72, "Refs"), "- Refs #72");
      assert.equal(
        ensureLinkedIssueReference(null, 72, "Closes"),
        "- Closes #72",
      );
    });
  });

  const SPEC_BODY = [
    "<!-- ai-spec-generated -->",
    "| 初期 Impact | 初期 Severity | 次のアクション（人間） |",
    "| :---: | :---: | :--- |",
    "| **Low** | **Low** | ラベルを付与してください |",
    "",
    "## 1. 概要・目的",
    "<!-- hidden note -->",
    "ブランチ命名と PR テンプレートを設定可能にする。",
    "",
    "## 2. 事前調査結果・変更対象ファイル候補",
    "- `src/foo.ts`",
  ].join("\n");

  describe("extractProjectOverview", () => {
    it("extracts the overview section from a spec-body formatted parent body", () => {
      assert.equal(
        extractProjectOverview(SPEC_BODY, 500),
        "ブランチ命名と PR テンプレートを設定可能にする。",
      );
    });

    it("supports a plain `## 概要` heading", () => {
      assert.equal(
        extractProjectOverview(
          "intro\n\n## 概要\n本文です。\n\n## 詳細\nxxx",
          500,
        ),
        "本文です。",
      );
    });

    it("falls back to the leading part of the body without HTML comments and risk table", () => {
      const body = [
        "<!-- marker -->",
        "| a | b |",
        "| --- | --- |",
        "| 1 | 2 |",
        "",
        "見出しのない本文です。",
      ].join("\n");
      const out = extractProjectOverview(body, 500);
      assert.equal(out, "見出しのない本文です。");
      assert.ok(!out.includes("<!--"));
      assert.ok(!out.includes("|"));
    });

    it("truncates long overviews with an ellipsis", () => {
      const body = `## 1. 概要・目的\n${"あ".repeat(50)}`;
      const out = extractProjectOverview(body, 10);
      assert.equal(Array.from(out).length, 10);
      assert.ok(out.endsWith("…"));
      assert.equal(out, `${"あ".repeat(9)}…`);
      assert.equal(extractProjectOverview(body, 50), "あ".repeat(50));
    });

    it("returns (概要なし) for an empty body or empty section", () => {
      assert.equal(extractProjectOverview("", 100), "(概要なし)");
      assert.equal(extractProjectOverview(null, 100), "(概要なし)");
      assert.equal(
        extractProjectOverview("<!-- only -->\n", 100),
        "(概要なし)",
      );
      assert.equal(
        extractProjectOverview("## 1. 概要・目的\n\n## 2. 次", 100),
        "(概要なし)",
      );
    });
  });

  describe("formatSubIssueList", () => {
    it("formats sub-Issues sorted by number ascending", () => {
      assert.equal(
        formatSubIssueList([
          { number: 74, title: "third" },
          { number: 72, title: "first" },
          { number: 73, title: "second\nline" },
        ]),
        "- Refs #72 first\n- Refs #73 second line\n- Refs #74 third",
      );
    });

    it("outputs only the number when the title is missing", () => {
      assert.equal(
        formatSubIssueList([{ number: 9 }, { number: 3, title: "  " }]),
        "- Refs #3\n- Refs #9",
      );
    });

    it("returns (子 Issue なし) for an empty list", () => {
      assert.equal(formatSubIssueList([]), "(子 Issue なし)");
      assert.equal(formatSubIssueList(null), "(子 Issue なし)");
    });
  });

  describe("buildProjectIntegrationPrVariables", () => {
    it("returns all variables required by project-body.md", () => {
      const vars = buildProjectIntegrationPrVariables({
        parentNumber: 71,
        parentTitle: "Project: PR 設定",
        parentBody: SPEC_BODY,
        subIssues: [
          { number: 73, title: "b" },
          { number: 72, title: "a" },
        ],
        headBranch: "ai/project-71",
        baseBranch: "main",
      });
      assert.deepEqual(vars, {
        ISSUE_NUMBER: 71,
        ISSUE_TITLE: "Project: PR 設定",
        ISSUE_REFERENCE: "Closes #71 Project: PR 設定",
        PROJECT_OVERVIEW: "ブランチ命名と PR テンプレートを設定可能にする。",
        SUB_ISSUE_LIST: "- Refs #72 a\n- Refs #73 b",
        HEAD_BRANCH: "ai/project-71",
        BASE_BRANCH: "main",
      });
    });

    it("applies the default and custom overview length limit", () => {
      const body = `## 概要\n${"x".repeat(PROJECT_OVERVIEW_MAX_CHARS + 10)}`;
      const base = {
        parentNumber: 1,
        subIssues: [],
        headBranch: "h",
        baseBranch: "b",
      };
      const def = buildProjectIntegrationPrVariables({
        ...base,
        parentBody: body,
      });
      assert.equal(
        Array.from(def.PROJECT_OVERVIEW).length,
        PROJECT_OVERVIEW_MAX_CHARS,
      );
      const custom = buildProjectIntegrationPrVariables({
        ...base,
        parentBody: body,
        overviewMaxChars: 5,
      });
      assert.equal(custom.PROJECT_OVERVIEW, "xxxx…");
      assert.equal(custom.ISSUE_TITLE, "");
    });
  });
});

describe("project integration PR line", () => {
  const PR = { number: 900, html_url: "https://github.com/org/repo/pull/900" };

  it("formats a marker-tagged 未作成 placeholder without a PR", () => {
    const line = formatProjectIntegrationPrLine();
    assert.equal(
      line,
      `${UNIFIED_PR_SECTION_START_MARKER}\n## Pull Request\n- 統合 PR: 未作成（全子 Issue が \`Release\` に到達した時点で自動作成されます）\n${UNIFIED_PR_SECTION_END_MARKER}`,
    );
  });

  it("formats the PR number and URL, falling back to the number only", () => {
    assert.equal(
      formatProjectIntegrationPrLine(PR),
      `${UNIFIED_PR_SECTION_START_MARKER}\n## Pull Request\n- 統合 PR: https://github.com/org/repo/pull/900\n${UNIFIED_PR_SECTION_END_MARKER}`,
    );
    assert.equal(
      formatProjectIntegrationPrLine({ number: 7 }),
      `${UNIFIED_PR_SECTION_START_MARKER}\n## Pull Request\n- 統合 PR: Refs #7\n${UNIFIED_PR_SECTION_END_MARKER}`,
    );
  });

  it("moves the placeholder line to the top of the body and is idempotent", () => {
    const body = [
      "## 分割された子 Issue（Sub-issues）",
      "統合ブランチ: `ai/project-1`",
      "",
      formatProjectIntegrationPrLine(),
      "",
      "1. #2 child",
    ].join("\n");
    const line = formatProjectIntegrationPrLine(PR);
    const once = upsertProjectIntegrationPrLine(body, line);
    assert.equal(
      once,
      [
        line,
        "",
        "## 分割された子 Issue（Sub-issues）",
        "統合ブランチ: `ai/project-1`",
        "",
        "1. #2 child",
        "",
      ].join("\n"),
    );
    assert.ok(!once.includes("未作成"));
    assert.equal(upsertProjectIntegrationPrLine(once, line), once);
  });

  it("prepends the line when the marker is absent or the body is empty", () => {
    const line = formatProjectIntegrationPrLine(PR);
    assert.equal(
      upsertProjectIntegrationPrLine("legacy body\n\n", line),
      `${line}\n\nlegacy body\n`,
    );
    assert.equal(upsertProjectIntegrationPrLine(null, line), `${line}\n`);
  });

  it("replaces only the PR number and URL when the line is already at the top", () => {
    const line = formatProjectIntegrationPrLine(PR);
    const top = `${formatProjectIntegrationPrLine({ number: 1, html_url: "https://github.com/org/repo/pull/1" })}\n\nbody\n`;
    const result = upsertProjectIntegrationPrLine(top, line);
    assert.equal(result, `${line}\n\nbody\n`);
    assert.equal(
      result.split(UNIFIED_PR_SECTION_START_MARKER).length - 1,
      1,
      "the line is not duplicated",
    );
  });

  it("moves a legacy marker line at the bottom of the body to the top", () => {
    const line = formatProjectIntegrationPrLine(PR);
    const legacy = [
      "## 1. 概要・目的",
      "goal",
      "",
      "---",
      "",
      "## 分割された子 Issue（Sub-issues）",
      formatProjectIntegrationPrLine(),
      "1. #2 child",
      "",
      formatProjectIntegrationPrLine({ number: 5 }),
    ].join("\n");
    const result = upsertProjectIntegrationPrLine(legacy, line);
    assert.ok(result.startsWith(`${line}\n\n## 1. 概要・目的\n`));
    assert.equal(
      result.split(UNIFIED_PR_SECTION_START_MARKER).length - 1,
      1,
      "only one integration PR line remains",
    );
    assert.ok(!result.includes("未作成"));
    assert.ok(!result.includes("#5"));
    assert.match(
      result,
      /## 分割された子 Issue（Sub-issues）\n1\. #2 child\n$/,
    );
  });

  it("preserves CRLF line endings when moving or prepending the line", () => {
    const line = formatProjectIntegrationPrLine(PR);
    const crlfLine = line.replace(/\n/g, "\r\n");
    const crlfPlaceholder = formatProjectIntegrationPrLine().replace(
      /\n/g,
      "\r\n",
    );
    const crlfBody = ["## 分割", crlfPlaceholder, "1. #2 child"].join("\r\n");
    assert.equal(
      upsertProjectIntegrationPrLine(crlfBody, line),
      `${crlfLine}\r\n\r\n${["## 分割", "1. #2 child"].join("\r\n")}\r\n`,
    );
    assert.equal(
      upsertProjectIntegrationPrLine("legacy\r\nbody\r\n", line),
      `${crlfLine}\r\n\r\nlegacy\r\nbody\r\n`,
    );
  });

  it("ignores marker occurrences inside fenced code blocks and blockquotes", () => {
    const pendingBlock = formatProjectIntegrationPrLine();
    const quotedBlock = pendingBlock
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n");
    const legacyQuoted = `> 統合 PR: 未作成 ${PROJECT_INTEGRATION_PR_LINE_MARKER}`;
    const quoted = [
      "```",
      pendingBlock,
      "```",
      quotedBlock,
      legacyQuoted,
      pendingBlock,
    ].join("\n");
    const line = formatProjectIntegrationPrLine(PR);
    const result = upsertProjectIntegrationPrLine(quoted, line);
    assert.ok(
      result.startsWith(`${line}\n\n\`\`\`\n${pendingBlock}\n\`\`\`\n`),
    );
    assert.ok(result.includes(quotedBlock));
    assert.ok(result.includes(legacyQuoted));
    assert.equal(result.split(line).length - 1, 1);
  });

  it("migrates legacy single-line 統合 PR marker lines to the new ## Pull Request block without leaving duplicate blank lines (#1152)", () => {
    const line = formatProjectIntegrationPrLine({
      number: 1151,
      html_url: "https://github.com/mamepon-developers/toheros/pull/1151",
    });
    assert.equal(
      line,
      `${UNIFIED_PR_SECTION_START_MARKER}\n## Pull Request\n- 統合 PR: https://github.com/mamepon-developers/toheros/pull/1151\n${UNIFIED_PR_SECTION_END_MARKER}`,
    );
    const legacyBody = [
      `統合 PR: 未作成（全子 Issue が \`Release\` に到達した時点で自動作成されます） ${PROJECT_INTEGRATION_PR_LINE_MARKER}`,
      "",
      "## 1. 概要・目的",
      "親 Project の概要",
      "",
      `統合 PR: [#1150](https://github.com/mamepon-developers/toheros/pull/1150) ${PROJECT_INTEGRATION_PR_LINE_MARKER}`,
    ].join("\n");
    const migrated = upsertProjectIntegrationPrLine(legacyBody, line);
    assert.equal(migrated, `${line}\n\n## 1. 概要・目的\n親 Project の概要\n`);
    assert.equal(upsertProjectIntegrationPrLine(migrated, line), migrated);
  });

  it("reports whether the integration PR line is still pending", () => {
    assert.equal(isProjectIntegrationPrLinePending("no marker"), true);
    assert.equal(isProjectIntegrationPrLinePending(null), true);
    assert.equal(
      isProjectIntegrationPrLinePending(
        `a\r\n${formatProjectIntegrationPrLine()}\r\nb`,
      ),
      true,
    );
    assert.equal(
      isProjectIntegrationPrLinePending(
        `a\n${formatProjectIntegrationPrLine(PR)}\nb`,
      ),
      false,
    );
  });
});
