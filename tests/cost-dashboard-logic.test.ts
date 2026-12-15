import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  CostDashboardInputDto,
  CostDashboardRunDto,
} from "../core/entities/dto/index.ts";
import { parseClaudeUsageLine } from "../core/entities/utility/ClaudeUsageLine.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  PullRequestNumber,
  TextVo,
  UsdCostVo,
} from "../core/entities/vo/index.ts";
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

  it("日次アクティビティ（PR・重複排除コミット・変更行数・キャッシュ有無別トークン・PR 4区分）を連続日付で集計する", () => {
    const r = logic.aggregate(
      mk(
        [
          run(
            1,
            "2026-02-01T10:00:00Z",
            "feature/issue-11",
            "Reusable - AI Implementer",
            [
              "[claude-usage] prompt=implementer.md total_cost_usd=1.5 num_turns=5 input_tokens=120 output_tokens=80 cache_read_input_tokens=600 cache_creation_input_tokens=200 stage=Implement issue=11 parent_issue=10",
            ],
          ),
          run(
            2,
            "2026-02-03T09:00:00Z",
            "feature/base-issue-10",
            "Reusable - AI Review Gate",
            [
              "[claude-usage] prompt=review-judge.md total_cost_usd=0.25 num_turns=1 input_tokens=30 output_tokens=20 cache_read_input_tokens=100 cache_creation_input_tokens=50",
            ],
          ),
        ],
        {
          filter: {
            from: new TextVo("2026-02-01"),
            to: new TextVo("2026-02-03"),
          },
          pullRequests: [
            // 1. AIのみで完了 (2026-02-01)
            {
              number: new PullRequestNumber(1),
              createdAt: new TextVo("2026-02-01T11:00:00Z"),
              headBranch: new TextVo("feature/issue-11"),
              additions: new CountVo(100),
              deletions: new CountVo(20),
              isAiAuthor: new FlagVo(true),
              hasAiCommit: new FlagVo(true),
              hasHumanCommit: new FlagVo(false),
              hasHumanReview: new FlagVo(false),
              commits: [
                {
                  oid: new TextVo("sha-a1"),
                  committedAt: new TextVo("2026-02-01T10:55:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
              ],
            },
            // 2. AI開発・人間レビュー (2026-02-01)
            {
              number: new PullRequestNumber(2),
              createdAt: new TextVo("2026-02-01T15:00:00Z"),
              headBranch: new TextVo("feature/issue-21"),
              additions: new CountVo(50),
              deletions: new CountVo(10),
              isAiAuthor: new FlagVo(true),
              hasAiCommit: new FlagVo(true),
              hasHumanCommit: new FlagVo(false),
              hasHumanReview: new FlagVo(true),
              commits: [
                {
                  oid: new TextVo("sha-a2"),
                  committedAt: new TextVo("2026-02-01T14:50:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
              ],
            },
            // 3. AIと人間が開発（統合 PR: sha-a1 は重複排除され、変更行数は二重計上しない）+ 4. 人間が開発 (2026-02-03)
            {
              number: new PullRequestNumber(3),
              createdAt: new TextVo("2026-02-03T10:00:00Z"),
              headBranch: new TextVo("feature/base-issue-10"),
              additions: new CountVo(150),
              deletions: new CountVo(30),
              isAiAuthor: new FlagVo(true),
              hasAiCommit: new FlagVo(true),
              hasHumanCommit: new FlagVo(true),
              hasHumanReview: new FlagVo(true),
              commits: [
                {
                  oid: new TextVo("sha-a1"),
                  committedAt: new TextVo("2026-02-01T10:55:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
                {
                  oid: new TextVo("sha-h1"),
                  committedAt: new TextVo("2026-02-03T09:30:00Z"),
                  isAiAuthor: new FlagVo(false),
                },
              ],
            },
            {
              number: new PullRequestNumber(4),
              createdAt: new TextVo("2026-02-03T12:00:00Z"),
              headBranch: new TextVo("chore/manual-fix"),
              additions: new CountVo(40),
              deletions: new CountVo(5),
              isAiAuthor: new FlagVo(false),
              hasAiCommit: new FlagVo(false),
              hasHumanCommit: new FlagVo(true),
              hasHumanReview: new FlagVo(false),
              commits: [
                {
                  oid: new TextVo("sha-h2"),
                  committedAt: new TextVo("2026-02-03T11:50:00Z"),
                  isAiAuthor: new FlagVo(false),
                },
              ],
            },
          ],
        },
      ),
    );
    const act = r.dailyActivity ?? [];
    assert.deepEqual(
      act.map((d) => d.date.getValue()),
      ["2026-02-01", "2026-02-02", "2026-02-03"],
    );
    // Day 1: 2 leaf PRs (1 AI-only, 1 AI+HumanReview), 2 unique commits, 180 changed lines, 200 uncached tokens, 800 cached tokens
    assert.equal(act[0]?.pullRequestCount.getValue(), 2);
    assert.equal(act[0]?.leafPullRequestCount.getValue(), 2);
    assert.equal(act[0]?.projectPullRequestCount.getValue(), 0);
    assert.equal(act[0]?.commitCount.getValue(), 2);
    assert.equal(act[0]?.changedLines.getValue(), 180);
    assert.equal(act[0]?.uncachedTokens.getValue(), 200);
    assert.equal(act[0]?.cachedTokens.getValue(), 800);
    assert.equal(act[0]?.prAiOnlyCount.getValue(), 1);
    assert.equal(act[0]?.prAiDevHumanReviewCount.getValue(), 1);
    assert.equal(act[0]?.prAiAndHumanDevCount.getValue(), 0);
    assert.equal(act[0]?.prHumanOnlyCount.getValue(), 0);

    // Day 2: empty calendar day filled with 0s
    assert.equal(act[1]?.pullRequestCount.getValue(), 0);
    assert.equal(act[1]?.totalCostUsd.getValue(), 0);

    // Day 3: 1 project integration PR (AI+Human) + 1 leaf human PR
    // Toheros-only dailyActivity counts only PR 3 (integration PR: 1 PR, 0 leaf commits, 0 leaf lines),
    // while PR share breakdown counts both PR 3 (AI+Human) and PR 4 (Human-only)
    assert.equal(act[2]?.pullRequestCount.getValue(), 1);
    assert.equal(act[2]?.leafPullRequestCount.getValue(), 0);
    assert.equal(act[2]?.projectPullRequestCount.getValue(), 1);
    assert.equal(act[2]?.commitCount.getValue(), 0);
    assert.equal(act[2]?.changedLines.getValue(), 0);
    assert.equal(act[2]?.uncachedTokens.getValue(), 50);
    assert.equal(act[2]?.cachedTokens.getValue(), 150);
    assert.equal(act[2]?.prAiOnlyCount.getValue(), 0);
    assert.equal(act[2]?.prAiDevHumanReviewCount.getValue(), 0);
    assert.equal(act[2]?.prAiAndHumanDevCount.getValue(), 1);
    assert.equal(act[2]?.prHumanOnlyCount.getValue(), 1);
    assert.equal(act[0]?.stageImplementUsd?.getValue(), 1.5);
    assert.equal(act[2]?.stageReviewUsd?.getValue(), 0.25);
    assert.equal(r.summary?.aiAdditions?.getValue(), 150);
    assert.equal(r.summary?.aiDeletions?.getValue(), 30);
    assert.equal(r.summary?.humanAdditions?.getValue(), 40);
    assert.equal(r.summary?.humanDeletions?.getValue(), 5);
    assert.equal(r.summary?.totalAdditions.getValue(), 190);
    assert.equal(r.summary?.totalDeletions.getValue(), 35);
    assert.equal(
      r.summary?.periodLabel.getValue(),
      "2026-02-01 〜 2026-02-03 (3日間)",
    );
  });

  it("enablePrediction 指定時に未計測 runAgent・ログ導入前 AI PR を実測基準および anthropicDaily で予測補完し達成数を集計する", () => {
    const r = logic.aggregate(
      mk(
        [
          // 実測済みの v2.11.0+ Implement サンプル（基準学習用）
          run(
            10,
            "2026-02-04T10:00:00Z",
            "feature/issue-11",
            "Reusable - AI Implementer",
            [
              "[claude-usage] prompt=implementer.md total_cost_usd=0.4 num_turns=10 input_tokens=20 output_tokens=8000 cache_read_input_tokens=400000 cache_creation_input_tokens=30000 stage=Implement issue=11 parent_issue=10",
              "[claude-usage] prompt=acceptance-checker.md total_cost_usd=0.01 num_turns=1 input_tokens=2 output_tokens=500 cache_read_input_tokens=1000 cache_creation_input_tokens=5000 stage=Implement issue=11 parent_issue=10",
            ],
          ),
          // v2.11.0 以前の部分計測 Implement（acceptance-checker のみ記録・implementer 未記録）
          run(
            11,
            "2026-02-02T10:00:00Z",
            "feature/issue-21",
            "Reusable - AI Implementer",
            [
              "[claude-usage] prompt=acceptance-checker.md total_cost_usd=0.01 num_turns=1 input_tokens=2 output_tokens=500 cache_read_input_tokens=1000 cache_creation_input_tokens=5000",
            ],
          ),
        ],
        {
          enablePrediction: new FlagVo(true),
          filter: {
            from: new TextVo("2026-02-01"),
            to: new TextVo("2026-02-04"),
          },
          issueStates: [
            {
              issueNumber: new IssueNumber(10),
              isClosed: new FlagVo(true),
              closedAt: new TextVo("2026-02-04T18:00:00Z"),
              isProject: new FlagVo(true),
            },
            {
              issueNumber: new IssueNumber(11),
              isClosed: new FlagVo(true),
              closedAt: new TextVo("2026-02-04T12:00:00Z"),
              isProject: new FlagVo(false),
            },
            {
              issueNumber: new IssueNumber(21),
              isClosed: new FlagVo(true),
              closedAt: new TextVo("2026-02-02T12:00:00Z"),
              isProject: new FlagVo(false),
            },
          ],
          pullRequests: [
            // ログ導入前 (2026-02-01) の AI PR（実測ログ 0 件 -> Spec / Implement / Review 等を予測補完）
            {
              number: new PullRequestNumber(100),
              createdAt: new TextVo("2026-02-01T08:00:00Z"),
              mergedAt: new TextVo("2026-02-01T09:00:00Z"),
              headBranch: new TextVo("feature/issue-30"),
              additions: new CountVo(200),
              deletions: new CountVo(50),
              isAiAuthor: new FlagVo(true),
              hasAiCommit: new FlagVo(true),
              hasHumanCommit: new FlagVo(false),
              hasHumanReview: new FlagVo(false),
              commits: [],
            },
          ],
          anthropicDaily: [
            {
              date: new TextVo("2026-02-03"),
              totalCostUsd: new UsdCostVo(2.5),
              uncachedInputTokens: new CountVo(100),
              outputTokens: new CountVo(5000),
              cacheReadInputTokens: new CountVo(200000),
              cacheCreationInputTokens: new CountVo(20000),
            },
          ],
        },
      ),
    );
    assert.ok((r.summary?.predictedRecordCount.getValue() ?? 0) >= 4);
    assert.equal(r.summary?.usedAnthropicApi.getValue(), true);
    assert.equal(r.summary?.completedProjectCount.getValue(), 1);
    assert.equal(r.summary?.completedIssueCount.getValue(), 3);
    assert.equal(
      +(r.summary?.measuredTotals.totalCostUsd.getValue() ?? 0).toFixed(4),
      0.42,
    );
    assert.ok(r.totals.totalCostUsd.getValue() > 3.0);
    const act = r.dailyActivity ?? [];
    // 2026-02-01: pre-logging AI PR imputed > $0
    assert.ok((act[0]?.totalCostUsd.getValue() ?? 0) > 0.3);
    assert.equal(act[0]?.measuredCostUsd?.getValue(), 0);
    // 2026-02-02: acceptance-checker ($0.01) + imputed implementer ($0.4) = $0.41
    assert.ok((act[1]?.totalCostUsd.getValue() ?? 0) >= 0.4);
    assert.equal(act[1]?.measuredCostUsd?.getValue(), 0.01);
    // 2026-02-03: calibrated to Anthropic API $2.50
    assert.equal(act[2]?.totalCostUsd.getValue(), 2.5);
    assert.equal(act[2]?.uncachedTokens.getValue(), 5100);
    assert.equal(act[2]?.cachedTokens.getValue(), 220000);
  });

  it("Project / Issue ごとの変更行数・重複排除コミット数と、滞留時間込みの工程別実経過リードタイムを集計する", () => {
    const r = logic.aggregate(
      mk(
        [
          run(
            1,
            "2026-03-01T10:00:00Z",
            "develop",
            "Reusable - AI Project Decomposer",
            [
              "[claude-usage] prompt=project-decomposer.md total_cost_usd=0.1 num_turns=2 duration_ms=40000 stage=Decompose issue=10",
            ],
          ),
          run(
            2,
            "2026-03-01T10:05:00Z",
            "develop",
            "Reusable - AI Spec Writer",
            [
              "[claude-usage] prompt=spec-writer.md total_cost_usd=0.05 num_turns=2 duration_ms=30000 stage=Spec issue=11 parent_issue=10",
            ],
          ),
          run(
            3,
            "2026-03-01T10:15:00Z",
            "develop",
            "Reusable - AI Implementer",
            [
              "[claude-usage] prompt=implementer.md total_cost_usd=0.3 num_turns=6 duration_ms=90000 stage=Implement issue=11 parent_issue=10",
            ],
          ),
          run(
            4,
            "2026-03-01T10:26:00Z",
            "feature/issue-11",
            "Reusable - AI Review Gate",
            [
              "[claude-usage] prompt=review-judge.md total_cost_usd=0.03 num_turns=1 duration_ms=10000 stage=Review issue=11 parent_issue=10",
            ],
          ),
          run(
            5,
            "2026-03-01T10:35:00Z",
            "feature/issue-11",
            "Reusable - AI PR Reviser",
            [
              "[claude-usage] prompt=pr-reviser.md total_cost_usd=0.2 num_turns=4 duration_ms=60000 stage=Revise issue=11 parent_issue=10",
            ],
          ),
          run(
            6,
            "2026-03-01T11:00:00Z",
            "feature/issue-50",
            "Reusable - AI Implementer",
            [
              "[claude-usage] prompt=implementer.md total_cost_usd=0.25 num_turns=5 duration_ms=70000 stage=Implement issue=50",
            ],
          ),
        ],
        {
          filter: {
            from: new TextVo("2026-03-01"),
            to: new TextVo("2026-03-01"),
          },
          pullRequests: [
            {
              number: new PullRequestNumber(11),
              createdAt: new TextVo("2026-03-01T10:25:00Z"),
              mergedAt: new TextVo("2026-03-01T10:45:00Z"),
              headBranch: new TextVo("feature/issue-11"),
              additions: new CountVo(120),
              deletions: new CountVo(30),
              isAiAuthor: new FlagVo(true),
              hasAiCommit: new FlagVo(true),
              hasHumanCommit: new FlagVo(false),
              hasHumanReview: new FlagVo(false),
              commits: [
                {
                  oid: new TextVo("sha-c1"),
                  committedAt: new TextVo("2026-03-01T10:24:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
                {
                  oid: new TextVo("sha-c2"),
                  committedAt: new TextVo("2026-03-01T10:39:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
              ],
            },
            {
              number: new PullRequestNumber(12),
              createdAt: new TextVo("2026-03-01T10:50:00Z"),
              mergedAt: new TextVo("2026-03-01T11:00:00Z"),
              headBranch: new TextVo("feature/base-issue-10"),
              additions: new CountVo(120),
              deletions: new CountVo(30),
              isAiAuthor: new FlagVo(true),
              hasAiCommit: new FlagVo(true),
              hasHumanCommit: new FlagVo(true),
              hasHumanReview: new FlagVo(true),
              commits: [
                {
                  oid: new TextVo("sha-c1"),
                  committedAt: new TextVo("2026-03-01T10:24:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
                {
                  oid: new TextVo("sha-c2"),
                  committedAt: new TextVo("2026-03-01T10:39:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
                {
                  oid: new TextVo("sha-p1"),
                  committedAt: new TextVo("2026-03-01T10:49:00Z"),
                  isAiAuthor: new FlagVo(false),
                },
              ],
            },
            {
              number: new PullRequestNumber(50),
              createdAt: new TextVo("2026-03-01T11:10:00Z"),
              mergedAt: new TextVo("2026-03-01T11:20:00Z"),
              headBranch: new TextVo("feature/issue-50"),
              additions: new CountVo(40),
              deletions: new CountVo(10),
              isAiAuthor: new FlagVo(true),
              hasAiCommit: new FlagVo(true),
              hasHumanCommit: new FlagVo(false),
              hasHumanReview: new FlagVo(true),
              commits: [
                {
                  oid: new TextVo("sha-s1"),
                  committedAt: new TextVo("2026-03-01T11:09:00Z"),
                  isAiAuthor: new FlagVo(true),
                },
              ],
            },
          ],
        },
      ),
    );

    const proj = r.projects[0];
    assert.ok(proj);
    // Project #10: leaf PR lines (120+30=150) & leaf PR commits (sha-c1, sha-c2 = 2), not double-counted with integration PR
    assert.equal(proj.additions?.getValue(), 120);
    assert.equal(proj.deletions?.getValue(), 30);
    assert.equal(proj.changedLines?.getValue(), 150);
    assert.equal(proj.commitCount?.getValue(), 2);
    // Child Issue #11: 150 lines, 2 commits
    assert.equal(proj.issues[0]?.changedLines?.getValue(), 150);
    assert.equal(proj.issues[0]?.commitCount?.getValue(), 2);
    // Standalone Issue #50: 50 lines (+40/-10), 1 commit
    assert.equal(r.standaloneIssues[0]?.additions?.getValue(), 40);
    assert.equal(r.standaloneIssues[0]?.deletions?.getValue(), 10);
    assert.equal(r.standaloneIssues[0]?.changedLines?.getValue(), 50);
    assert.equal(r.standaloneIssues[0]?.commitCount?.getValue(), 1);

    // Wall-clock elapsed lead time on 2026-03-01:
    // Decompose: 10:00 -> 10:05 = 300s
    // Spec (#11): 10:05 -> 10:15 = 600s
    // Implement (#11: 10:15->10:25=600s, #50: 11:00->11:10=600s) = 1200s
    // Review (#11: 10:25->10:26 + 10:26->10:35 = 600s, #10 PR12: 10:50->11:00 = 600s, #50: 11:10->11:20 = 600s) = 1800s
    // Revise (#11: 10:35->10:45 = 600s) = 600s
    const day = r.dailyActivity?.[0];
    assert.ok(day);
    assert.equal(day.stageDecomposeSec?.getValue(), 300);
    assert.equal(day.stageSpecSec?.getValue(), 600);
    assert.equal(day.stageImplementSec?.getValue(), 1200);
    assert.equal(day.stageReviewSec?.getValue(), 1800);
    assert.equal(day.stageReviseSec?.getValue(), 600);
    assert.equal(day.stageOtherSec?.getValue(), 0);
  });

  it("旧ブランチ命名・pr番号逆引き・未マージPR差分除外・人間/AI差分の分離・実測平均算出に対応する", () => {
    const r = logic.aggregate({
      runs: [
        // develop 上で起動した PR Reviser（issue 無し・pr=201 からの逆引き）
        run(1, "2026-04-02T10:00:00Z", "develop", "Reusable - AI PR Reviser", [
          "[claude-usage] prompt=pr-reviser.md total_cost_usd=0.6 num_turns=8 input_tokens=20 output_tokens=2000 cache_read_input_tokens=100000 cache_creation_input_tokens=10000 pr=201",
        ]),
      ],
      relations: [
        {
          issueNumber: new IssueNumber(49),
          parentIssueNumber: new IssueNumber(45),
        },
        {
          issueNumber: new IssueNumber(50),
          parentIssueNumber: new IssueNumber(45),
        },
      ],
      branchPatterns: patterns,
      enablePrediction: new FlagVo(true),
      filter: {
        from: new TextVo("2026-04-01"),
        to: new TextVo("2026-04-02"),
      },
      pullRequests: [
        // 旧 ai/issue-* ブランチの AI PR（マージ済み -> 予測補完・行数・コミット計上対象）
        {
          number: new PullRequestNumber(200),
          createdAt: new TextVo("2026-04-01T09:00:00Z"),
          mergedAt: new TextVo("2026-04-01T10:00:00Z"),
          headBranch: new TextVo("ai/issue-49"),
          additions: new CountVo(180),
          deletions: new CountVo(20),
          isAiAuthor: new FlagVo(true),
          hasAiCommit: new FlagVo(true),
          hasHumanCommit: new FlagVo(false),
          hasHumanReview: new FlagVo(false),
          commits: [
            {
              oid: new TextVo("leaf-sha-49"),
              committedAt: new TextVo("2026-04-01T08:55:00Z"),
              isAiAuthor: new FlagVo(true),
            },
          ],
        },
        // 同一 Project 配下の人間実装の子 Issue PR（コスト $0 で子行に並び、Issue 平均を薄めない）
        {
          number: new PullRequestNumber(202),
          createdAt: new TextVo("2026-04-01T11:00:00Z"),
          mergedAt: new TextVo("2026-04-01T12:00:00Z"),
          headBranch: new TextVo("feature/issue-50"),
          additions: new CountVo(300),
          deletions: new CountVo(50),
          isAiAuthor: new FlagVo(false),
          hasAiCommit: new FlagVo(false),
          hasHumanCommit: new FlagVo(true),
          hasHumanReview: new FlagVo(false),
          commits: [
            {
              oid: new TextVo("leaf-sha-50"),
              committedAt: new TextVo("2026-04-01T10:55:00Z"),
              isAiAuthor: new FlagVo(false),
            },
          ],
        },
        // 旧 ai/project-* 統合 PR（別 SHA の Squash コミットや変更行数は二重計上しない）
        {
          number: new PullRequestNumber(203),
          createdAt: new TextVo("2026-04-01T13:00:00Z"),
          mergedAt: new TextVo("2026-04-01T14:00:00Z"),
          headBranch: new TextVo("ai/project-45"),
          additions: new CountVo(480),
          deletions: new CountVo(70),
          isAiAuthor: new FlagVo(true),
          hasAiCommit: new FlagVo(true),
          hasHumanCommit: new FlagVo(true),
          hasHumanReview: new FlagVo(true),
          commits: [
            {
              oid: new TextVo("squash-sha-49"),
              committedAt: new TextVo("2026-04-01T10:00:00Z"),
              isAiAuthor: new FlagVo(true),
            },
            {
              oid: new TextVo("squash-sha-50"),
              committedAt: new TextVo("2026-04-01T12:00:00Z"),
              isAiAuthor: new FlagVo(false),
            },
          ],
        },
        // pr=201 の逆引き先 PR（closingIssuesReferences 相当の linkedIssueNumber=90）
        {
          number: new PullRequestNumber(201),
          createdAt: new TextVo("2026-04-02T09:00:00Z"),
          mergedAt: new TextVo("2026-04-02T11:00:00Z"),
          headBranch: new TextVo("custom/branch-without-number"),
          linkedIssueNumber: new IssueNumber(90),
          additions: new CountVo(60),
          deletions: new CountVo(10),
          isAiAuthor: new FlagVo(true),
          hasAiCommit: new FlagVo(true),
          hasHumanCommit: new FlagVo(false),
          hasHumanReview: new FlagVo(true),
          commits: [
            {
              oid: new TextVo("leaf-sha-90"),
              committedAt: new TextVo("2026-04-02T08:55:00Z"),
              isAiAuthor: new FlagVo(true),
            },
          ],
        },
        // 未マージで閉じられた PR（mergedAt: null -> 変更行数・コミット数ともに加算しない）
        {
          number: new PullRequestNumber(204),
          createdAt: new TextVo("2026-04-02T12:00:00Z"),
          mergedAt: null,
          headBranch: new TextVo("feature/issue-91"),
          additions: new CountVo(9999),
          deletions: new CountVo(8888),
          isAiAuthor: new FlagVo(false),
          hasAiCommit: new FlagVo(false),
          hasHumanCommit: new FlagVo(true),
          hasHumanReview: new FlagVo(false),
          commits: [
            {
              oid: new TextVo("unmerged-sha-91"),
              committedAt: new TextVo("2026-04-02T11:55:00Z"),
              isAiAuthor: new FlagVo(false),
            },
          ],
        },
      ],
    });

    // pr=201 -> linkedIssueNumber=90 が単体 Issue #90 として実測計上される
    const solo90 = r.standaloneIssues.find(
      (i) => i.issueNumber.getValue() === 90,
    );
    assert.ok(solo90);
    assert.equal(solo90.totals.totalCostUsd.getValue(), 0.6);
    assert.equal(solo90.measuredTotals?.totalCostUsd.getValue(), 0.6);

    // Project #45 が旧ブランチ ai/issue-49 / ai/project-45 から復元され、Toheros 開発の子 #49 のみが集計対象となる（人間実装 #50 は人間差分へ分離）
    const proj45 = r.projects.find((p) => p.projectNumber.getValue() === 45);
    assert.ok(proj45);
    assert.deepEqual(
      proj45.issues.map((i) => i.issueNumber.getValue()),
      [49],
    );
    // Project #45 の行数は AI 子 #49 (200) のみ、コミット数も AI 子 PR の 1 件のみ（人間 PR #202 や統合 PR #203 の Squash コミットは含めない）
    assert.equal(proj45.changedLines?.getValue(), 200);
    assert.equal(proj45.commitCount?.getValue(), 1);

    // 未マージ PR #204 (+9999/-8888, unmerged-sha-91) と統合 PR #203 の Squash コミットは除外され、人間差分と AI 差分が分離集計される
    assert.equal(r.summary?.aiAdditions?.getValue(), 240);
    assert.equal(r.summary?.aiDeletions?.getValue(), 30);
    assert.equal(r.summary?.humanAdditions?.getValue(), 300);
    assert.equal(r.summary?.humanDeletions?.getValue(), 50);
    assert.equal(r.summary?.totalAdditions.getValue(), 540);
    assert.equal(r.summary?.totalDeletions.getValue(), 80);
    assert.deepEqual(
      (r.dailyActivity ?? []).map((d) => d.commitCount.getValue()),
      [1, 1],
    );
    assert.deepEqual(
      (r.dailyActivity ?? []).map((d) => d.prHumanOnlyCount.getValue()),
      [1, 1],
    );

    // 実測のみの平均は実測が存在する Issue (#90: $0.60) のみで算出される
    assert.equal(r.summary?.measuredIssueAverageCostUsd?.getValue(), 0.6);
    assert.equal(r.summary?.measuredProjectAverageCostUsd?.getValue(), 0);
  });
});
