import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type {
  AdvanceParentProjectContextDto,
  IssueContextDto,
  KanbanSyncRequestDto,
} from "../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { SyncKanbanHandler } from "../src/handler/implement/SyncKanbanHandler.ts";
import type {
  ISyncKanbanHandler,
  SyncKanbanContextDto,
} from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import { createSyncKanbanContext } from "./helpers/mocks.ts";

const repo = new RepositorySlug("mamepon-developers/toheros");

function issue(
  num: number,
  state: "open" | "closed",
  labels: string[],
  status: KanbanStatus,
): IssueContextDto {
  return {
    repository: repo,
    issueNumber: new IssueNumber(num),
    state: ItemStateVo.from(state),
    title: new TextVo(`Issue ${num}`),
    body: new BodyVo(""),
    labels: labels.map((l) => new LabelName(l)),
    status,
    impact: RiskImpact.Medium,
    severity: RiskSeverity.Low,
  };
}

function setup() {
  const events: string[] = [],
    createdPrs: string[] = [];
  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
    [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
    [DI_TYPES.VersionLogic, VersionLogic],
    [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
    [DI_TYPES.DecompositionLogic, DecompositionLogic],
    [DI_TYPES.SyncLogic, SyncLogic],
    [DI_TYPES.ParentAggregationLogic, ParentAggregationLogic],
    [DI_TYPES.AdvanceParentProjectHandler, AdvanceParentProjectHandler],
    [DI_TYPES.SyncKanbanHandler, SyncKanbanHandler],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    async ensureLabel() {},
    async syncIssueKanban(req: KanbanSyncRequestDto) {
      events.push(`sync:${req.status?.getValue() ?? "none"}`);
      return { projectItemId: "PVTI_1" };
    },
  } as unknown as IKanbanPresenter);
  c.bind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter).toConstantValue({
    renderProjectIntegrationPr: () => ({
      title: new TitleVo("Integrate"),
      body: new BodyVo(""),
    }),
    createOrUpdatePullRequest: async (
      _r: RepositorySlug,
      inp: { headBranch: BranchName },
    ) => {
      createdPrs.push(inp.headBranch.getValue());
      return {
        created: new FlagVo(true),
        pullRequest: {
          pullRequestNumber: new PullRequestNumber(300),
          htmlUrl: new TextVo("https://github.com/o/r/pull/300"),
        },
        conflictReason: null,
      };
    },
    requestReviewers: async () => {},
  } as unknown as IPullRequestPresenter);
  c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
    upsertProjectIntegrationPrLine: (body: string) => body,
    updateIssueBody: async () => {},
    postComment: async () => {},
  } as unknown as IIssuePresenter);
  const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    branches: {
      projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
      issue: "feature/issue-{{ISSUE_NUMBER}}",
    },
  });
  const parent = issue(
    237,
    "open",
    ["status:taskgroup"],
    KanbanStatus.TaskGroup,
  );
  const sibling = issue(
    245,
    "closed",
    ["AI", "status:release"],
    KanbanStatus.Release,
  );
  // Stale snapshot: the last child still carries its pre-sync label.
  const staleChild = issue(
    246,
    "closed",
    ["status:backlog"],
    KanbanStatus.Backlog,
  );
  let loadCalls = 0;
  const loadParentAdvanceContext =
    async (): Promise<AdvanceParentProjectContextDto> => {
      loadCalls++;
      events.push("load");
      return {
        repository: repo,
        config,
        defaultBranch: new BranchName("main"),
        hierarchy: {
          parent,
          subIssues: [sibling, staleChild],
          integrationBranch: new BranchName("feature/base-issue-237"),
        },
      };
    };
  const handler = c.get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler);
  const run = (over: Partial<SyncKanbanContextDto>) =>
    handler.handle(
      createSyncKanbanContext({
        issue: staleChild,
        config,
        eventAction: "labeled",
        hasParent: true,
        loadParentAdvanceContext,
        ...over,
      }),
    );
  return { run, events, createdPrs, loadCalls: () => loadCalls };
}

