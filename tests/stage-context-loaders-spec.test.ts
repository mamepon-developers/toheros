import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IssueNumber, RepositorySlug } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { DecomposeProjectContextLoader } from "../src/router/implement/stages/DecomposeProjectContextLoader.ts";
import { WriteSpecContextLoader } from "../src/router/implement/stages/WriteSpecContextLoader.ts";

const repo = new RepositorySlug("owner/repo");
const num = (n: number) => ({ getValue: () => n });

describe("WriteSpecContextLoader", () => {
  const make = (calls: { fetchIssue: number; comments: number }) =>
    new WriteSpecContextLoader(
      {
        repo: () => repo,
        loadConfig: () => ({ c: 1 }),
        readEventPayload: () => null,
      } as never,
      {
        resolveTriggerIssue: async () => ({
          dto: { tag: "dto" },
          raw: { subIssueCount: num(2), hasParent: num(0) },
          events: [],
          fromEvent: true,
        }),
        fetchTrustedIssueComments: async () => {
          calls.comments++;
          return [];
        },
        fetchIssue: async () => {
          calls.fetchIssue++;
          return {
            dto: { tag: "fresh", labels: [] },
            raw: { hasParent: undefined, subIssueCount: undefined },
          };
        },
      } as never,
      {} as never,
      { needsEventsForDisambiguation: () => false } as never,
      { STAGE_ISSUE_NUMBER: "7", STAGE_EVENT_ACTION: " Edited " },
    );
  it("reloadLatestState は遅延取得し、labeled 以外ではコメントを取得しない", async () => {
    const calls = { fetchIssue: 0, comments: 0 };
    const ctx = await make(calls).load();
    assert.equal(ctx.eventAction, "edited");
    assert.equal(ctx.subIssueCount, 2);
    assert.equal(calls.comments, 0);
    assert.equal(calls.fetchIssue, 0);
    const latest = await ctx.reloadLatestState?.();
    assert.equal(calls.fetchIssue, 1);
    assert.equal(latest?.subIssueCount.getValue(), 0);
  });
});

describe("DecomposeProjectContextLoader", () => {
  it("reloadLatestState は遅延取得し、階層から件数を集約する", async () => {
    const calls = { getIssue: 0 };
    const l = new DecomposeProjectContextLoader(
      {
        repo: () => repo,
        loadConfig: () => ({}),
        readEventPayload: () => null,
        resolveDefaultBranch: async () => "main",
        runUrl: () => "http://run",
      } as never,
      {
        resolveTriggerIssue: async () => ({
          dto: { title: { getValue: () => "t" } },
          raw: { nodeId: { getValue: () => "N" } },
          events: [],
        }),
        fetchTrustedIssueComments: async () => [],
        toIssueDto: () => ({ tag: "latest" }),
      } as never,
      {
        fetchHierarchy: async () => ({ parent: null, subIssues: [1, 2] }),
      } as never,
      { needsEventsForDisambiguation: () => false } as never,
      {} as never,
      {
        getIssue: async () => {
          calls.getIssue++;
          return {
            issueNumber: new IssueNumber(7),
            nodeId: { getValue: () => "" },
            labels: [],
          };
        },
      } as never,
      { STAGE_ISSUE_NUMBER: "7" },
    );
    const ctx = await l.load();
    assert.equal(ctx.existingSubIssueCount, 2);
    assert.equal(calls.getIssue, 0);
    const latest = await ctx.reloadLatestState?.();
    assert.equal(calls.getIssue, 1);
    assert.equal(latest?.existingSubIssueCount.getValue(), 2);
    assert.equal(latest?.issueNodeId?.getValue(), "N");
    assert.equal(ctx.issue.parentInDifferentRepository?.getValue(), false);
    assert.equal(latest?.parentInDifferentRepository?.getValue(), false);
  });
  it("load() と reloadLatestState() の双方で親 Issue が別リポジトリか同一リポジトリかを判定して設定する", async () => {
    const parentRepo = new RepositorySlug("owner/parent-repo");
    let currentParentRepo: RepositorySlug = parentRepo;
    const l = new DecomposeProjectContextLoader(
      {
        repo: () => repo,
        loadConfig: () => ({}),
        readEventPayload: () => null,
        resolveDefaultBranch: async () => "main",
        runUrl: () => "http://run",
      } as never,
      {
        resolveTriggerIssue: async () => ({
          dto: { title: { getValue: () => "t" } },
          raw: { nodeId: { getValue: () => "N" } },
          events: [],
        }),
        fetchTrustedIssueComments: async () => [],
        toIssueDto: () => ({ tag: "latest" }),
      } as never,
      {
        fetchHierarchy: async () => ({
          parent: { repository: currentParentRepo },
          subIssues: [],
        }),
      } as never,
      { needsEventsForDisambiguation: () => false } as never,
      {} as never,
      {
        getIssue: async () => ({
          issueNumber: new IssueNumber(7),
          nodeId: { getValue: () => "N" },
          labels: [],
        }),
      } as never,
      { STAGE_ISSUE_NUMBER: "7" },
    );
    const ctx = await l.load();
    assert.equal(ctx.hasParent, true);
    assert.equal(ctx.issue.parentInDifferentRepository?.getValue(), true);
    const latestCrossRepo = await ctx.reloadLatestState?.();
    assert.equal(
      latestCrossRepo?.parentInDifferentRepository?.getValue(),
      true,
    );
    assert.equal(
      latestCrossRepo?.issue.parentInDifferentRepository?.getValue(),
      true,
    );

    // 同一リポジトリの親の場合は false になる
    currentParentRepo = repo;
    const sameRepoCtx = await l.load();
    assert.equal(
      sameRepoCtx.issue.parentInDifferentRepository?.getValue(),
      false,
    );
    const latestSameRepo = await sameRepoCtx.reloadLatestState?.();
    assert.equal(
      latestSameRepo?.parentInDifferentRepository?.getValue(),
      false,
    );
    assert.equal(
      latestSameRepo?.issue.parentInDifferentRepository?.getValue(),
      false,
    );
  });
});

describe("Stage Loader DI 登録 (write-spec / decompose-project)", () => {
  it("2 Loader がコンテナに登録されている", () => {
    const c = buildBaseContainer({});
    assert.ok(c.isBound(DI_TYPES.WriteSpecContextLoader));
    assert.ok(c.isBound(DI_TYPES.DecomposeProjectContextLoader));
  });
});
