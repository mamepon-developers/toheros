import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";

const START = "<!-- toheros:state-diagram:start -->";
const END = "<!-- toheros:state-diagram:end -->";
const logic = new StateTransitionLogic();

describe("renderReadmeStateDiagramMermaid", () => {
  it("決定論的で LF のみの flowchart LR コードブロックを返す", () => {
    const a = logic.renderReadmeStateDiagramMermaid();
    assert.equal(a, logic.renderReadmeStateDiagramMermaid());
    assert.ok(a.startsWith("```mermaid\nflowchart LR\n"));
    assert.ok(a.endsWith("\n```"));
    assert.ok(!a.includes("\r"));
  });
  it("8 ステータスすべてのノードを含む", () => {
    const a = logic.renderReadmeStateDiagramMermaid();
    for (const n of [
      "Backlog",
      "Project",
      "Ready",
      "InProgress",
      "InReview",
      "Release",
      "Done",
      "Wait",
    ]) {
      assert.ok(a.includes(`"${n}"`), n);
    }
  });
});

describe("README 状態遷移図の同期", () => {
  it("README.md のマーカー内が生成結果と完全一致する", () => {
    const readme = readFileSync("README.md", "utf8").replace(/\r\n/g, "\n");
    const s = readme.indexOf(START);
    const e = readme.indexOf(END);
    assert.ok(s >= 0, "開始マーカーが README.md にありません");
    assert.ok(e > s, "終了マーカーが README.md にありません");
    const inner = readme.slice(s + START.length, e).replace(/^\n|\n$/g, "");
    assert.equal(inner, logic.renderReadmeStateDiagramMermaid());
  });
});

describe("状態遷移表の実態整合", () => {
  it("project-decomposer の遷移元は Project のみ", () => {
    const rules = logic.getRulesForStage("project-decomposer");
    assert.deepEqual(
      rules.flatMap((r) => r.from.map((f) => f.getValue())),
      ["project"],
    );
  });
  it("advance-parent と deploy-and-loop はステータスを維持する", () => {
    const [ap] = logic.getRulesForStage("advance-parent");
    assert.equal(ap?.to.getValue(), "project");
    const [dl] = logic.getRulesForStage("deploy-and-loop");
    assert.equal(dl?.to.getValue(), "release");
  });
  it("kanban-sync の issues.closed は親 Project のみ Done、他は Release", () => {
    const rules = logic.getRulesForStage("kanban-sync");
    assert.equal(rules.length, 2);
    for (const r of rules) {
      const froms = r.from.map((f) => f.getValue());
      assert.equal(
        r.to.getValue(),
        froms.includes("project") ? "done" : "release",
      );
    }
    assert.deepEqual(
      rules[0]?.from.map((f) => f.getValue()),
      ["project"],
    );
  });
  it("図に spec-writer / kanban-sync / advance-parent の Wait 点線エッジが無い", () => {
    const dotted = logic
      .renderReadmeStateDiagramMermaid()
      .split("\n")
      .filter((l) => l.includes("-.->"));
    for (const l of dotted) {
      for (const s of ["spec-writer", "kanban-sync", "advance-parent"]) {
        assert.ok(!l.includes(s), l);
      }
    }
  });
});
