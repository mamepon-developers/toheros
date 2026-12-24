import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN as EN_TITLE,
  DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE as JA_TITLE,
} from "../core/entities/constants/index.ts";
import {
  SECTION_HEADINGS,
  SUPPORTED_LOCALES,
} from "../core/entities/i18n/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { extractOverview } from "../src/presenter/implement/PullRequestPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import { normalizeConfig } from "./helpers/di-policy-adapters.ts";

function withTempTemplates(
  files: Record<string, string>,
  fn: (renderer: TemplateRenderer) => void,
): void {
  const dir = mkdtempSync(join(tmpdir(), "toheros-tpl-fallback-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), content, "utf8");
    }
    fn(new TemplateRenderer({ templatesDir: dir }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("TemplateRenderer の代替順（指定ロケール → en → ja）", () => {
  it("it 用テンプレートがなければ英語テンプレートを、ja では日本語の既定テンプレートを返す", () => {
    const r = new TemplateRenderer(),
      spec = "github/issue/spec-body.md",
      itMd = r.renderLocalizedMarkdownTemplate(spec, "it");
    assert.ok(itMd.includes("## 1. Overview"));
    assert.equal(itMd, r.renderLocalizedMarkdownTemplate(spec, "en"));
    assert.equal(
      r.renderLocalizedMarkdownTemplate(spec, "ja"),
      r.renderMarkdownTemplate(spec),
    );
  });

  it("locales/<locale> → github/<locale> → locales/en → github/en → 日本語の順に探す", () => {
    const ordered: Array<[string, string]> = [
      ["locales/fr/github/x.md", "LOCALES_FR"],
      ["github/fr/x.md", "GITHUB_FR"],
      ["locales/en/github/x.md", "LOCALES_EN"],
      ["github/en/x.md", "GITHUB_EN"],
      ["github/x.md", "JA"],
    ];
    ordered.forEach(([, expected], i) => {
      withTempTemplates(Object.fromEntries(ordered.slice(i)), (r) => {
        assert.equal(
          r.renderLocalizedMarkdownTemplate("github/x.md", "fr"),
          expected,
        );
      });
    });
  });

  it("en 版もない独自テンプレートや不正なロケール名は日本語へ戻り、ディレクトリ外参照は拒否する", () => {
    withTempTemplates(
      { "github/x.md": "JA: {{V}}", "locales/en/github/y.md": "EN" },
      (r) => {
        for (const locale of ["fr", "en", "it", "../en", "e n", ""]) {
          assert.equal(
            r.renderLocalizedMarkdownTemplate("github/x.md", locale, {
              V: "ok",
            }),
            "JA: ok",
          );
        }
        assert.equal(
          r.renderLocalizedMarkdownTemplate("github/y.md", "fr"),
          "EN",
        );
        assert.throws(() =>
          r.renderLocalizedMarkdownTemplate("github/y.md", "../en"),
        );
        assert.throws(() =>
          r.renderLocalizedMarkdownTemplate("../../../outside.md", "fr"),
        );
      },
    );
  });
});

describe("ja 以外での英語の既定統合 PR タイトル", () => {
  it("ConfigLogic は ja 以外で英語の既定タイトルを選び、明示値を優先する", () => {
    const title = (raw: Record<string, unknown>) =>
      normalizeConfig(raw).pullRequest.projectIntegration.titleTemplate;
    assert.equal(title({ language: "French" }), EN_TITLE);
    assert.equal(title({ language: "ko" }), EN_TITLE);
    assert.equal(title({ locale: "ko" }), JA_TITLE);
    assert.equal(title({ language: "Japanese" }), JA_TITLE);
    const pullRequest = { projectIntegration: { titleTemplate: "Custom" } };
    assert.equal(title({ language: "French", pullRequest }), "Custom");
  });

  it("PullRequestPresenter は ko などの ja 以外で英語の既定タイトルを使う", () => {
    const pr = createContainer({}).get<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    );
    const titles = SUPPORTED_LOCALES.map((locale) =>
      pr
        .renderProjectIntegrationPr(
          {
            parentIssueNumber: new vo.IssueNumber(339),
            parentTitle: new vo.TextVo("i18n"),
            parentBody: new vo.BodyVo(""),
            subIssues: [],
            headBranch: new vo.BranchName("feature/base-issue-339"),
            baseBranch: new vo.BranchName("main"),
          },
          locale,
        )
        .title.getValue(),
    );
    const [ja, en, ...others] = titles;
    assert.match(en, /Merge integration branch/);
    assert.doesNotMatch(ja, /Merge integration branch/);
    for (const t of others) assert.equal(t, en);
  });
});

describe("SectionHeadings と extractOverview の見出し検出", () => {
  it("9 ロケールすべての見出し語を確定値で持つ", () => {
    assert.deepEqual(
      Object.fromEntries(
        SUPPORTED_LOCALES.map((l) => [
          l,
          `${SECTION_HEADINGS[l].overview}|${SECTION_HEADINGS[l].decomposedSubIssues}`,
        ]),
      ),
      {
        ja: "概要|分割された子 Issue",
        en: "Overview|Decomposed Sub-issues",
        "zh-CN": "概述|已拆分的子 Issue",
        "zh-TW": "概述|已拆分的子 Issue",
        es: "Resumen|Sub-issues desglosados",
        fr: "Aperçu|Sous-issues décomposées",
        de: "Überblick|Aufgeteilte Sub-Issues",
        ko: "개요|분할된 하위 Issue",
        pt: "Visão geral|Sub-issues decompostas",
      },
    );
  });

  it("9 ロケールの見出しと ja / en の既存の見出しを検出する", () => {
    const overviews = [
      ...SUPPORTED_LOCALES.map((l) => `## 1. ${SECTION_HEADINGS[l].overview}`),
      "## 概要・目的",
      "## Overview & Purpose",
      "## 1. Overview and Purpose",
    ];
    for (const h of overviews)
      assert.equal(extractOverview(`${h}\nSum.\n## 2. X`), "Sum.", h);
    const subIssues = [
      ...SUPPORTED_LOCALES.map(
        (l) => `## ${SECTION_HEADINGS[l].decomposedSubIssues}`,
      ),
      "## 分割された子 Issue（Sub-issues）",
      "## 分割された子Issue",
    ];
    for (const h of subIssues)
      assert.equal(extractOverview(`Intro.\n---\n${h}\n- #1`), "Intro.", h);
  });
});
