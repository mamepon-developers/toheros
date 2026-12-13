import "reflect-metadata";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { SPEC_GENERATED_MARKER } from "../core/entities/constants/index.ts";
import { TemplateRenderer } from "../core/entities/utility/TemplateRenderer.ts";
import {
  BranchName,
  CountVo,
  FlagVo,
  IssueNumber,
  KanbanStatus,
  PullRequestNumber,
  RiskImpact,
  RiskSeverity,
  TemplatePathVo,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";

const ROOT = resolve(import.meta.dirname, "..");
const extractPlaceholders = (text: string): string[] =>
  [
    ...new Set(Array.from(text.matchAll(/\{\{([A-Z0-9_]+)\}\}/g), (m) => m[1])),
  ].sort();

describe("templates/github/en/** and presenter locale rendering (#309)", () => {
  const container = createContainer({});
  const issuePresenter = container.get<IIssuePresenter>(
    DI_TYPES.IssuePresenter,
  );
  const prPresenter = container.get<IPullRequestPresenter>(
    DI_TYPES.PullRequestPresenter,
  );

  it("matches placeholder sets and HTML markers between templates/github/** and templates/github/en/**", () => {
    const pairs = [
      ["github/issue/spec-body.md", "github/en/issue/spec-body.md"],
      [
        "github/issue/review-gate-comment.md",
        "github/en/issue/review-gate-comment.md",
      ],
      ["github/pull-request/body.md", "github/en/pull-request/body.md"],
      [
        "github/pull-request/project-body.md",
        "github/en/pull-request/project-body.md",
      ],
    ] as const;

    for (const [jaRel, enRel] of pairs) {
      const ja = readFileSync(join(ROOT, "templates", jaRel), "utf8");
      const en = readFileSync(join(ROOT, "templates", enRel), "utf8");
      assert.deepEqual(
        extractPlaceholders(en),
        extractPlaceholders(ja),
        `placeholder mismatch in ${enRel}`,
      );
    }
    const enSpec = readFileSync(
      join(ROOT, "templates", "github/en/issue/spec-body.md"),
      "utf8",
    );
    assert.ok(enSpec.includes(SPEC_GENERATED_MARKER));
  });

  it("supports checklist extraction/verification on English spec-body and resolves templates/github/en/** & bodyTemplatePath priority", () => {
    const rendered = issuePresenter.renderSpecBody(
      {
        AUTHOR_NOTES_BLOCK: "",
        HUMAN_DECISION_BANNER: "",
        IMPACT: "Low",
        SEVERITY: "Low",
        AI_LABEL: "AI",
        OVERVIEW_SECTION: "Add i18n.",
        INVESTIGATION_SECTION: "- `src/a.ts`",
        ACCEPTANCE_CRITERIA_SECTION: "- [ ] First item\n- [ ] Second item",
        TEST_PLAN_SECTION: "- Run `pnpm test`",
        RISK_RATIONALE_SECTION: "- Low risk",
      },
      "en",
    );
    const items = issuePresenter.extractUncheckedChecklist(rendered);
    assert.equal(items.length, 2);
    const checked = issuePresenter.applyVerifiedChecklist(rendered, [0]);
    assert.match(checked, /- \[x\] First item/);
    assert.match(checked, /- \[ \] Second item/);

    const tmp = mkdtempSync(join(tmpdir(), "tpl-en-309-"));
    try {
      mkdirSync(join(tmp, "github", "issue"), { recursive: true });
      mkdirSync(join(tmp, "github", "en", "issue"), { recursive: true });
      writeFileSync(join(tmp, "github", "issue", "spec-body.md"), "JA {{X}}");
      writeFileSync(
        join(tmp, "github", "en", "issue", "spec-body.md"),
        "EN {{X}}",
      );
      const customRenderer = new TemplateRenderer({ templatesDir: tmp });
      assert.equal(
        customRenderer.renderLocalizedMarkdownTemplate(
          "github/issue/spec-body.md",
          "en",
          { X: "1" },
        ),
        "EN 1",
      );

      writeFileSync(join(tmp, "custom-pr.md"), "CUSTOM {{ISSUE_NUMBER}}");
      const pr = prPresenter.renderIssuePr(
        {
          issueNumber: new IssueNumber(42),
          issueTitle: new TextVo("Test"),
          headBranch: new BranchName("feature/issue-42"),
          baseBranch: new BranchName("develop"),
          template: {
            titleTemplate: new TitleVo(""),
            bodyTemplatePath: new TemplatePathVo("custom-pr.md"),
          },
          repoRoot: new TextVo(tmp),
        },
        "en",
      );
      assert.match(pr.body.getValue(), /CUSTOM 42/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("extracts overview from both Japanese and English headings and renders review gate in English", () => {
    assert.equal(
      extractOverview("## 概要\n日本語の概要\n## 次"),
      "日本語の概要",
    );
    assert.equal(
      extractOverview("## 1. 概要・目的\n目的本文\n## 2. 調査"),
      "目的本文",
    );
    assert.equal(
      extractOverview("## Overview\nEnglish overview\n## Next", 1500, "en"),
      "English overview",
    );
    assert.equal(
      extractOverview(
        "## 1. Overview\nNumbered overview\n## 2. Files",
        1500,
        "en",
      ),
      "Numbered overview",
    );
    assert.equal(extractOverview("", 1500, "en"), "(no overview)");

    const gateEn = issuePresenter.renderReviewGateComment(
      {
        pullRequestNumber: new PullRequestNumber(10),
        guardrail: {
          passed: new FlagVo(false),
          changedFilesCount: new CountVo(1),
          totalLinesChanged: new CountVo(10),
          changedFiles: [new TextVo(".github/a.yml")],
          violations: [new TextVo("Touched protected path")],
        },
        verdict: {
          eligible: new FlagVo(false),
          hardPassed: new FlagVo(false),
          impact: RiskImpact.Low,
          severity: RiskSeverity.Low,
          specAligned: new FlagVo(true),
          nextStatus: KanbanStatus.Wait,
          verdictHeader: new TextVo("### Wait"),
          nextStepGuide: new TextVo("Review manually."),
        },
        aiReason: new TextVo("Protected file changed."),
      },
      "en",
    );
    assert.match(gateEn, /Target Pull Request/);
    assert.match(gateEn, /\*\*Detected Hard Guardrail Violations\*\*/);
  });
});
