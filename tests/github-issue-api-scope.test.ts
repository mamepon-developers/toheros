import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../core/entities/errors/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  IssueNumber,
  RepositorySlug,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";

const makeApi = () => {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const http = {
    rest: async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      return { number: 5 };
    },
    graphql: async () => ({}),
  };
  return {
    api: new GitHubIssueApi(http as unknown as IGitHubHttpClient),
    calls,
  };
};

describe("GitHubIssueApi スコープ解決", () => {
  it("TrackerScopeVo と RepositorySlug で同一の URL・ペイロードになる", async () => {
    const a = makeApi();
    const b = makeApi();
    const n = new IssueNumber(5);
    await a.api.getIssue(TrackerScopeVo.github("o/r"), n);
    await a.api.updateBody(TrackerScopeVo.github("o/r"), n, "x");
    await b.api.getIssue(
      TrackerScopeVo.fromRepository(new RepositorySlug("o/r")),
      n,
    );
    await b.api.updateBody(
      TrackerScopeVo.fromRepository(new RepositorySlug("o/r")),
      n,
      "x",
    );
    assert.deepEqual(a.calls, b.calls);
    assert.equal(a.calls[0]?.path, "/repos/o/r/issues/5");
  });

  it("Jira スコープは AppError で失敗し HTTP を呼ばない", async () => {
    const { api, calls } = makeApi();
    await assert.rejects(
      api.getIssue(TrackerScopeVo.jira("PROJ"), new IssueNumber(1)),
      AppError,
    );
    await assert.rejects(
      api.getCollaboratorPermission(TrackerScopeVo.jira("PROJ"), "u"),
      AppError,
    );
    assert.equal(calls.length, 0);
  });
});
