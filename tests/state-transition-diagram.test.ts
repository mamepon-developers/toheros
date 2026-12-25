import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  KanbanStatus,
  RepositoryHierarchyRoleVo,
} from "../core/entities/vo/index.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";

const logic = new StateTransitionLogic();

describe("renderReadmeStateDiagramMermaid", () => {
  it("決定論的で LF のみの flowchart LR コードブロックを返す", () => {
    const a = logic.renderReadmeStateDiagramMermaid();
    assert.equal(a, logic.renderReadmeStateDiagramMermaid());
    assert.ok(a.startsWith("```mermaid\nflowchart LR\n"));
    assert.ok(a.endsWith("\n```"));
    assert.ok(!a.includes("\r"));
  });
  it("8 ステータスすべてのノードを含む（既定 child = TaskGroup、parent = ProjectGroup）", () => {
    const a = logic.renderReadmeStateDiagramMermaid();
    for (const n of [
      "Backlog",
      "TaskGroup",
      "Ready",
      "InProgress",
      "InReview",
      "Release",
      "Done",
      "Wait",
    ]) {
      assert.ok(a.includes(`"${n}"`), n);
    }
    const parentDiag = logic.renderReadmeStateDiagramMermaid(
      RepositoryHierarchyRoleVo.Parent,
    );
    assert.ok(parentDiag.includes('"ProjectGroup"'));
    assert.ok(parentDiag.includes('B ==>|"👤 status:projectgroup"| PRJ'));
  });
});

