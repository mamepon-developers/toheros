import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  PullRequestNumber,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";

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
const OTHER = (status: string, conclusion: string | null): Run => ({
  status,
  conclusion,
  details_url: "https://github.com/a/b/actions/runs/111/job/2",
});

const check = async (
  runs: Run[],
  status: { state: string; total_count: number } = {
    state: "success",
    total_count: 0,
  },
  totalCount = runs.length,
): Promise<boolean> => {
  const api = new GitHubPullRequestApi({
    rest: async <T>(path: string) => {
      if (path.endsWith("/pulls/1")) return { head: { sha: "abc" } } as T;
      if (path.includes("/check-runs"))
        return { total_count: totalCount, check_runs: runs } as T;
      return status as T;
    },
    graphql: async <T>() => ({}) as T,
  });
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
    assert.equal(await check([SELF, OTHER("completed", "success")]), true);
  });
  it("他の run が失敗系なら false", async () => {
    for (const c of ["failure", "cancelled", "timed_out", "action_required"])
      assert.equal(await check([SELF, OTHER("completed", c)]), false, c);
  });
  it("他の run が queued / in_progress なら false", async () => {
    assert.equal(await check([SELF, OTHER("queued", null)]), false);
    assert.equal(await check([SELF, OTHER("in_progress", null)]), false);
  });
  it("combined status が failure / pending なら false", async () => {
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
    assert.equal(await check([SELF]), false);
  });
  it("total_count が取得件数を超える場合は false", async () => {
    assert.equal(
      await check([OTHER("completed", "success")], undefined, 5),
      false,
    );
  });
});
