import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  AdvanceParentProjectContextDto,
  IssueContextDto,
  KanbanSyncRequestDto,
} from "../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { GitHubWorkflowDispatchApi } from "../src/client/implement/GitHubWorkflowDispatchApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import type { ISyncKanbanHandler } from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import type { IBranchNamingLogic } from "../src/logic/interfaces/IBranchNamingLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IParentAggregationLogic } from "../src/logic/interfaces/IParentAggregationLogic.ts";
import type { IStateTransitionLogic } from "../src/logic/interfaces/IStateTransitionLogic.ts";
import type { ISyncLogic } from "../src/logic/interfaces/ISyncLogic.ts";
import type { IVersionLogic } from "../src/logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import { createSyncKanbanContext } from "./helpers/mocks.ts";

const PARENT_REPO = new vo.RepositorySlug("org/parent"),
  CHILD_REPO = new vo.RepositorySlug("org/child");

function issue(
  repository: vo.RepositorySlug,
  n: number,
  status: vo.KanbanStatus,
  state = vo.ItemStateVo.Open,
): IssueContextDto {
  return {
    repository,
    issueNumber: new vo.IssueNumber(n),
    state,
    title: new vo.TextVo(`t${n}`),
    body: new vo.BodyVo("goal"),
    labels: [new vo.LabelName(`status:${status.getValue()}`)],
    status,
    impact: null,
    severity: null,
  };
}

function harness(opts: { prThrows?: string } = {}) {
  const c = createContainer(),
    calls: string[] = [],
    bodies: string[] = [],
    real = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
    issuePresenter = Object.assign(Object.create(real), {
      updateIssueBody: async (_r: unknown, _i: unknown, b: string) => {
        calls.push("updateBody");
        bodies.push(b);
      },
      closeIssue: async () => void calls.push("close"),
      postComment: async () => void calls.push("comment"),
    }) as IIssuePresenter,
    kanban = {
      syncIssueLabels: async (r: { status: vo.KanbanStatus }) =>
        void calls.push(`status:${r.status.getValue()}`),
    } as unknown as IKanbanPresenter,
    prPresenter = {
      renderProjectIntegrationPr: () => ({ title: "t", body: "b" }),
      createOrUpdatePullRequest: async () => {
        calls.push("createPr");
        if (opts.prThrows) throw new Error(opts.prThrows);
        return {
          created: new vo.FlagVo(true),
          pullRequest: {
            pullRequestNumber: new vo.PullRequestNumber(7),
            htmlUrl: new vo.TextVo("https://e/pr/7"),
          },
          conflictReason: null,
        };
      },
      syncVersionLabel: async () => {},
      requestReviewers: async () => {},
      listTags: async () => [],
      remoteBranchExists: async () => true,
    } as unknown as IPullRequestPresenter,
    handler = new AdvanceParentProjectHandler(
      c.get<IParentAggregationLogic>(DI_TYPES.ParentAggregationLogic),
      c.get<ISyncLogic>(DI_TYPES.SyncLogic),
      c.get<IBranchNamingLogic>(DI_TYPES.BranchNamingLogic),
      prPresenter,
      issuePresenter,
      c.get<IVersionLogic>(DI_TYPES.VersionLogic),
      c.get<IStateTransitionLogic>(DI_TYPES.StateTransitionLogic),
      kanban,
    ),
    config = c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({ language: "English" });
  const ctx = (
    subs: IssueContextDto[],
    branch: string | null,
    parentRepository?: vo.RepositorySlug,
    parent = issue(PARENT_REPO, 1, vo.KanbanStatus.ProjectGroup),
    parentEvents?: AdvanceParentProjectContextDto["parentEvents"],
  ): AdvanceParentProjectContextDto => ({
    repository: PARENT_REPO,
    defaultBranch: new vo.BranchName("main"),
    config,
    ...(parentRepository ? { parentRepository } : {}),
    ...(parentEvents ? { parentEvents } : {}),
    hierarchy: {
      parent,
      subIssues: subs,
      integrationBranch: branch ? new vo.BranchName(branch) : null,
    },
  });
  return { handler, calls, bodies, ctx };
}

