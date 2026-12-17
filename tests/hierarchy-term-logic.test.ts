import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HierarchyTermLogic } from "../src/logic/implement/HierarchyTermLogic.ts";

describe("HierarchyTermLogic", () => {
  const logic = new HierarchyTermLogic();

  it("同一リポジトリ／親リポジトリでは Project / SubProject", () => {
    assert.equal(logic.resolveParentTerm(false), "Project");
    assert.equal(logic.resolveChildTerm(false), "SubProject");
  });

  it("別リポジトリの親を持つ子リポジトリ側では Task / SubTask", () => {
    assert.equal(logic.resolveParentTerm(true), "Task");
    assert.equal(logic.resolveChildTerm(true), "SubTask");
  });

  it("単一リポジトリ運用では文言を変えない", () => {
    const text = "🗂️ **Project タスク分割完了**";
    assert.equal(logic.localizeParentTerm(text, false), text);
  });

  it("子リポジトリ側では Project を Task へ置換し status:project は保持する", () => {
    assert.equal(
      logic.localizeParentTerm(
        "🗂️ **Project タスク分割完了** `status:project` Projects",
        true,
      ),
      "🗂️ **Task タスク分割完了** `status:project` Projects",
    );
  });
});
