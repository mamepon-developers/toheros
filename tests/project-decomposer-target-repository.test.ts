import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isExternalIssueRef,
  parseProjectDecomposerOutput,
  unwrapParsed,
} from "../core/entities/dto/index.ts";

const parse = (task: Record<string, unknown>) =>
  parseProjectDecomposerOutput({ tasks: [{ title: "t", ...task }] });

describe("project-decomposer target_repository", () => {
  it("owner/repo 形式を受理して DTO に反映する", () => {
    const r = parse({ target_repository: "acme/child-repo" });
    assert.equal(r.success, true);
    assert.equal(
      r.data?.tasks[0]?.targetRepository?.getValue(),
      "acme/child-repo",
    );
  });
  it("省略・null は自リポジトリ扱い（null）になる", () => {
    for (const task of [{}, { target_repository: null }]) {
      const r = unwrapParsed(parse(task));
      assert.equal(r.tasks[0]?.targetRepository, null);
    }
  });
  it("不正な形式はパース失敗として扱う", () => {
    for (const v of [
      "",
      "repo",
      "a/b/c",
      "acme/my repo",
      " acme/repo",
      1,
      true,
    ]) {
      assert.equal(parse({ target_repository: v }).success, false, String(v));
    }
  });
  it("depends_on は数値と owner/repo#N 参照を文字列で保持する", () => {
    const r = unwrapParsed(parse({ depends_on: [1, "2", "acme/repo#123"] }));
    assert.deepEqual(
      r.tasks[0]?.dependsOn.map((d) => d.getValue()),
      ["1", "2", "acme/repo#123"],
    );
    assert.equal(r.tasks[0]?.hasDependsOn.getValue(), true);
  });
});

describe("isExternalIssueRef", () => {
  it("owner/repo#N のみ true", () => {
    assert.equal(isExternalIssueRef("acme/repo#123"), true);
    for (const v of [
      "1",
      "#12",
      "acme#1",
      "acme/repo#0",
      "a/b/c#1",
      "acme/repo#x",
    ])
      assert.equal(isExternalIssueRef(v), false, v);
  });
});
