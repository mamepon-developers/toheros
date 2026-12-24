import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RepositorySlug } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { PromoteReleaseContextLoader } from "../src/router/implement/stages/PromoteReleaseContextLoader.ts";

const repo = new RepositorySlug("owner/repo");

describe("PromoteReleaseContextLoader", () => {
  const make = (env: NodeJS.ProcessEnv, calls: string[]) =>
    new PromoteReleaseContextLoader(
      {
        repo: () => repo,
        readEventPayload: () => null,
        loadPrStageConfig: async () => ({ issueKeyPrefix: "#" }),
        resolveDefaultBranch: async () => "main",
        commitAuthor: () => "author",
        runUrl: () => "url",
      } as never,
      {
        fetchIssue: async () => ({ dto: { tag: "fresh" } }),
      } as never,
      {
        resolvePrBundle: async () => ({
          pr: { pullRequestNumber: 5, linkedIssueNumber: 9 },
          prState: "open",
          linkedIssue: null,
          mergeable: null,
          mergeableState: null,
          prMerged: null,
        }),
      } as never,
      { buildParentAdvanceContext: async () => null } as never,
      {
        assertTrustedReviewTrigger: async () => {
          calls.push("assert");
        },
        filterTrusted: async (_r: unknown, items: unknown[]) => {
          calls.push("filter");
          return items;
        },
      } as never,
      {
        resolveLatestApprovedCommitId: () => "approved-sha",
      } as never,
      {
        listReviews: async () => [{}],
        get: async () => ({
          state: "open",
          headSha: "abc",
          labels: [],
          merged: true,
        }),
        waitForHeadCiState: async () => "succeeded",
      } as never,
      env,
    );
  it("コンテキストを組み立て、リローダは呼ばれるまで取得しない", async () => {
    const calls: string[] = [];
    const ctx = await make(
      { STAGE_CONFLICT_AI_ENABLED: "true", STAGE_ARTIFACT_DIR: " /tmp/a " },
      calls,
    ).load();
    assert.deepEqual(calls, ["assert"]);
    assert.equal(ctx.hasAnthropicAuth, true);
    assert.equal(ctx.artifactDir, "/tmp/a");
    assert.equal(ctx.defaultBranch, "main");
    assert.equal(await ctx.loadParentAdvanceContext?.(), null);
    const latest = await ctx.reloadLatestState?.();
    assert.deepEqual(calls, ["assert", "filter"]);
    assert.equal(latest?.headSha, "abc");
    assert.equal(latest?.approvedCommitId, "approved-sha");
    assert.deepEqual(latest?.linkedIssue, { tag: "fresh" });
    assert.equal(latest?.prMerged, true);
  });
  it("認証フラグ未設定なら undefined、false なら false", async () => {
    assert.equal((await make({}, []).load()).hasAnthropicAuth, undefined);
    assert.equal(
      (await make({ STAGE_HAS_ANTHROPIC_AUTH: "false" }, []).load())
        .hasAnthropicAuth,
      false,
    );
  });
  it("DI から解決できる", () => {
    assert.ok(
      buildBaseContainer().isBound(DI_TYPES.PromoteReleaseContextLoader),
    );
  });
});
