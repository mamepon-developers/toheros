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
});
