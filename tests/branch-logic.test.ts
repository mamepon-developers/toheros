import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";

const logic = new BranchLogic();

describe("BranchLogic.expandPattern 例外経路", () => {
  it("プレースホルダが重複していると例外を投げる", () => {
    const p = "feature/{{ISSUE_NUMBER}}-{{ISSUE_NUMBER}}";
    assert.throws(() => logic.expandPattern(p, 1), /exactly once/);
    assert.equal(logic.isValidPattern(p), false);
  });

  it("pattern が非文字列だと例外を投げる", () => {
    assert.throws(
      () => logic.expandPattern(undefined as unknown as string, 1),
      /exactly once/,
    );
    assert.throws(
      () => logic.expandPattern(123 as unknown as string, 1),
      /exactly once/,
    );
  });

  it("未解決プレースホルダが残ると例外を投げる", () => {
    for (const p of [
      "feature/{{OTHER}}-{{ISSUE_NUMBER}}",
      "feature/}}-{{ISSUE_NUMBER}}",
    ]) {
      assert.throws(() => logic.expandPattern(p, 1), /unresolved placeholder/);
      assert.equal(logic.isValidPattern(p), false);
    }
  });

  it("展開後の BranchName が不正だと例外を投げる", () => {
    const p = "bad..{{ISSUE_NUMBER}}";
    assert.throws(
      () => logic.expandPattern(p, 1),
      /Expanded branch name is invalid/,
    );
    assert.equal(logic.isValidPattern(p), false);
  });

  it("正常系は展開結果を返す", () => {
    assert.equal(
      logic.expandPattern("feature/issue-{{ISSUE_NUMBER}}", 157).getValue(),
      "feature/issue-157",
    );
  });
});
