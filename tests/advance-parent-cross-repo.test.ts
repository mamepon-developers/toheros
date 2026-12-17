import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  AdvanceParentProjectContextDto,
  IssueContextDto,
} from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IProjectLogic } from "../src/logic/interfaces/IProjectLogic.ts";
import type { IStateTransitionLogic } from "../src/logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../src/logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";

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
      c.get<IProjectLogic>(DI_TYPES.ProjectLogic),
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
  ): AdvanceParentProjectContextDto => ({
    repository: PARENT_REPO,
    defaultBranch: new vo.BranchName("main"),
    config,
    ...(parentRepository ? { parentRepository } : {}),
    hierarchy: {
      parent: issue(PARENT_REPO, 1, vo.KanbanStatus.Project),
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
    assert.ok(!h.calls.includes("close"));
  });

  it("一部の子 Repo の Sub-issue が未完了なら NotReady で何も呼ばない", async () => {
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
    assert.deepEqual(h.calls, []);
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
      "status:done",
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