describe("状態遷移表の実態整合", () => {
  it("project-decomposer の遷移元は ProjectGroup / TaskGroup / Sync のみ", () => {
    const rules = logic.getRulesForStage("project-decomposer");
    assert.deepEqual(
      rules.flatMap((r) => r.from.map((f) => f.getValue())),
      ["projectgroup", "taskgroup", "sync"],
    );
  });
  it("advance-parent と deploy-and-loop はステータスを維持する", () => {
    const apRules = logic.getRulesForStage("advance-parent");
    assert.deepEqual(
      apRules.map((r) => r.to.getValue()),
      ["projectgroup", "taskgroup", "sync"],
    );
    const [dl] = logic.getRulesForStage("deploy-and-loop");
    assert.equal(dl?.to.getValue(), "release");
  });
  it("kanban-sync の issues.closed は親 ProjectGroup / TaskGroup のみ Done、Sync を含む他は Release", () => {
    const rules = logic
      .getRulesForStage("kanban-sync")
      .filter((r) => r.on.getValue() === "issues.closed");
    assert.equal(rules.length, 2);
    for (const r of rules) {
      const froms = r.from.map((f) => f.getValue());
      assert.equal(
        r.to.getValue(),
        froms.includes("projectgroup") ? "done" : "release",
      );
    }
    assert.deepEqual(
      rules[0]?.from.map((f) => f.getValue()),
      ["projectgroup", "taskgroup"],
    );
    assert.ok(rules[1]?.from.some((f) => f.equals(KanbanStatus.Sync)));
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
  it("implementer と revise-pr は InProgress を経由して InReview へ遷移し、InProgress からの Wait 退避エッジを持つ", () => {
    const diagram = logic.renderReadmeStateDiagramMermaid();
    assert.ok(diagram.includes('RD -->|"🤖 3. implementer"| IP'));
    assert.ok(diagram.includes('IR -->|"🤖 5. revise-pr"| IP'));
    assert.ok(diagram.includes('W -->|"🤖 5. revise-pr"| IP'));
    assert.ok(
      diagram.includes('IP -->|"🤖 3. implementer<br/>🤖 5. revise-pr"| IR'),
    );
    assert.ok(
      diagram.includes('IP -.->|"🤖 3. implementer<br/>🤖 5. revise-pr"| W'),
    );
    assert.ok(!diagram.includes('RD -->|"🤖 3. implementer"| IR'));

    logic.assertValidTransition(
      "implementer",
      KanbanStatus.Ready,
      KanbanStatus.InProgress,
    );
    logic.assertValidTransition(
      "implementer",
      KanbanStatus.InProgress,
      KanbanStatus.InReview,
    );
    logic.assertValidTransition(
      "implementer",
      KanbanStatus.InProgress,
      KanbanStatus.Wait,
    );
    logic.assertValidTransition(
      "revise-pr",
      KanbanStatus.InReview,
      KanbanStatus.InProgress,
    );
    logic.assertValidTransition(
      "revise-pr",
      KanbanStatus.Wait,
      KanbanStatus.InProgress,
    );
    logic.assertValidTransition(
      "revise-pr",
      KanbanStatus.InProgress,
      KanbanStatus.InReview,
    );
    logic.assertValidTransition(
      "revise-pr",
      KanbanStatus.InProgress,
      KanbanStatus.Wait,
    );
  });
  it("図から kanban-sync を除き、人間操作（==> + 👤）と番号付きワークフロー（--> / -.-> + 🤖 <番号>.）を区別して描く", () => {
    const diagram = logic.renderReadmeStateDiagramMermaid();
    assert.ok(!diagram.includes("kanban-sync"), diagram);
    assert.ok(diagram.includes('B ==>|"👤 status:taskgroup"| PRJ'));
    assert.ok(diagram.includes('B ==>|"👤 status:ready"| RD'));
    assert.ok(diagram.includes('W ==>|"👤 status:taskgroup"| PRJ'));
    assert.ok(diagram.includes('W ==>|"👤 status:ready"| RD'));
    assert.ok(diagram.includes('PRJ ==>|"👤 Close → status:done"| DN'));
    assert.ok(
      diagram.includes(
        'PRJ -->|"🤖 1. project-decomposer<br/>🤖 6/7/9. advance-parent"| PRJ',
      ),
    );
    assert.ok(
      diagram.includes(
        'PRJ -->|"🤖 6. approve-release<br/>🤖 6/7/9. advance-parent"| DN',
      ),
    );
    assert.ok(
      diagram.includes(
        'IR -.->|"🤖 4. review-gate<br/>🤖 5. revise-pr<br/>🤖 6. approve-release<br/>🤖 7. auto-merge-gate3"| W',
      ),
    );

    for (const line of diagram.split("\n")) {
      if (line.includes("==>")) {
        assert.ok(line.includes("👤 "), line);
        assert.ok(!line.includes("🤖 "), line);
      } else if (line.includes("-->") || line.includes("-.->")) {
        assert.match(line, /🤖 \d+(?:\/\d+)*\. /, line);
        assert.ok(!line.includes("👤 "), line);
      }
    }

    for (const from of [KanbanStatus.Backlog, KanbanStatus.Wait]) {
      for (const to of [
        KanbanStatus.Ready,
        KanbanStatus.ProjectGroup,
        KanbanStatus.TaskGroup,
      ]) {
        logic.assertValidTransition("kanban-sync", from, to);
      }
    }
  });
  it("親 Project の統合 PR マージ後 (approve-release: pull_request.closed) は Wait 点線エッジを描かない", () => {
    const diagram = logic.renderReadmeStateDiagramMermaid();
    assert.ok(diagram.includes('PRJ -.->|"🤖 1. project-decomposer"| W'));
    assert.ok(!diagram.includes('PRJ -.->|"🤖 6. approve-release'));
  });
  it("カンバンのカラム順（TaskGroup → Backlog → Ready → InProgress → InReview → Release → Wait → Done）でノード宣言と不可視レイアウト順を整列する", () => {
    const diagram = logic.renderReadmeStateDiagramMermaid();
    const lines = diagram.split("\n");
    assert.deepEqual(lines.slice(2, 11), [
      '    PRJ["TaskGroup"]',
      '    B["Backlog"]',
      '    RD["Ready"]',
      '    IP["InProgress"]',
      '    IR["InReview"]',
      '    REL["Release"]',
      '    W["Wait"]',
      '    DN["Done"]',
      "    PRJ ~~~ B ~~~ RD ~~~ IP ~~~ IR ~~~ REL ~~~ W ~~~ DN",
    ]);
  });
});
