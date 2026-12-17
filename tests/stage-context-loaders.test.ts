import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BranchName,
  IssueNumber,
  PullRequestNumber,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { EvaluateGateContextLoader } from "../src/router/implement/stages/EvaluateGateContextLoader.ts";
import { ResolveCacheContextLoader } from "../src/router/implement/stages/ResolveCacheContextLoader.ts";
import { SyncKanbanContextLoader } from "../src/router/implement/stages/SyncKanbanContextLoader.ts";

const repo = new RepositorySlug("owner/repo");

describe("EvaluateGateContextLoader", () => {
  const make = (
    calls: { get: number; fetchIssue: number },
    linked: boolean,
  ) => {
    const pr = {
      pullRequestNumber: new PullRequestNumber(5),
      linkedIssueNumber: linked ? new IssueNumber(7) : null,
    };
    return new EvaluateGateContextLoader(
      {
        repo: () => repo,
        readEventPayload: () => null,
        loadPrStageConfig: async () => ({ issueKeyPrefix: "x" }),
        resolveDefaultBranch: async () => new BranchName("main"),
        runUrl: () => "http://run",
      } as never,
      {
        fetchIssue: async () => {
          calls.fetchIssue++;
          return { dto: { tag: "latest" } };
        },
      } as never,
      {
        resolvePrBundle: async () => ({
          pr,
          linkedIssue: null,
          linkedIssueComments: [],
        }),
      } as never,
      {
        get: async () => {
          calls.get++;
          return { state: "open", labels: [] };
        },
      } as never,
    );
  };
  it("load では API を呼ばず、reloadLatestState 呼び出し時のみ取得する", async () => {
    const calls = { get: 0, fetchIssue: 0 };
    const ctx = await make(calls, true).load();
    assert.equal(ctx.runUrl?.getValue(), "http://run");
    assert.equal(calls.get, 0);
    assert.equal(calls.fetchIssue, 0);
    const latest = await ctx.reloadLatestState?.();
    assert.equal(calls.get, 1);
    assert.equal(calls.fetchIssue, 1);
    assert.deepEqual(latest?.linkedIssue, { tag: "latest" } as never);
  });
  it("リンク Issue が無ければ Issue を取得せず null を返す", async () => {
    const calls = { get: 0, fetchIssue: 0 };
    const ctx = await make(calls, false).load();
    const latest = await ctx.reloadLatestState?.();
    assert.equal(calls.fetchIssue, 0);
    assert.equal(latest?.linkedIssue, null);
  });
});

