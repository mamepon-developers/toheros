import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../core/entities/errors/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  IssueNumber,
  RepositorySlug,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";

const makeHttp = () => {
  const calls: unknown[] = [];
  const http = {
    rest: async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      return { labels: [] };
    },
    graphql: async (q: string, v?: unknown) => {
      calls.push({ q, v });
      return { repository: { projectsV2: { nodes: [] } } };
    },
  } as unknown as IGitHubHttpClient;
  return { http, calls };
};

describe("GitHubLabelApi / GitHubProjectBoardApi スコープ解決", () => {
  it("Label: TrackerScopeVo と RepositorySlug で同一の呼び出しになる", async () => {
    const a = makeHttp();
    const b = makeHttp();
    const n = new IssueNumber(3);
    for (const [h, r] of [
      [a, TrackerScopeVo.github("o/r")],
      [b, new RepositorySlug("o/r")],
    ] as const) {
      const api = new GitHubLabelApi(h.http);
      await api.addLabels(r, n, ["x"]);
      await api.setLabels(r, n, ["y"]);
      await api.removeLabel(r, n, "x");
      await api.listLabels(r, n);
    }
    assert.deepEqual(a.calls, b.calls);
    assert.equal(
      (a.calls[0] as { path: string }).path,
      "/repos/o/r/issues/3/labels",
    );
  });

  it("Label: Jira スコープは AppError で HTTP を呼ばない", async () => {
    const h = makeHttp();
    await assert.rejects(
      new GitHubLabelApi(h.http).addLabels(
        TrackerScopeVo.jira("PROJ"),
        new IssueNumber(1),
        ["x"],
      ),
      AppError,
    );
    assert.equal(h.calls.length, 0);
  });

  it("Board: TrackerScopeVo と RepositorySlug で同一の GraphQL 変数になる", async () => {
    const a = makeHttp();
    const b = makeHttp();
    await new GitHubProjectBoardApi(a.http).resolveBoard({
      repository: new RepositorySlug("x/y"),
      scope: TrackerScopeVo.github("o/r"),
    });
    await new GitHubProjectBoardApi(b.http).resolveBoard({
      repository: new RepositorySlug("o/r"),
    });
    assert.deepEqual(a.calls, b.calls);
  });

  it("Board: Jira スコープは AppError", async () => {
    const h = makeHttp();
    await assert.rejects(
      new GitHubProjectBoardApi(h.http).resolveBoard({
        repository: new RepositorySlug("o/r"),
        scope: TrackerScopeVo.jira("PROJ"),
      }),
      AppError,
    );
  });
});
