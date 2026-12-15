import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { renderPrompt } from "./helpers/di-policy-adapters.ts";

const ROOT = join(import.meta.dirname, "..");

const LANGUAGE_PROMPTS = [
  "spec-writer.md",
  "project-decomposer.md",
  "issue-discoverer.md",
  "review-judge.md",
];

const LANGUAGE_STAGES = [
  "src/handler/implement/WriteSpecHandler.ts",
  "src/handler/implement/DecomposeProjectHandler.ts",
  "src/handler/implement/DeployAndDiscoverHandler.ts",
  "src/handler/implement/EvaluateGateHandler.ts",
];

function readRepoFile(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

describe("output language ({{OUTPUT_LANGUAGE}}) wiring", () => {
  for (const file of LANGUAGE_PROMPTS) {
    it(`prompts/${file} contains {{OUTPUT_LANGUAGE}} and renders it`, () => {
      assert.ok(
        readRepoFile(`prompts/${file}`).includes("{{OUTPUT_LANGUAGE}}"),
      );

      const rendered = renderPrompt(file, { OUTPUT_LANGUAGE: "English" });
      assert.ok(rendered.includes("English"));
      assert.ok(!rendered.includes("{{OUTPUT_LANGUAGE}}"));
    });
  }

  it("removes hard-coded Japanese output instructions", () => {
    assert.ok(
      !readRepoFile("prompts/issue-discoverer.md").includes(
        "日本語・60文字以内",
      ),
    );
    assert.ok(
      !readRepoFile("prompts/review-judge.md").includes("日本語・2〜3文"),
    );
  });

  it("keeps JSON keys / risk values / paths / code verbatim in spec-writer and project-decomposer", () => {
    for (const file of ["spec-writer.md", "project-decomposer.md"]) {
      const source = readRepoFile(`prompts/${file}`);
      assert.ok(source.includes("JSON のキー名"), file);
      assert.ok(source.includes("`Low` / `Medium` / `High`"), file);
      assert.ok(source.includes("ファイルパス"), file);
      assert.ok(source.includes("原文のまま"), file);
    }
  });

  it("specifies {{OUTPUT_LANGUAGE}} on the decision_reason instruction line", () => {
    for (const file of ["spec-writer.md", "project-decomposer.md"]) {
      const instructionLine = readRepoFile(`prompts/${file}`)
        .split("\n")
        .find(
          (line) =>
            line.includes("needs_human_decision: true") &&
            line.includes("`decision_reason`"),
        );
      assert.ok(instructionLine, file);
      assert.ok(instructionLine.includes("{{OUTPUT_LANGUAGE}}"), file);

      const rendered = renderPrompt(file, { OUTPUT_LANGUAGE: "English" });
      assert.ok(!rendered.includes("{{OUTPUT_LANGUAGE}}"), file);
    }
  });

  for (const stage of LANGUAGE_STAGES) {
    it(`${stage} passes OUTPUT_LANGUAGE: config.language to renderPrompt`, () => {
      assert.ok(
        readRepoFile(stage).includes("OUTPUT_LANGUAGE: config.language"),
      );
    });
  }

  for (const file of [
    "implementer.md",
    "acceptance-checker.md",
    "conflict-resolver.md",
    "pr-reviser.md",
  ]) {
    it(`prompts/${file} renders {{OUTPUT_LANGUAGE}} without leftover placeholder and preserves JSON keys/paths/identifiers (#314)`, () => {
      const source = readRepoFile(`prompts/${file}`);
      assert.ok(source.includes("{{OUTPUT_LANGUAGE}}"), file);
      assert.ok(source.includes("JSON のキー名"), file);
      assert.ok(source.includes("ファイルパス"), file);
      assert.ok(source.includes("コード識別子"), file);
      assert.ok(source.includes("原文のまま"), file);

      const rendered = renderPrompt(file, { OUTPUT_LANGUAGE: "English" });
      assert.ok(rendered.includes("English"), file);
      assert.ok(!rendered.includes("{{OUTPUT_LANGUAGE}}"), file);
    });
  }

  it("prompts/implementer.md instructs aligning new code comments and test names with repo conventions or {{OUTPUT_LANGUAGE}} (#314)", () => {
    const source = readRepoFile("prompts/implementer.md");
    assert.ok(source.includes("コードコメント"));
    assert.ok(source.includes("テスト名"));
    assert.ok(source.includes("既存の慣習"));
  });

  for (const stage of [
    "src/handler/implement/ImplementThinkHandler.ts",
    "src/handler/implement/RevisePrThinkHandler.ts",
    "src/handler/implement/PromoteReleaseThinkHandler.ts",
  ]) {
    it(`${stage} passes OUTPUT_LANGUAGE: config.language (#314)`, () => {
      assert.ok(
        readRepoFile(stage).includes("OUTPUT_LANGUAGE: config.language"),
      );
    });
  }
});
