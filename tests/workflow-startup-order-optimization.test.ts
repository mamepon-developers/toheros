import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { THINK_RESULT_SCHEMA_VERSION } from "../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  ShellExecutor,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  FlagVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TagBranchPatternVo,
  TextVo,
  ThinkResultStatusVo,
  TitleVo,
  TransitionEventVo,
  VersionBumpVo,
} from "../core/entities/vo/index.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import type { IClientBoardApi } from "../src/client/interfaces/IClientBoardApi.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import { ImplementThinkHandler } from "../src/handler/implement/ImplementThinkHandler.ts";
import { PromoteReleaseHandler } from "../src/handler/implement/PromoteReleaseHandler.ts";
import type { IImplementApplyHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import { PullRequestPresenter } from "../src/presenter/implement/PullRequestPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { buildBoardConfig } from "./helpers/di-policy-adapters.ts";
import { runEvaluateGate } from "./helpers/evaluateGateFlow.ts";
import {
  createEvaluateGateContext,
  createImplementContext,
  createMockClientBoardApi,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
  createPromoteReleaseContext,
  createPromoteReleaseReloadableContext,
} from "./helpers/mocks.ts";
import { parseWorkflowYaml } from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const repo = new RepositorySlug("mamepon-developers/toheros");
const kanbanLogic = new KanbanLogic();
const configLogic = new ConfigLogic(new BranchLogic());

describe("ワークフロー起動順序・重複排除・4階層連鎖の最適化検証", () => {
  it("caller workflows: project-decomposer は opened を除外し、spec-writer は非 Backlog ステータスを除外し、kanban-sync は Bot を除外する", () => {
    const readWf = (f: string) =>
      readFileSync(join(REPO_ROOT, ".github", "workflows", f), "utf8");

    const pd = readWf("issue-decompose-project.yml");
    assert.match(pd, /types:\s*\[labeled\]/);
    assert.doesNotMatch(pd, /\bopened\b/);

    const sw = readWf("issue-write-spec.yml");
    for (const excluded of [
      "human-decision-required",
      "status:projectgroup",
      "status:taskgroup",
      "status:ready",
      "status:inprogress",
      "status:inreview",
      "status:release",
      "status:wait",
      "status:done",
    ]) {
      assert.ok(
        sw.includes(
          `!contains(github.event.issue.labels.*.name, '${excluded}')`,
        ),
        `issue-write-spec.yml must exclude ${excluded}`,
      );
    }

    const ks = readWf("board-sync.yml");
    assert.ok(ks.includes("!endsWith(github.event.sender.login, '[bot]')"));
    assert.ok(ks.includes("github.event.sender.type != 'Bot'"));

    const ar = readWf("release-promote.yml");
    assert.match(ar, /pull_request:\s*\n\s+types:\s*\[closed\]/);
    assert.ok(ar.includes("github.event.pull_request.merged == true"));
  });

  it("run-stage/action.yml は STAGE_EVENT_ACTION に github.event.action フォールバックを渡し resolve-lock が実イベントを解決する", () => {
    const actionYml = readFileSync(
      join(REPO_ROOT, ".github", "actions", "run-stage", "action.yml"),
      "utf8",
    );
    const parsed = parseWorkflowYaml(actionYml);
    assert.ok(parsed);
    assert.match(
      actionYml,
      /STAGE_EVENT_ACTION:\s*\$\{\{\s*inputs\.event-action\s*\|\|\s*github\.event\.action\s*\}\}/,
    );

    const logic = new StateTransitionLogic();
    for (const evName of [
      "pull_request.opened",
      "pull_request.synchronize",
      "pull_request.labeled",
    ] as const) {
      const res = logic.evaluateTransition({
        stage: "review-gate",
        event: new TransitionEventVo(evName),
        currentStatus: KanbanStatus.InReview,
        actorTrusted: true,
      });
      assert.equal(res.outcome.getValue(), "accepted", evName);
    }
    const untrustedGate3 = logic.evaluateTransition({
      stage: "auto-merge-gate3",
      event: new TransitionEventVo("pull_request.labeled"),
      currentStatus: KanbanStatus.InReview,
      actorTrusted: false,
    });
    assert.equal(untrustedGate3.outcome.getValue(), "skipped_untrusted");
  });

  it("案 B: KanbanPresenter.syncIssueLabels は board 指定時にラベル更新と同一プロセスで Projects v2 ボードも同期する", async () => {
    const updates: string[] = [];
    const labelApi: IClientLabelApi = {
      ensureLabel: async () => {},
      addLabels: async (_r, _n, ls) => {
        updates.push(`label:${ls.join(",")}`);
      },
      setLabels: async () => {},
      removeLabel: async () => {},
      listLabels: async () => [],
    };
    const issueApi = {
      getIssue: async (_r: RepositorySlug, num: IssueNumber) => ({
        issueNumber: num,
        nodeId: new TextVo("I_100"),
        labels: [new LabelName("AI")],
      }),
    } as unknown as IClientIssueApi;
    const boardApi: IClientBoardApi = createMockClientBoardApi({
      resolveBoard: async () => ({
        id: new TextVo("PVT_1"),
        number: new CountVo(1),
        fields: [
          {
            id: new TextVo("F_STATUS"),
            name: new TitleVo("Status"),
            options: [
              { id: new TextVo("OPT_INREVIEW"), name: new TitleVo("InReview") },
            ],
          },
        ],
      }),
      findItemId: async () => new TextVo("PVTI_100"),
      addItem: async () => ({
        added: new FlagVo(true),
        itemId: new TextVo("PVTI_100"),
        conflictReason: null,
      }),
      updateSingleSelectField: async (u) => {
        updates.push(`board:${u.fieldId.getValue()}=${u.optionId.getValue()}`);
      },
    });
    const presenter = new KanbanPresenter(labelApi, boardApi, issueApi);
    await presenter.syncIssueLabels({
      repository: repo,
      issueNumber: new IssueNumber(100),
      board: buildBoardConfig({ owner: "org", projectNumber: 1 }),
      status: KanbanStatus.InReview,
    });
    assert.deepEqual(updates, [
      "label:status:inreview",
      "board:F_STATUS=OPT_INREVIEW",
    ]);
  });

  it("統一仕様: shouldExplicitlyCloseLinkedIssueAfterMerge は親統合ブランチおよび feature/tag-* で true、defaultBranch で false を返す", () => {
    const releasePromo = new ReleasePromotionLogic(
      new RiskLogic(kanbanLogic),
      new DiffGuardrailLogic(),
    );
    assert.equal(
      releasePromo.shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: new BranchName("feature/base-issue-100"),
        defaultBranch: new BranchName("develop"),
      }),
      true,
    );
    assert.equal(
      releasePromo.shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: new BranchName("feature/tag-2.3.0"),
        defaultBranch: new BranchName("develop"),
      }),
      true,
    );
    assert.equal(
      releasePromo.shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: new BranchName("release/v2.3.0"),
        defaultBranch: new BranchName("develop"),
        tagPattern: new TagBranchPatternVo("release/v{{VERSION}}"),
      }),
      true,
    );
    assert.equal(
      releasePromo.shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: new BranchName("develop"),
        defaultBranch: new BranchName("develop"),
      }),
      false,
    );
  });

  it("統一仕様: 人間がマージ済みの親 Project 統合 PR (feature/base-issue-* -> feature/tag-*) で親 Issue を即 Close し、リリース候補 PR を自動作成・累積更新する", async () => {
    const rcCalls: Array<{
      head: string;
      base: string;
      prs: ReadonlyArray<{ number: number; title?: string | null }>;
      closes?: readonly number[];
    }> = [];
    const handler = new PromoteReleaseHandler(
      configLogic,
      new ReleasePromotionLogic(
        new RiskLogic(kanbanLogic),
        new DiffGuardrailLogic(),
      ),
      new DiffGuardrailLogic(),
      { hasConfiguredAuth: () => false } as never,
      {} as never,
      { postComment: async () => {}, postWaitComment: async () => {} } as never,
      {
        createOrUpdateReleaseCandidatePr: async (_r, inp) => {
          rcCalls.push({
            head: inp.headBranch.getValue(),
            base: inp.baseBranch.getValue(),
            prs: inp.includedPullRequests,
            closes: inp.closesIssueNumbers,
          });
          return {
            pullRequestNumber: new PullRequestNumber(800),
            htmlUrl: "https://github.com/o/r/pull/800",
          };
        },
      } satisfies Partial<IPullRequestPresenter> as unknown as IPullRequestPresenter,
      { syncIssueLabels: async () => {} } as never,
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
      {} as never,
      undefined,
      undefined,
      new VersionLogic(),
      new StateTransitionLogic(),
      new BranchLogic(),
    );
    const config = configLogic.normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });
    const ctx = createPromoteReleaseContext({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(750),
        linkedIssueNumber: new IssueNumber(459),
        headBranch: new BranchName("feature/base-issue-459"),
        baseBranch: new BranchName("feature/tag-2.3.0"),
        title: new TextVo("Project #459 integration"),
        body: new BodyVo("Closes #459"),
        labels: [new LabelName("version:minor")],
      },
      prState: ItemStateVo.Closed,
      prMerged: true,
      linkedIssue: {
        repository: repo,
        issueNumber: new IssueNumber(459),
        state: ItemStateVo.Open,
        title: new TextVo("Project 459"),
        body: new BodyVo(""),
        labels: [
          new LabelName("status:taskgroup"),
          new LabelName("version:minor"),
        ],
        status: KanbanStatus.TaskGroup,
        impact: null,
        severity: null,
      },
      config,
      defaultBranch: new BranchName("develop"),
    });
    const prep = await handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    assert.equal(
      prep.data.outcome.equals(PromoteReleasePrepareOutcomeVo.ReadyDirect),
      true,
    );
    const applied = await handler.apply(ctx, prep.data, null);
    assert.ok(applied.success && applied.data);
    assert.equal(applied.data.outcome.getValue(), "merged");
    assert.equal(rcCalls.length, 1);
    assert.equal(rcCalls[0]?.head, "feature/tag-2.3.0");
    assert.equal(rcCalls[0]?.base, "develop");
    assert.equal(rcCalls[0]?.closes, undefined);

    // PullRequestPresenter が既存 RC PR の収録 PR と Closes 行を累積保持することも検証
    let updatedBody = "";
    const presenter = new PullRequestPresenter(
      new TemplateRenderer(),
      {} as never,
      { syncVersionLabel: async () => {} } as never,
      {
        findOpenByHead: async () => ({
          pullRequestNumber: new PullRequestNumber(800),
          htmlUrl: new TextVo("u"),
        }),
        get: async () => ({
          pullRequestNumber: new PullRequestNumber(800),
          state: ItemStateVo.Open,
          title: new TextVo("release: v2.3.0"),
          body: new BodyVo(
            "Closes #100\n\n## 収録 Pull Request\n- #740 First PR\n",
          ),
          headBranch: new BranchName("feature/tag-2.3.0"),
          baseBranch: new BranchName("develop"),
          labels: [],
          mergeable: null,
          mergeableState: null,
        }),
        update: async (_r, _n, inp) => {
          updatedBody = inp.body.getValue();
          return {
            pullRequestNumber: new PullRequestNumber(800),
            htmlUrl: new TextVo("u"),
          };
        },
        requestReviewers: async () => {},
      } satisfies Partial<IClientPullRequestApi> as unknown as IClientPullRequestApi,
      {} as never,
    );
    await presenter.createOrUpdateReleaseCandidatePr(repo, {
      version: "2.3.0",
      bump: new VersionBumpVo("minor"),
      headBranch: new BranchName("feature/tag-2.3.0"),
      baseBranch: new BranchName("develop"),
      includedPullRequests: [{ number: 750, title: "Project #459" }],
      closesIssueNumbers: [459],
    });
    assert.ok(updatedBody.includes("- Closes #100\n- Closes #459"));
    assert.ok(
      updatedBody.includes("- Refs #740 First PR\n- Refs #750 Project #459"),
    );
  });

  it("競合防止: review-gate 実行中に Approve され prepare が escalated_wait になっても、ロック取得後に eligible が付与済みなら誤 Wait 退避せずマージする", async () => {
    const merged: number[] = [];
    let escalated = false;
    const sha = CommitSha.of("a".repeat(40));
    const handler = new PromoteReleaseHandler(
      configLogic,
      new ReleasePromotionLogic(
        new RiskLogic(kanbanLogic),
        new DiffGuardrailLogic(),
      ),
      new DiffGuardrailLogic(),
      { hasConfiguredAuth: () => false } as never,
      {} as never,
      { postComment: async () => {}, postWaitComment: async () => {} } as never,
      {
        squashMerge: async (_r, n) => {
          merged.push(n.getValue());
        },
        setAutoReleaseGateLabel: async (_r, _n, e) => {
          if (!e) escalated = true;
        },
      } satisfies Partial<IPullRequestPresenter> as unknown as IPullRequestPresenter,
      { syncIssueLabels: async () => {} } as never,
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
      {} as never,
      undefined,
      undefined,
      new VersionLogic(),
      new StateTransitionLogic(),
      new BranchLogic(),
    );
    const config = configLogic.normalizeConfig({});
    const linkedIssue = {
      repository: repo,
      issueNumber: new IssueNumber(12),
      state: ItemStateVo.Open,
      title: new TextVo("Task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI"), new LabelName("status:inreview")],
      status: KanbanStatus.InReview,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    };
    const ctx = createPromoteReleaseReloadableContext({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(34),
        linkedIssueNumber: new IssueNumber(12),
        headBranch: new BranchName("feature/issue-12"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("feat"),
        body: new BodyVo("Refs #12"),
        // prepare 時点ではまだ auto-release:eligible 未付与
        labels: [new LabelName("AI")],
      },
      prState: ItemStateVo.Open,
      linkedIssue,
      config,
      defaultBranch: new BranchName("develop"),
      mergeable: true,
      mergeableState: "clean",
      reloadLatestState: async () => ({
        prState: ItemStateVo.Open,
        headSha: sha,
        approvedCommitId: sha,
        linkedIssue,
        // ロック解放後には review-gate が auto-release:eligible を付与済み
        prLabels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
      }),
    });
    const prep = await handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    assert.equal(prep.data.outcome.getValue(), "escalated_wait");

    const applied = await handler.apply(ctx, prep.data, null);
    assert.ok(applied.success && applied.data);
    assert.equal(applied.data.outcome.getValue(), "merged");
    assert.deepEqual(merged, [34]);
    assert.equal(escalated, false);
  });

  it("二重推論防止: 待機中に先行 Run がリモートブランチを更新済みなら ImplementThinkHandler は Claude を呼ばずスキップし apply も skipped_stale_state で終了する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "think-short-circuit-"));
    try {
      let claudeCalled = false;
      const baseSha = CommitSha.of("1".repeat(40));
      const advancedSha = CommitSha.of("2".repeat(40));
      const thinkHandler = new ImplementThinkHandler(
        configLogic,
        kanbanLogic,
        new RevisionLogic(new RiskLogic(kanbanLogic), kanbanLogic),
        {
          runAgent: async () => {
            claudeCalled = true;
          },
          runJson: async () => {
            claudeCalled = true;
            return {};
          },
        } as never,
        { extractUncheckedChecklist: () => [] } as never,
        new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        {
          remoteBranchSha: () => advancedSha,
        } as unknown as IGitWorkspace,
      );
      const config = configLogic.normalizeConfig({});
      const issue = {
        repository: repo,
        issueNumber: new IssueNumber(88),
        state: ItemStateVo.Open,
        title: new TextVo("Dup"),
        body: new BodyVo(""),
        labels: [new LabelName("AI"), new LabelName("status:ready")],
        status: KanbanStatus.Ready,
        impact: RiskImpact.Low,
        severity: RiskSeverity.Low,
      };
      const prepared = {
        outcome: ImplementPrepareOutcomeVo.Ready,
        workingBranch: new BranchName("feature/issue-88"),
        baseBranch: new BranchName("develop"),
        isProjectBranch: new FlagVo(false),
        lockKey: new TextVo("toheros-mamepon-developers/toheros-issue-88"),
        baseSha,
        expectedRemote: null,
        resume: null,
        resumeDiff: new TextVo(""),
        currentIssueBody: new BodyVo(""),
        pullRequestNumber: null,
        contextJson: new TextVo("{}"),
        parentIssueNumber: null,
        escalationReason: null,
        escalationStatus: null,
      };
      const thought = await thinkHandler.think(
        createImplementContext({
          issue,
          config,
          defaultBranch: new BranchName("develop"),
          artifactDir: dir,
        }),
        prepared,
      );
      assert.ok(thought.success && thought.data);
      assert.equal(claudeCalled, false);
      assert.equal(thought.data.artifact.changedFiles.length, 0);

      const c = createContainer({});
      const applyHandler = c.get<IImplementApplyHandler>(
        DI_TYPES.ImplementApplyHandler,
      );
      const applied = await applyHandler.apply(
        {
          issue,
          config,
          defaultBranch: new BranchName("develop"),
        },
        prepared,
        {
          artifact: thought.data.artifact,
          thinkResult: {
            schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
            status: ThinkResultStatusVo.Success,
            qualityGates: [],
            acceptanceCriteria: [],
          },
          resultJson: new TextVo("{}"),
        },
      );
      assert.ok(applied.success && applied.data);
      assert.equal(applied.data.outcome.getValue(), "skipped_stale_state");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("順序保証 & CI 待機: EvaluateGateHandler は Issue 更新完了後に eligible ラベルを付与し、waitForHeadCiSucceeded は in_progress の完了を待って成功判定する", async () => {
    const order: string[] = [];
    const gate = new EvaluateGateHandler(
      new RiskLogic(kanbanLogic),
      new DiffGuardrailLogic(),
      kanbanLogic,
      {
        runJson: async () => ({
          impact: "Low",
          severity: "Low",
          spec_aligned: true,
          reason: "ok",
        }),
      } as never,
      createMockIssuePresenter({
        renderReviewGateComment: () => "ok",
        postComment: async () => {
          order.push("issue:comment");
        },
        postWaitComment: async () => {
          order.push("issue:comment");
        },
      }),
      createMockPullRequestPresenter({
        setAutoReleaseGateLabel: async () => {
          order.push("pr:eligible");
        },
      }),
      createMockKanbanPresenter({
        syncIssueLabels: async () => {
          order.push("issue:labels");
        },
      }),
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
      {} as never,
      new VersionLogic(),
      new StateTransitionLogic(),
      new EvaluateGateThinkResultLogic(),
    );
    await runEvaluateGate(
      gate,
      createEvaluateGateContext({
        pullRequest: {
          repository: repo,
          pullRequestNumber: new PullRequestNumber(10),
          linkedIssueNumber: new IssueNumber(9),
          headBranch: new BranchName("feature/issue-9"),
          baseBranch: new BranchName("develop"),
          title: new TextVo("t"),
          body: new BodyVo("Refs #9"),
          labels: [new LabelName("AI")],
        },
        linkedIssue: {
          repository: repo,
          issueNumber: new IssueNumber(9),
          state: ItemStateVo.Open,
          title: new TextVo("t"),
          body: new BodyVo(""),
          labels: [new LabelName("AI"), new LabelName("status:inreview")],
          status: KanbanStatus.InReview,
          impact: RiskImpact.Low,
          severity: RiskSeverity.Low,
        },
        config: configLogic.normalizeConfig({}),
        numstatOutput: new TextVo("1\t0\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );
    assert.deepEqual(order, ["issue:labels", "issue:comment", "pr:eligible"]);

    let pollCount = 0;
    const sleeps: number[] = [];
    const http: IGitHubHttpClient = {
      rest: async <T>(path: string) => {
        if (path.endsWith("/pulls/10")) return { head: { sha: "abc" } } as T;
        if (path.includes("/check-runs")) {
          pollCount += 1;
          return {
            total_count: 1,
            check_runs: [
              {
                status: pollCount < 3 ? "in_progress" : "completed",
                conclusion: pollCount < 3 ? null : "success",
                details_url: "https://github.com/o/r/actions/runs/111/job/1",
              },
            ],
          } as T;
        }
        return { state: "pending", total_count: 0 } as T;
      },
      graphql: async <T>() => ({}) as T,
    };
    const prApi = new GitHubPullRequestApi(http, {
      GITHUB_ACTIONS: "true",
      GITHUB_RUN_ID: "999",
    });
    prApi.sleep = async (ms) => {
      sleeps.push(ms);
    };
    prApi.ciPollIntervalMs = 50;
    const ok = await prApi.waitForHeadCiSucceeded(
      repo,
      new PullRequestNumber(10),
    );
    assert.equal(ok, true);
    assert.equal(pollCount, 3);
    assert.deepEqual(sleeps, [50, 50]);
  });
});
