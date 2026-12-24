import "reflect-metadata";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { AutoMergeGate3ResultDto } from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  ClientActorVo,
  EventActionVo,
  FlagVo,
  type IssueNumber,
  ItemStateVo,
  LabelName,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IWorkflowRouter } from "../src/router/interfaces/IWorkflowRouter.ts";
import { createMockClientRunContext } from "./helpers/mocks.ts";

type Run = {
  status: string;
  conclusion: string | null;
  details_url: string;
};
const SELF: Run = {
  status: "in_progress",
  conclusion: null,
  details_url: "https://github.com/a/b/actions/runs/999/job/1",
};
const SELF_RESOLVE_LOCK: Run = {
  status: "completed",
  conclusion: "success",
  details_url: "https://github.com/a/b/actions/runs/999/job/2",
};
const OTHER = (
  status: string,
  conclusion: string | null,
  runId = "111",
): Run => ({
  status,
  conclusion,
  details_url: `https://github.com/a/b/actions/runs/${runId}/job/2`,
});

const check = async (
  runs: Run[],
  status: { state: string; total_count: number } = {
    state: "success",
    total_count: 0,
  },
  totalCount = runs.length,
  env?: NodeJS.ProcessEnv,
): Promise<boolean> => {
  const api = new GitHubPullRequestApi(
    {
      rest: async <T>(path: string) => {
        if (path.endsWith("/pulls/1")) return { head: { sha: "abc" } } as T;
        if (path.includes("/check-runs"))
          return { total_count: totalCount, check_runs: runs } as T;
        return status as T;
      },
      graphql: async <T>() => ({}) as T,
    },
    env,
  );
  return api.isHeadCiSucceeded(
    new RepositorySlug("a/b"),
    new PullRequestNumber(1),
  );
};

describe("GitHubPullRequestApi.isHeadCiSucceeded", () => {
  let prev: string | undefined;
  beforeEach(() => {
    prev = process.env.GITHUB_RUN_ID;
    process.env.GITHUB_RUN_ID = "999";
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.GITHUB_RUN_ID;
    else process.env.GITHUB_RUN_ID = prev;
  });

  it("自身の in_progress run と他の成功 run が混在しても true", async () => {
    assert.equal(
      await check([
        SELF_RESOLVE_LOCK,
        SELF,
        OTHER("completed", "success", "101"),
        OTHER("completed", "skipped", "102"),
        OTHER("completed", "neutral", "103"),
      ]),
      true,
    );
  });
  it("DI 注入された ProcessEnv の GITHUB_RUN_ID を優先して自身を除外する", async () => {
    process.env.GITHUB_RUN_ID = "";
    const self777: Run = {
      status: "in_progress",
      conclusion: null,
      details_url: "https://github.com/a/b/actions/runs/777/job/1",
    };
    assert.equal(
      await check([self777, OTHER("completed", "success")], undefined, 2, {
        GITHUB_RUN_ID: "777",
      }),
      true,
    );
  });
  it("combined status が total_count=0 / state=pending（GitHub 既定）でも check-runs が成功していれば true", async () => {
    assert.equal(
      await check([SELF, OTHER("completed", "success")], {
        state: "pending",
        total_count: 0,
      }),
      true,
    );
  });
  it("他の run が失敗系なら false", async () => {
    for (const c of ["failure", "cancelled", "timed_out", "action_required"])
      assert.equal(await check([SELF, OTHER("completed", c)]), false, c);
  });
  it("他の run が queued / in_progress なら false", async () => {
    assert.equal(await check([SELF, OTHER("queued", null)]), false);
    assert.equal(await check([SELF, OTHER("in_progress", null)]), false);
  });
  it("combined status が failure / pending（total_count > 0）なら false", async () => {
    for (const state of ["failure", "pending"])
      assert.equal(
        await check([SELF, OTHER("completed", "success")], {
          state,
          total_count: 1,
        }),
        false,
        state,
      );
  });
  it("自身のみで他に CI が無い場合は false（成功と断定しない）", async () => {
    assert.equal(await check([SELF_RESOLVE_LOCK, SELF]), false);
  });
  it("total_count が取得件数を超える場合は false", async () => {
    assert.equal(
      await check([OTHER("completed", "success")], undefined, 5),
      false,
    );
  });
});

