import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RepositorySlug } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { RevisePrContextLoader } from "../src/router/implement/stages/RevisePrContextLoader.ts";

const repo = new RepositorySlug("owner/repo");

describe("RevisePrContextLoader", () => {
  const make = (env: NodeJS.ProcessEnv, order: string[]) =>
    new RevisePrContextLoader(
      {
        repo: () => repo,
        readEventPayload: () => null,
        loadPrStageConfig: async () => ({ issueKeyPrefix: "#" }),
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
          linkedIssueComments: [],
        }),
      } as never,
      {
        assertTrustedReviewTrigger: async () => {
          order.push("assert");
        },
        filterTrusted: async (_r: unknown, items: unknown[]) => {
          order.push("filter");
          return items.filter((i) => (i as { trusted?: boolean }).trusted);
        },
      } as never,
      {
        listReviews: async () => [{ trusted: true }, { trusted: false }],
        listReviewComments: async () => [{ trusted: false }],
        listComments: async () => [],
        listFailedCheckRuns: async () => [],
        getSelfAppIdentity: () => null,
        get: async () => ({ state: "open", headSha: "abc" }),
      } as never,
      env,
    );
  it("信頼済みのみを返し、トリガー検証が先に走る", async () => {
    const order: string[] = [];
    const ctx = await make(
      { STAGE_REVIEW_ID: "12", STAGE_ARTIFACT_DIR: " /tmp/a " },
      order,
    ).load();
    assert.equal(order[0], "assert");
    assert.equal(ctx.reviews.length, 1);
    assert.equal(ctx.inlineComments.length, 0);
    assert.equal(ctx.targetReviewId?.getValue(), 12);
    assert.equal(ctx.artifactDir?.getValue(), "/tmp/a");
    const latest = await ctx.reloadLatestState?.();
    assert.equal(latest?.headSha, "abc");
    assert.deepEqual(latest?.linkedIssue, { tag: "fresh" });
  });
  it("環境変数が無ければ targetReviewId / artifactDir は空", async () => {
    const ctx = await make({}, []).load();
    assert.equal(ctx.targetReviewId, null);
    assert.equal(ctx.artifactDir, undefined);
  });
  it("DI から解決できる", () => {
    assert.ok(buildBaseContainer().isBound(DI_TYPES.RevisePrContextLoader));
  });
});
