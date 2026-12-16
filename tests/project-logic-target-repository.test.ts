import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IssueNumber } from "../core/entities/vo/index.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ProjectLogic } from "../src/logic/implement/ProjectLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const kanban = new KanbanLogic();
const logic = new ProjectLogic(
  new BranchLogic(),
  kanban,
  new RiskLogic(kanban),
);
const parent = "acme/parent";
const children = ["acme/child-a", "Acme/Child-B"];

describe("ProjectLogic.resolveTargetRepository", () => {
  it("children 内の slug は通過する", () => {
    assert.deepEqual(
      logic.resolveTargetRepository("acme/child-a", parent, children),
      {
        repository: "acme/child-a",
        unregistered: false,
        requested: null,
      },
    );
  });
  it("親 Repository 自身の slug は通過する", () => {
    const r = logic.resolveTargetRepository("acme/parent", parent, children);
    assert.equal(r.repository, parent);
    assert.equal(r.unregistered, false);
  });
  it("未登録 slug は自リポジトリへフォールバックし警告を返す", () => {
    assert.deepEqual(
      logic.resolveTargetRepository("evil/other", parent, children),
      {
        repository: parent,
        unregistered: true,
        requested: "evil/other",
      },
    );
  });
  it("省略時は自リポジトリが選ばれる", () => {
    for (const v of [undefined, null, "", "  "]) {
      const r = logic.resolveTargetRepository(v, parent, children);
      assert.equal(r.repository, parent);
      assert.equal(r.unregistered, false);
    }
  });
  it("大文字小文字の差異を正規化して比較する", () => {
    assert.equal(
      logic.resolveTargetRepository("ACME/CHILD-b", parent, children)
        .repository,
      "acme/child-b",
    );
    assert.equal(
      logic.resolveTargetRepository("Acme/Parent", parent, children)
        .unregistered,
      false,
    );
    assert.equal(
      logic.resolveTargetRepository("acme/child-a", "ACME/Parent", children)
        .repository,
      "acme/child-a",
    );
  });
});

describe("ProjectLogic.formatIssueReference", () => {
  it("自リポジトリは #N を返す", () => {
    assert.equal(logic.formatIssueReference(5, "Acme/Parent", parent), "#5");
    assert.equal(
      logic.formatIssueReference(new IssueNumber(7), parent, parent),
      "#7",
    );
  });
  it("他リポジトリは owner/repo#N を返す", () => {
    assert.equal(
      logic.formatIssueReference(5, "Acme/Child-A", parent),
      "acme/child-a#5",
    );
  });
});