describe("SyncKanbanContextLoader", () => {
  const make = (hasParent: boolean | undefined) =>
    new SyncKanbanContextLoader(
      {
        repo: () => repo,
        loadConfig: () => ({ tag: "cfg" }),
        readEventPayload: () => null,
      } as never,
      {
        resolveTriggerIssue: async () => ({
          dto: { tag: "issue" },
          raw: {
            hasParent:
              hasParent === undefined
                ? undefined
                : { getValue: () => hasParent },
          },
          events: [],
        }),
        fetchIssue: async () => ({ dto: { tag: "latest" } }),
      } as never,
      { buildParentAdvanceContext: async () => ({ tag: "adv" }) } as never,
      { STAGE_ISSUE_NUMBER: "3", STAGE_TRIGGER_LABEL: "AI" },
    );
  it("親なし（明示 false）では loadParentAdvanceContext を持たない", async () => {
    const ctx = await make(false).load();
    assert.equal(ctx.loadParentAdvanceContext, undefined);
    assert.equal(ctx.eventAction, "labeled");
    assert.equal(ctx.triggerLabel, "AI");
  });
  it("親有無が不明なら遅延ロードを委譲する", async () => {
    const ctx = await make(undefined).load();
    assert.deepEqual(await ctx.loadParentAdvanceContext?.(), {
      tag: "adv",
    } as never);
    assert.deepEqual(await ctx.loadLatestIssue?.(), { tag: "latest" } as never);
  });
  it("hasParent=true のとき親 Issue が別リポジトリなら true、同一リポジトリまたは取得失敗なら false を設定する", async () => {
    const makeWithHierarchy = (
      fetchHierarchy: () => Promise<{
        parent: { repository: RepositorySlug } | null;
      }>,
    ) =>
      new SyncKanbanContextLoader(
        {
          repo: () => repo,
          loadConfig: () => ({ tag: "cfg" }),
          readEventPayload: () => null,
        } as never,
        {
          resolveTriggerIssue: async () => ({
            dto: { tag: "issue" },
            raw: { hasParent: { getValue: () => true } },
            events: [],
          }),
          fetchIssue: async () => ({ dto: { tag: "latest" } }),
        } as never,
        {
          fetchHierarchy,
          buildParentAdvanceContext: async () => null,
        } as never,
        { STAGE_ISSUE_NUMBER: "3" },
      );

    const crossCtx = await makeWithHierarchy(async () => ({
      parent: { repository: new RepositorySlug("owner/parent-repo") },
    })).load();
    assert.equal(crossCtx.hasParent, true);
    assert.equal(crossCtx.issue.parentInDifferentRepository?.getValue(), true);
    const crossLatest = await crossCtx.loadLatestIssue?.();
    assert.equal(crossLatest?.parentInDifferentRepository?.getValue(), true);

    const sameCtx = await makeWithHierarchy(async () => ({
      parent: { repository: repo },
    })).load();
    assert.equal(sameCtx.issue.parentInDifferentRepository?.getValue(), false);

    const errCtx = await makeWithHierarchy(async () => {
      throw new Error("network error");
    }).load();
    assert.equal(errCtx.issue.parentInDifferentRepository?.getValue(), false);
  });

  describe("workflow_dispatch の parent_repository 検証", () => {
    const makeDispatch = (
      selfRepo: RepositorySlug,
      dispatchRepo: RepositorySlug | undefined,
    ) =>
      new SyncKanbanContextLoader(
        {
          repo: () => selfRepo,
          loadConfig: () => ({ tag: "cfg" }),
          readEventPayload: () => ({
            dispatchParentIssueNumber: new IssueNumber(9),
            dispatchParentRepository: dispatchRepo,
          }),
        } as never,
        {
          toIssueDto: (r: RepositorySlug, i: { number: number }) => ({
            repository: r,
            number: i.number,
          }),
        } as never,
        {} as never,
        { STAGE_EVENT_NAME: "workflow_dispatch" },
      );
    it("別リポジトリ指定は reject する", async () => {
      await assert.rejects(
        makeDispatch(
          new RepositorySlug("org/a"),
          new RepositorySlug("org/b"),
        ).load(),
        /parent_repository は自リポジトリ以外/,
      );
    });
    it("自リポジトリ指定は成功する", async () => {
      const ctx = await makeDispatch(
        new RepositorySlug("org/a"),
        new RepositorySlug("org/a"),
      ).load();
      assert.equal(
        ctx.dispatchAdvanceParentTarget?.parentRepository.getValue(),
        "org/a",
      );
    });
    it("大文字小文字違いは許可する", async () => {
      const ctx = await makeDispatch(
        new RepositorySlug("Org/A"),
        new RepositorySlug("org/a"),
      ).load();
      assert.equal(
        ctx.dispatchAdvanceParentTarget?.parentIssueNumber.getValue(),
        9,
      );
    });
    it("未指定なら repo にフォールバックする", async () => {
      const ctx = await makeDispatch(
        new RepositorySlug("org/a"),
        undefined,
      ).load();
      assert.equal(
        ctx.dispatchAdvanceParentTarget?.parentRepository.getValue(),
        "org/a",
      );
    });
  });
});

describe("ResolveCacheContextLoader", () => {
  it("設定読み込み失敗時も packageManager null で組み立てる", async () => {
    const l = new ResolveCacheContextLoader(
      {
        resolvePackageManagerCache: () => ({
          cacheDependencyPath: { getValue: () => "" },
          cache: { getValue: () => "" },
        }),
      } as never,
      {
        loadConfig: () => {
          throw new Error("x");
        },
      } as never,
      { capture: () => "" } as never,
      { outputFilePath: () => null } as never,
      { PNPM_HOME: "/p" },
    );
    const ctx = await l.load();
    assert.equal(ctx.packageManager, null);
    assert.equal(ctx.pnpmHome?.getValue(), "/p");
    assert.equal(ctx.outputFilePath, undefined);
  });
});

describe("Stage Loader DI 登録", () => {
  it("3 Loader がコンテナから解決できる", () => {
    const c = buildBaseContainer({});
    for (const t of [
      DI_TYPES.ResolveCacheContextLoader,
      DI_TYPES.SyncKanbanContextLoader,
      DI_TYPES.EvaluateGateContextLoader,
    ])
      assert.ok(c.isBound(t));
  });
});
