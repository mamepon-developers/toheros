import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  CostDashboardInputDto,
  CostDashboardRunDto,
} from "../core/entities/dto/index.ts";
import { parseClaudeUsageLine } from "../core/entities/utility/ClaudeUsageLine.ts";
import { CountVo, IssueNumber, TextVo } from "../core/entities/vo/index.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { CostDashboardLogic } from "../src/logic/implement/CostDashboardLogic.ts";

const logic = new CostDashboardLogic(new BranchLogic());
const patterns = {
  projectBase: new TextVo("feature/base-issue-{{ISSUE_NUMBER}}"),
  issue: new TextVo("feature/issue-{{ISSUE_NUMBER}}"),
  childIssue: new TextVo("feature/issue-{{ISSUE_NUMBER}}"),
};
const stageCost = (
  stages: readonly { stage: TextVo; totalCostUsd: { getValue(): number } }[],
  name: string,
): number | undefined =>
  stages.find((x) => x.stage.getValue() === name)?.totalCostUsd.getValue();

const run = (
  runId: number,
  createdAt: string,
  headBranch: string,
  workflowName: string,
  lines: string[],
): CostDashboardRunDto => ({
  runId: new CountVo(runId),
  createdAt: new TextVo(createdAt),
  headBranch: new TextVo(headBranch),
  workflowName: new TextVo(workflowName),
  records: lines.map((l) => {
    const r = parseClaudeUsageLine(l);
    assert.ok(r);
    return r;
  }),
});

const mk = (
  runs: CostDashboardRunDto[],
  extra: Partial<CostDashboardInputDto> = {},
): CostDashboardInputDto => ({
  runs,
  relations: [
    {
      issueNumber: new IssueNumber(11),
      parentIssueNumber: new IssueNumber(10),
    },
  ],
  branchPatterns: patterns,
  ...extra,
});

const U = "[claude-usage] prompt=x total_cost_usd=1 num_turns=2";

