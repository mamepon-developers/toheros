import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (p: string) =>
  readFileSync(
    new URL(`../src/handler/implement/${p}`, import.meta.url),
    "utf8",
  );

describe("Handler 冗長コード整理 (#906)", () => {
  it("PromoteReleaseHandler はインプロセス親統合ハンドラに依存しない", () => {
    const src = read("PromoteReleaseHandler.ts");
    assert.equal(src.includes("advanceParentHandler"), false);
    assert.equal(src.includes("IAdvanceParentProjectHandler"), false);
  });
  it("SyncKanbanHandler は冗長な三項演算子を持たず intent.status を直接渡す", () => {
    const src = read("SyncKanbanHandler.ts");
    assert.equal(src.includes("resolvedStatus"), false);
    assert.equal(src.includes("status: intent.status,"), true);
  });
  it("DeployAndDiscoverHandler は未使用の parentIssueNumbers を収集しない", () => {
    const src = read("DeployAndDiscoverHandler.ts");
    assert.equal(src.includes("parentIssueNumbers"), false);
  });
});