describe("SyncKanbanHandler lazy parent Project advance (#257)", () => {
  it("opens the integration PR on `closed` even if the hierarchy still shows the child as status:backlog", async () => {
    const s = setup();
    const res = await s.run({ eventAction: "closed" });
    assert.equal(res.success, true);
    assert.equal(
      res.success && res.data?.status?.equals(KanbanStatus.Release),
      true,
    );
    // 親統合はインプロセスで行わず、親 Issue 番号のみを返す（advance-parent ステージが担う）。
    assert.equal(res.success && res.data?.advancedParent.getValue(), false);
    assert.equal(res.success && res.data?.parentIssueNumber?.getValue(), 237);
    assert.deepEqual(s.events, ["sync:release", "load"]);
    assert.deepEqual(s.createdPrs, []);
  });

  it("opens the integration PR on a `status:release` labeled event", async () => {
    const s = setup();
    const res = await s.run({
      eventAction: "labeled",
      triggerLabel: "status:release",
      issue: issue(
        246,
        "closed",
        ["status:backlog", "status:release"],
        KanbanStatus.Release,
      ),
    });
    assert.equal(res.success && res.data?.parentIssueNumber?.getValue(), 237);
    assert.equal(s.loadCalls(), 1);
    assert.deepEqual(s.createdPrs, []);
  });

  it("does not load the parent hierarchy for non-Release syncs", async () => {
    for (const label of [
      "status:backlog",
      "status:ready",
      "status:inprogress",
      "status:inreview",
      "status:wait",
      "impact:low",
      "severity:low",
    ]) {
      const s = setup();
      const res = await s.run({
        eventAction: "labeled",
        triggerLabel: label,
        issue: issue(246, "open", [label], KanbanStatus.Backlog),
      });
      assert.equal(
        res.success && res.data?.advancedParent.getValue(),
        false,
        label,
      );
      assert.equal(s.loadCalls(), 0, label);
      assert.deepEqual(s.createdPrs, [], label);
    }
  });
});

describe("WorkflowContextLoader.loadSyncKanbanContext lazy parent context (#257)", () => {
  it("provides loadParentAdvanceContext when parent_issue_url is missing and defers fetchHierarchy", async () => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-sync-"));
    try {
      const eventPath = join(dir, "event.json");
      writeFileSync(
        eventPath,
        JSON.stringify({
          action: "labeled",
          label: { name: "status:release" },
          issue: {
            number: 246,
            state: "closed",
            title: "Human task",
            body: "",
            labels: [{ name: "status:release" }],
          },
          repository: { default_branch: "main" },
        }),
      );
      const gqlQueries: string[] = [];
      const container = createContainer({
        GITHUB_REPOSITORY: "mamepon-developers/toheros",
        GITHUB_EVENT_PATH: eventPath,
        STAGE_ISSUE_NUMBER: "246",
        STAGE_EVENT_ACTION: "labeled",
        STAGE_TRIGGER_LABEL: "status:release",
      });
      const node = (n: number, labels: string[]) => ({
        number: n,
        title: `#${n}`,
        body: "",
        state: "open",
        labels: { nodes: labels.map((name) => ({ name })) },
      });
      container
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          async rest<T>(path: string): Promise<T> {
            if (path.includes("/git/ref/heads/"))
              return { object: { sha: "abc" } } as T;
            return [] as T;
          },
          async graphql<T>(q: string): Promise<T> {
            gqlQueries.push(q);
            return {
              repository: {
                issue: {
                  ...node(246, ["status:release"]),
                  parent: {
                    ...node(237, ["status:taskgroup"]),
                    subIssues: {
                      nodes: [
                        node(245, ["status:release"]),
                        node(246, ["status:release"]),
                      ],
                    },
                  },
                  subIssues: { nodes: [] },
                },
              },
            } as T;
          },
        });
      const loader = container.get<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      );
      const ctx = await loader.loadSyncKanbanContext();
      assert.equal(typeof ctx.loadParentAdvanceContext, "function");
      assert.equal(ctx.parentAdvanceContext, undefined);
      assert.deepEqual(gqlQueries, []);
      const parentCtx = await ctx.loadParentAdvanceContext?.();
      assert.equal(gqlQueries.length, 1);
      assert.equal(parentCtx?.hierarchy?.parent.issueNumber.getValue(), 237);
      assert.equal(parentCtx?.hierarchy?.subIssues.length, 2);
      assert.equal(
        parentCtx?.hierarchy?.integrationBranch?.getValue(),
        "feature/base-issue-237",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("SyncKanbanHandler Cross-Repo 親判定の終端ステータス (#1115)", () => {
  it("親が別リポジトリの子 Project は closed 時に Done、単体子 Issue は Release に同期される", async () => {
    const sProj = setup();
    const resProj = await sProj.run({
      eventAction: "closed",
      hasParent: true,
      subIssueCount: 2,
      issue: {
        ...issue(
          246,
          "closed",
          ["AI", "status:taskgroup"],
          KanbanStatus.TaskGroup,
        ),
        parentInDifferentRepository: new FlagVo(true),
      },
    });
    assert.equal(
      resProj.success && resProj.data?.status?.equals(KanbanStatus.Done),
      true,
    );
    assert.deepEqual(sProj.events, ["sync:done"]);

    const sTask = setup();
    const resTask = await sTask.run({
      eventAction: "closed",
      hasParent: true,
      subIssueCount: 0,
      issue: {
        ...issue(
          246,
          "closed",
          ["AI", "status:inreview"],
          KanbanStatus.InReview,
        ),
        parentInDifferentRepository: new FlagVo(true),
      },
    });
    assert.equal(
      resTask.success && resTask.data?.status?.equals(KanbanStatus.Release),
      true,
    );
  });
});