describe("CostDashboardLogic", () => {
  it("0 件は 0 値の空結果を返す", () => {
    const r = logic.aggregate(mk([]));
    assert.equal(r.totals.totalCostUsd.getValue(), 0);
    assert.equal(r.totals.cacheReadRate.getValue(), 0);
    assert.equal(r.projects.length, 0);
    assert.equal(r.projectAverageCostUsd.getValue(), 0);
    assert.equal(r.issueAverageCostUsd.getValue(), 0);
  });

  it("新形式の行は issue / parent_issue で厳密に紐付く", () => {
    const r = logic.aggregate(
      mk([
        run(1, "2026-01-02T00:00:00Z", "main", "Reusable - AI Implementer", [
          `${U} stage=Implement issue=11 parent_issue=10`,
        ]),
      ]),
    );
    assert.equal(r.projects[0]?.projectNumber.getValue(), 10);
    assert.equal(r.projects[0]?.issues[0]?.issueNumber.getValue(), 11);
    assert.equal(stageCost(r.stages, "Implement"), 1);
  });

  it("旧形式は head_branch から補完し、親子マップで親へロールアップする", () => {
    const r = logic.aggregate(
      mk([
        run(
          1,
          "2026-01-02T00:00:00Z",
          "feature/issue-11",
          "Reusable - AI PR Reviser",
          [U],
        ),
        run(
          2,
          "2026-01-02T00:00:00Z",
          "feature/base-issue-10",
          "Reusable - AI Review Gate",
          [U],
        ),
        run(
          3,
          "2026-01-03T00:00:00Z",
          "feature/issue-99",
          "Reusable - AI Implementer",
          [U],
        ),
      ]),
    );
    assert.equal(r.projects.length, 1);
    assert.equal(r.projects[0]?.totals.totalCostUsd.getValue(), 2);
    assert.equal(r.projects[0]?.issues.length, 1);
    assert.equal(stageCost(r.projects[0]?.stages ?? [], "Revise"), 1);
    assert.equal(stageCost(r.projects[0]?.stages ?? [], "Review"), 1);
    assert.deepEqual(
      r.standaloneIssues.map((i) => i.issueNumber.getValue()),
      [99],
    );
    assert.equal(r.totals.runCount.getValue(), 3);
  });

  it("除外ワークフローと紐付け不能な実行は含まれない", () => {
    const r = logic.aggregate(
      mk([
        run(
          1,
          "2026-01-02T00:00:00Z",
          "feature/issue-11",
          "deploy-and-discover",
          [U],
        ),
        run(
          2,
          "2026-01-02T00:00:00Z",
          "feature/issue-11",
          "Reusable - Human Approve to Release",
          [U],
        ),
        run(3, "2026-01-02T00:00:00Z", "feature/issue-11", "translate-readme", [
          U,
        ]),
        run(4, "2026-01-02T00:00:00Z", "main", "Reusable - AI Implementer", [
          U,
        ]),
      ]),
    );
    assert.equal(r.totals.totalCostUsd.getValue(), 0);
    assert.equal(r.totals.runCount.getValue(), 0);
  });

  it("期間フィルタは境界日を含む", () => {
    const runs = [
      run(
        1,
        "2026-01-01T23:59:59Z",
        "feature/issue-5",
        "Reusable - AI Implementer",
        [U],
      ),
      run(
        2,
        "2026-01-02T00:00:00Z",
        "feature/issue-5",
        "Reusable - AI Implementer",
        [U],
      ),
      run(
        3,
        "2026-01-03T23:59:59Z",
        "feature/issue-5",
        "Reusable - AI Implementer",
        [U],
      ),
      run(
        4,
        "2026-01-04T00:00:00Z",
        "feature/issue-5",
        "Reusable - AI Implementer",
        [U],
      ),
    ];
    const r = logic.aggregate(
      mk(runs, {
        filter: {
          from: new TextVo("2026-01-02"),
          to: new TextVo("2026-01-03"),
        },
      }),
    );
    assert.equal(r.totals.runCount.getValue(), 2);
    assert.deepEqual(
      r.daily.map((d) => d.date.getValue()),
      ["2026-01-02", "2026-01-03"],
    );
  });

  it("project / issue 指定時は期間を無視して累計を返す", () => {
    const runs = [
      run(
        1,
        "2025-01-01T00:00:00Z",
        "feature/issue-11",
        "Reusable - AI Implementer",
        [U],
      ),
      run(
        2,
        "2026-06-01T00:00:00Z",
        "feature/base-issue-10",
        "Reusable - AI Review Gate",
        [U],
      ),
    ];
    const f = { from: new TextVo("2026-01-01"), to: new TextVo("2026-01-31") };
    assert.equal(
      logic
        .aggregate(mk(runs, { filter: { ...f, project: new IssueNumber(10) } }))
        .totals.totalCostUsd.getValue(),
      2,
    );
    assert.equal(
      logic
        .aggregate(mk(runs, { filter: { ...f, issue: new IssueNumber(11) } }))
        .totals.totalCostUsd.getValue(),
      1,
    );
  });

  it("stage 不明はワークフロー名から推定し、不能なら Other", () => {
    const r = logic.aggregate(
      mk([
        run(
          1,
          "2026-01-02T00:00:00Z",
          "feature/issue-5",
          "Reusable - AI Spec Writer",
          [U],
        ),
        run(
          2,
          "2026-01-02T00:00:00Z",
          "feature/issue-5",
          "Reusable - AI Project Decomposer",
          [U],
        ),
        run(3, "2026-01-02T00:00:00Z", "feature/issue-5", "something", [U]),
      ]),
    );
    assert.equal(stageCost(r.stages, "Spec"), 1);
    assert.equal(stageCost(r.stages, "Decompose"), 1);
    assert.equal(stageCost(r.stages, "Other"), 1);
  });

  it("トークン・キャッシュ読取率・平均を算出する", () => {
    const r = logic.aggregate(
      mk([
        run(
          1,
          "2026-01-02T00:00:00Z",
          "feature/issue-5",
          "Reusable - AI Implementer",
          [
            "[claude-usage] prompt=x total_cost_usd=3 num_turns=4 input_tokens=100 output_tokens=50 cache_read_input_tokens=300 cache_creation_input_tokens=100",
          ],
        ),
        run(
          2,
          "2026-01-02T00:00:00Z",
          "feature/issue-6",
          "Reusable - AI Implementer",
          [U],
        ),
      ]),
    );
    assert.equal(r.totals.cacheReadRate.getValue(), 0.6);
    assert.equal(r.totals.numTurns.getValue(), 6);
    assert.equal(r.totals.outputTokens.getValue(), 50);
    assert.equal(r.issueAverageCostUsd.getValue(), 2);
    assert.equal(r.projectAverageCostUsd.getValue(), 0);
  });
});