describe("Low×Low PR の Gate 3 自動マージ統合検証 (#755)", () => {
  const runGate3WithCheckRuns = async (runs: Run[]) => {
    const repo = new RepositorySlug("mamepon-developers/toheros"),
      mergedPrs: number[] = [],
      prComments: string[] = [],
      closedIssues: number[] = [],
      container = createContainer({
        GITHUB_REPOSITORY: repo.getValue(),
        GITHUB_RUN_ID: "49032957452",
        STAGE_PR_NUMBER: "754",
      });

    container.rebind(DI_TYPES.GitHubHttpClient).toConstantValue({
      rest: async <T>(path: string, init?: RequestInit) => {
        if (init?.method === "PUT" && path.endsWith("/pulls/754/merge")) {
          mergedPrs.push(754);
          return { merged: true } as T;
        }
        if (init?.method === "POST" && path.endsWith("/issues/754/comments")) {
          const parsed = JSON.parse(String(init.body ?? "{}")) as {
            body?: string;
          };
          prComments.push(parsed.body ?? "");
          return {} as T;
        }
        if (path === "/repos/mamepon-developers/toheros/pulls/754") {
          return {
            number: 754,
            state: "open",
            title: "feat: fix (#753)",
            body: "Refs #753",
            head: {
              ref: "feature/issue-753",
              sha: "a9e31ca0a4b88f69e18d47dce08a9f2206ded577",
            },
            base: { ref: "feature/tag-2.2.1" },
            labels: [{ name: "AI" }, { name: "auto-release:eligible" }],
            mergeable: true,
            mergeable_state: "clean",
          } as T;
        }
        if (
          path.startsWith("/repos/mamepon-developers/toheros/pulls/754/files")
        ) {
          return [{ filename: "src/foo.ts", additions: 10, deletions: 2 }] as T;
        }
        if (path === "/repos/mamepon-developers/toheros/issues/753") {
          return {
            number: 753,
            node_id: "I_753",
            state: "open",
            title: "child issue",
            body: "spec",
            labels: [
              { name: "AI" },
              { name: "impact:low" },
              { name: "severity:low" },
              { name: "status:inreview" },
            ],
          } as T;
        }
        if (path.includes("/check-runs")) {
          return { total_count: runs.length, check_runs: runs } as T;
        }
        if (path.endsWith("/status")) {
          return { state: "pending", total_count: 0 } as T;
        }
        return {} as T;
      },
      graphql: async <T>() =>
        ({
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          },
        }) as T,
    });

    container
      .rebind<IClientRunContext>(DI_TYPES.ClientRunContext)
      .toConstantValue(
        createMockClientRunContext({
          repository: () => repo,
          runUrl: () =>
            new TextVo(
              "https://github.com/mamepon-developers/toheros/actions/runs/49032957452",
            ),
          outputFilePath: () => null,
          stepSummaryFilePath: () => null,
          readEventPayload: () => ({
            action: EventActionVo.Labeled,
            label: new LabelName("auto-release:eligible"),
            sender: ClientActorVo.fromPlain({
              login: "toheros[bot]",
              type: "Bot",
            }),
            issue: null,
            pullRequest: {
              pullRequestNumber: new PullRequestNumber(754),
              state: ItemStateVo.Open,
              title: new TextVo("feat: fix (#753)"),
              body: new BodyVo("Refs #753"),
              mergeable: new FlagVo(true),
              mergeableState: PullRequestMergeableStateVo.Clean,
              headBranch: new BranchName("feature/issue-753"),
              baseBranch: new BranchName("feature/tag-2.2.1"),
              labels: [
                new LabelName("AI"),
                new LabelName("auto-release:eligible"),
              ],
            },
            defaultBranch: new BranchName("develop"),
            headCommitMessage: null,
            review: null,
          }),
          resolveDefaultBranch: async () => new BranchName("develop"),
        }),
      );

    container
      .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
      .toConstantValue({
        syncIssueLabels: async () => {},
      } as unknown as IKanbanPresenter);
    container.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
      postComment: async () => {},
      postWaitComment: async () => {},
      closeIssue: async (_r: RepositorySlug, n: IssueNumber) => {
        closedIssues.push(n.getValue());
      },
    } as unknown as IIssuePresenter);
    container.rebind(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: () => {},
        captureFn: (cmd) =>
          cmd.includes("git show")
            ? JSON.stringify({ guardrails: { gate3: { enabled: true } } })
            : "",
      }),
    );

    // ensure DI resolves AutoMergeGate3Handler and ConfigLogic cleanly
    assert.ok(
      container.get<IAutoMergeGate3Handler>(DI_TYPES.AutoMergeGate3Handler),
    );
    assert.ok(container.get<IConfigLogic>(DI_TYPES.ConfigLogic));

    const res = await container
      .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
      .run("auto-merge-gate3");
    return {
      res: res as { success: boolean; data?: AutoMergeGate3ResultDto },
      mergedPrs,
      prComments,
      closedIssues,
    };
  };

  it("自身の Gate 3 ジョブが in_progress でも他の CI が成功している Low×Low PR は ci_not_success で保留せずマージ処理に進む", async () => {
    const { res, mergedPrs, closedIssues, prComments } =
      await runGate3WithCheckRuns([
        {
          status: "completed",
          conclusion: "success",
          details_url:
            "https://github.com/mamepon-developers/toheros/actions/runs/49032803900/job/1",
        },
        {
          status: "completed",
          conclusion: "success",
          details_url:
            "https://github.com/mamepon-developers/toheros/actions/runs/49032803873/job/2",
        },
        {
          status: "completed",
          conclusion: "success",
          details_url:
            "https://github.com/mamepon-developers/toheros/actions/runs/49032803954/job/3",
        },
        {
          status: "completed",
          conclusion: "success",
          details_url:
            "https://github.com/mamepon-developers/toheros/actions/runs/49032957452/job/10",
        },
        {
          status: "in_progress",
          conclusion: null,
          details_url:
            "https://github.com/mamepon-developers/toheros/actions/runs/49032957452/job/11",
        },
      ]);
    assert.equal(res.success, true);
    assert.equal(res.data?.outcome.getValue(), "merged");
    assert.equal(res.data?.reasonCode.getValue(), "ok");
    assert.deepEqual(mergedPrs, [754]);
    // tag ブランチマージ直後に対象単体 Issue を即 Close する（Policy 5）。
    assert.deepEqual(closedIssues, [753]);
    assert.equal(
      prComments.some((c) => c.includes("CI が成功していません")),
      false,
    );
  });

  it("他の CI が失敗または実行中の場合は従来どおり ci_not_success で保留する", async () => {
    const { res, mergedPrs, prComments } = await runGate3WithCheckRuns([
      {
        status: "completed",
        conclusion: "failure",
        details_url:
          "https://github.com/mamepon-developers/toheros/actions/runs/49032803954/job/3",
      },
      {
        status: "in_progress",
        conclusion: null,
        details_url:
          "https://github.com/mamepon-developers/toheros/actions/runs/49032957452/job/11",
      },
    ]);
    assert.equal(res.success, true);
    assert.equal(res.data?.outcome.getValue(), "held");
    assert.equal(res.data?.reasonCode.getValue(), "ci_not_success");
    assert.deepEqual(mergedPrs, []);
    assert.equal(prComments.length, 0);
  });
});
