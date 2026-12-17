import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RepositorySlug } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { ImplementContextLoader } from "../src/router/implement/stages/ImplementContextLoader.ts";

const repo = new RepositorySlug("owner/repo");
const num = (n: number) => ({ getValue: () => n });

describe("ImplementContextLoader", () => {
  const make = (calls: { find: number; fetchIssue: number }) =>
    new ImplementContextLoader(
      {
        repo: () => repo,
        loadConfig: () => ({ c: 1 }),
        readEventPayload: () => null,
        resolveDefaultBranch: async () => "main",
        commitAuthor: () => "author",
        runUrl: () => "url",
      } as never,
      {
        resolveTriggerIssue: async () => ({
          dto: { tag: "dto" },
          raw: { hasParent: num(0) },
          events: [],
          fromEvent: true,
        }),
        fetchTrustedIssueComments: async () => [],
        fetchIssue: async () => {
          calls.fetchIssue++;
          return { dto: { tag: "fresh" } };
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        findOpenByHead: async () => {
          calls.find++;
          return null;
        },
      } as never,
      { STAGE_ISSUE_NUMBER: "7", STAGE_ARTIFACT_DIR: " /tmp/a " },
    );
  it("遅延 API は呼ばれた時のみ実行され、PR が無ければ再開なし", async () => {
    const calls = { find: 0, fetchIssue: 0 };
    const ctx = await make(calls).load();
    assert.equal(ctx.parentIssueNumber, null);
    assert.equal(ctx.projectBranchExists, false);
    assert.equal(ctx.artifactDir, "/tmp/a");
    assert.equal(calls.find, 0);
    assert.equal(calls.fetchIssue, 0);
    assert.equal(await ctx.detectReviewResume?.("b" as never), null);
    assert.equal(calls.find, 1);
    await ctx.reloadLatestIssue?.();
    assert.equal(calls.fetchIssue, 1);
  });
  it("DI から解決できる", () => {
    const c = buildBaseContainer();
    assert.ok(c.isBound(DI_TYPES.ImplementContextLoader));
  });
  describe("親 Issue の所属リポジトリ判定", () => {
    const makeWithParent = (parentRepo: RepositorySlug) => {
      const eventsRepos: string[] = [];
      const branchRepos: string[] = [];
      const loader = new ImplementContextLoader(
        {
          repo: () => repo,
          loadConfig: () => ({
            branches: { projectBase: { getValue: () => "p" } },
          }),
          readEventPayload: () => null,
          resolveDefaultBranch: async () => "main",
          commitAuthor: () => "author",
          runUrl: () => "url",
        } as never,
        {
          resolveTriggerIssue: async () => ({
            dto: { tag: "dto" },
            raw: { hasParent: num(1) },
            events: [],
            fromEvent: true,
          }),
          fetchTrustedIssueComments: async () => [],
          fetchIssue: async () => ({ dto: { tag: "fresh" } }),
          fetchIssueEvents: async (r: RepositorySlug) => {
            eventsRepos.push(r.getValue());
            return [];
          },
        } as never,
        {
          fetchHierarchy: async () => ({
            parent: {
              repository: parentRepo,
              issueNumber: num(3),
              labels: [],
            },
            subIssues: [],
            parentSubIssues: [],
          }),
        } as never,
        { needsEventsForDisambiguation: () => true } as never,
        { expandPattern: () => "feature/base-issue-3" } as never,
        {} as never,
        {} as never,
        {
          branchExists: async (r: RepositorySlug) => {
            branchRepos.push(r.getValue());
            return true;
          },
        } as never,
        { STAGE_ISSUE_NUMBER: "7" },
      );
      return { loader, eventsRepos, branchRepos };
    };
    it("親が別リポジトリなら issue.parentInDifferentRepository が true で親 Repo のイベントを取得し子 Repo 統合ブランチは照会しない", async () => {
      const { loader, eventsRepos, branchRepos } = makeWithParent(
        new RepositorySlug("owner/parent"),
      );
      const ctx = await loader.load();
      assert.equal(ctx.issue.parentInDifferentRepository?.getValue(), true);
      assert.equal(ctx.projectBranchExists, false);
      assert.deepEqual(eventsRepos, ["owner/parent"]);
      assert.deepEqual(branchRepos, []);
      const fresh = await ctx.reloadLatestIssue?.();
      assert.equal(fresh?.parentInDifferentRepository?.getValue(), true);
    });
    it("親が同一リポジトリなら issue.parentInDifferentRepository は false で従来どおり挙動する", async () => {
      const { loader, eventsRepos, branchRepos } = makeWithParent(repo);
      const ctx = await loader.load();
      assert.equal(ctx.issue.parentInDifferentRepository?.getValue(), false);
      assert.equal(ctx.projectBranchExists, true);
      assert.deepEqual(eventsRepos, ["owner/repo"]);
      assert.deepEqual(branchRepos, ["owner/repo"]);
    });
  });
});