describe("AdvanceParentProjectHandler 複数子 Repository 横断 (#1114)", () => {
  it("統合ブランチ無し・全子が完了なら PR を作らず進捗リンク更新と Done 進行を行う", async () => {
    const h = harness(),
      res = await h.handler.handle(
        h.ctx(
          [
            issue(PARENT_REPO, 2, vo.KanbanStatus.Release),
            issue(CHILD_REPO, 3, vo.KanbanStatus.Done),
          ],
          null,
        ),
      );
    assert.equal(
      res.success && res.data?.action.getValue(),
      "completed_without_integration_pr",
    );
    assert.deepEqual(h.calls, ["updateBody", "status:done", "close"]);
    assert.match(h.bodies[0], /org\/child#3/);
    assert.doesNotMatch(h.bodies[0], /org\/parent#2/);
  });

  it("統合ブランチがあれば従来どおり統合 PR を作成する", async () => {
    const h = harness(),
      res = await h.handler.handle(
        h.ctx(
          [
            issue(PARENT_REPO, 2, vo.KanbanStatus.Release),
            issue(CHILD_REPO, 3, vo.KanbanStatus.Done),
          ],
          "ai/project-1",
        ),
      );
    assert.equal(
      res.success && res.data?.action.getValue(),
      "opened_integration_pr",
    );
    assert.ok(h.calls.includes("createPr"));
  });

  it("一部の子 Repo の Sub-issue が未完了なら NotReady を返し、集約した中間ステータスを親へ同期する", async () => {
    const h = harness(),
      res = await h.handler.handle(
        h.ctx(
          [
            issue(PARENT_REPO, 2, vo.KanbanStatus.Release),
            issue(CHILD_REPO, 3, vo.KanbanStatus.InProgress),
          ],
          null,
        ),
      );
    assert.equal(res.success && res.data?.action.getValue(), "not_ready");
    assert.deepEqual(h.calls, ["status:inprogress"]);
    const hIdle = harness();
    await hIdle.handler.handle(
      hIdle.ctx([issue(CHILD_REPO, 3, vo.KanbanStatus.Backlog)], null),
    );
    assert.deepEqual(hIdle.calls, []);
  });

  it("同一リポジトリ構成で統合ブランチ無しなら従来どおり skip_no_integration_branch", async () => {
    const h = harness(),
      res = await h.handler.handle(
        h.ctx([issue(PARENT_REPO, 2, vo.KanbanStatus.Release)], null),
      );
    assert.equal(
      res.success && res.data?.action.getValue(),
      "skip_no_integration_branch",
    );
    assert.deepEqual(h.calls, []);
  });

  it("空の統合ブランチで PR 作成が 422 の場合は統合 PR 無しの完了更新にする", async () => {
    const h = harness({
        prThrows: "Validation Failed: No commits between a and b",
      }),
      res = await h.handler.handle(
        h.ctx([issue(CHILD_REPO, 3, vo.KanbanStatus.Release)], "ai/project-1"),
      );
    assert.equal(
      res.success && res.data?.action.getValue(),
      "completed_without_integration_pr",
    );
    assert.deepEqual(h.calls, [
      "createPr",
      "updateBody",
      "status:release",
      "close",
    ]);
  });

  it("親が既に Done なら二重更新しない", async () => {
    const h = harness(),
      base = h.ctx([issue(CHILD_REPO, 3, vo.KanbanStatus.Release)], null);
    const parent = {
      ...issue(PARENT_REPO, 1, vo.KanbanStatus.Done, vo.ItemStateVo.Closed),
    };
    const res = await h.handler.handle({
      ...base,
      hierarchy: {
        ...(base.hierarchy as NonNullable<typeof base.hierarchy>),
        parent,
      },
    });
    assert.equal(res.success && res.data?.action.getValue(), "not_ready");
    assert.deepEqual(h.calls, []);
  });
});

describe("親ステータス集約と親 Repo kanban-sync / advance-parent 連携 (#1256)", () => {
  it("ProjectLogic.aggregateParentStatus が全 8 パターンの子状態集約を正しく判定する", () => {
    const logic = createContainer().get<IParentAggregationLogic>(
      DI_TYPES.ParentAggregationLogic,
    );
    for (const row of [
      "projectgroup|backlog,inprogress|inprogress",
      "projectgroup|inreview,inreview|inreview",
      "projectgroup|inreview,release|inreview",
      "projectgroup|inprogress,wait|wait",
      "projectgroup|release,done|done",
      "taskgroup|release,done|done",
      "inprogress|release,done|release",
      "projectgroup||",
      "projectgroup|backlog|",
    ]) {
      const [p, raw, exp] = row.split("|"),
        subIssues = raw
          ? raw.split(",").map((s, i) => ({
              issueNumber: new vo.IssueNumber(i + 1),
              labels: [new vo.LabelName(`status:${s}`)],
            }))
          : [],
        got = logic.aggregateParentStatus({
          parentLabels: [new vo.LabelName(`status:${p}`)],
          subIssues,
        });
      assert.equal(got.status?.getValue() ?? "", exp);
    }
  });

  it("AdvanceParentProjectHandler が中間状態・Task->Release・OpenedIntegrationPr の状態維持を行う", async () => {
    const S = vo.KanbanStatus,
      c = createContainer(),
      st = c.get<IStateTransitionLogic>(DI_TYPES.StateTransitionLogic),
      ci = (n: number, s: vo.KanbanStatus) => issue(CHILD_REPO, n, s),
      froms = [S.ProjectGroup, S.TaskGroup, S.InProgress, S.InReview, S.Wait];
    for (const f of froms)
      for (const t of [S.InProgress, S.InReview, S.Wait, S.Done])
        st.assertValidTransition("advance-parent", f, t);
    const hW = harness(),
      hR = harness();
    await hW.handler.handle(hW.ctx([ci(2, S.InProgress), ci(3, S.Wait)], null));
    await hR.handler.handle(
      hR.ctx([ci(2, S.InReview), ci(3, S.Release)], null),
    );
    assert.equal(`${hW.calls}|${hR.calls}`, "status:wait|status:inreview");
    const hT = harness(),
      pTask = issue(PARENT_REPO, 1, S.InProgress),
      tRes = await hT.handler.handle(
        hT.ctx([ci(2, S.Release)], null, undefined, pTask),
      );
    assert.equal(
      tRes.success && tRes.data?.action.getValue(),
      "completed_without_integration_pr",
    );
    assert.equal(hT.calls.join(), "updateBody,status:release,close");
    const hP = harness(),
      ev = (id: number, l: string) => ({
        id: new vo.CountVo(id),
        event: vo.IssueEventTypeVo.Labeled,
        label: new vo.LabelName(l),
      }),
      evs = [ev(1, "status:projectgroup"), ev(2, "status:wait")],
      pWait = issue(PARENT_REPO, 1, S.Wait),
      pRes = await hP.handler.handle(
        hP.ctx([ci(3, S.Release)], "ai/project-1", undefined, pWait, evs),
      );
    assert.equal(
      pRes.success && pRes.data?.action.getValue(),
      "opened_integration_pr",
    );
    assert.equal(
      hP.calls.join(),
      "createPr,status:inreview,updateBody,comment",
    );
  });

  it("親 Repo のラベル・クローズ同期と dispatchParentAdvance -> sync-kanban -> advance-parent が連携する", async () => {
    const c = createContainer({}),
      synced: string[] = [],
      cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({}),
      p = issue(PARENT_REPO, 10, vo.KanbanStatus.ProjectGroup),
      hi = { ...p, labels: [...p.labels, new vo.LabelName("impact:high")] };
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      syncIssueKanban: async (r: KanbanSyncRequestDto) => {
        synced.push(`${r.status?.getValue()}:${r.impact?.getValue() ?? ""}`);
        return { projectItemId: "P1" };
      },
    } as unknown as IKanbanPresenter);
    const sh = c.get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler),
      run = (issue: IssueContextDto, eventAction: string, triggerLabel = "") =>
        sh.handle(
          createSyncKanbanContext({
            issue,
            config: cfg,
            eventAction,
            triggerLabel,
            subIssueCount: 2,
          }),
        );
    await run(hi, "labeled", "impact:high");
    await run({ ...p, state: vo.ItemStateVo.Closed }, "closed");
    assert.deepEqual(synced, ["projectgroup:High", "done:"]);
    let inp: Record<string, string> = {};
    const urls: string[] = [],
      rest = async <T>(u: string, i?: RequestInit) => {
        urls.push(u);
        if (i?.body) inp = JSON.parse(String(i.body)).inputs;
        return { default_branch: "main" } as T;
      };
    await new GitHubWorkflowDispatchApi({
      rest,
      restText: async () => "",
      graphql: async <T>() => ({}) as T,
    }).dispatchParentAdvance({
      repository: PARENT_REPO,
      parentIssueNumber: new vo.IssueNumber(1),
    });
    assert.match(urls[1] ?? "", /\/workflows\/board-sync\.yml\/dispatches$/);
    const repo = new vo.RepositorySlug(inp.parent_repository),
      dispatchAdvanceParentTarget = {
        parentRepository: repo,
        parentIssueNumber: new vo.IssueNumber(Number(inp.parent_issue_number)),
      },
      dRes = await sh.handle(
        createSyncKanbanContext({
          issue: p,
          config: cfg,
          eventAction: "workflow_dispatch",
          dispatchAdvanceParentTarget,
        }),
      ),
      hA = harness(),
      subs = [issue(CHILD_REPO, 3, vo.KanbanStatus.Done)],
      advRes = await hA.handler.handle(hA.ctx(subs, "ai/project-1", repo));
    assert.equal(dRes.success && dRes.data?.parentIssueNumber?.getValue(), 1);
    assert.equal(
      advRes.success && advRes.data?.action.getValue(),
      "opened_integration_pr",
    );
  });
});
