import "reflect-metadata";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import { IssuePresenter } from "../src/presenter/implement/IssuePresenter.ts";

const LOCALES = ["ja", "en", "de", "es", "fr", "ko", "pt", "zh-CN", "zh-TW"];

describe("PR / Issue リンク見出しの固定", () => {
  for (const file of ["body.md", "project-body.md"]) {
    it(`${file} は全ロケールで ## Issue 見出し直下に Issue リンクを出力する`, () => {
      const renderer = new TemplateRenderer();
      const kw = file === "project-body.md" ? "Closes" : "Refs";
      for (const locale of LOCALES) {
        const out = renderer.renderLocalizedMarkdownTemplate(
          `github/pull-request/${file}`,
          locale,
          {
            ISSUE_NUMBER: 7,
            ISSUE_TITLE: "Sample title",
            ISSUE_REFERENCE: `${kw} #7 Sample title`,
            BASE_BRANCH_NOTE: "",
          },
        );
        assert.match(
          out,
          /^## Issue\n- (Refs|Closes) #7 Sample title/,
          `${locale}/${file}`,
        );
      }
    });
  }

  it("ロケール別テンプレートファイルがすべて ## Issue で始まる", () => {
    for (const locale of LOCALES.filter((l) => l !== "ja")) {
      for (const file of ["body.md", "project-body.md"]) {
        const p = join(
          "templates",
          "locales",
          locale,
          "github",
          "pull-request",
          file,
        );
        if (!existsSync(p)) continue;
        assert.ok(readFileSync(p, "utf8").startsWith("## Issue\n- "), p);
      }
    }
  });

  it("Issue 側の子 PR リンクブロックは ## Pull Request 見出しを持ち重複しない", () => {
    const presenter = Object.create(IssuePresenter.prototype) as IssuePresenter;
    const first = presenter.upsertChildPullRequestLink(
      "本文",
      5,
      "https://x/pull/1",
      "feat: child 5",
    );
    assert.match(
      first,
      /<!-- toheros:pr-section:start -->\n## Pull Request\n- 子 Issue PR:\n {2}- Refs #5: Refs #1 feat: child 5\n<!-- toheros:pr-section:end -->/,
    );
    assert.ok(!first.includes("Child Pull Requests"));
    const second = presenter.upsertChildPullRequestLink(
      first,
      6,
      "https://x/pull/2",
      "feat: child 6",
    );
    assert.equal(second.match(/## Pull Request/g)?.length, 1);
    assert.ok(second.includes("  - Refs #6: Refs #2 feat: child 6"));
  });
});
