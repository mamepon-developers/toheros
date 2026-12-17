import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  CollaboratorPermissionVo,
  CommitSha,
  PullRequestNumber,
  RepositorySlug,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";

const SHA = "a".repeat(40);
const repo = new RepositorySlug("org/repo");
const prNum = new PullRequestNumber(5);

const makeHttp = (
  rest: (path: string, init?: RequestInit) => unknown,
): IGitHubHttpClient => ({
  rest: async <T>(path: string, init?: RequestInit) =>
    (await rest(path, init)) as T,
  graphql: async <T>() => ({}) as T,
});

describe("client: commitId / getCollaboratorPermission / expectedHeadSha", () => {
  it("listReviews は commit_id を CommitSha 化し、欠落・不正値は null にする", async () => {
    const api = new GitHubPullRequestApi(
      makeHttp(() => [
        { id: 1, commit_id: SHA },
        { id: 2 },
        { commit_id: "x" },
      ]),
    );
    const reviews = await api.listReviews(repo, prNum);
    assert.equal(reviews[0]?.commitId?.getValue(), SHA);
    assert.equal(reviews[1]?.commitId, null);
    assert.equal(reviews[2]?.commitId, null);
  });

  it("GitHubIssueApi.getCollaboratorPermission は権限を返し、失敗時は none", async () => {
    const ok = new GitHubIssueApi(makeHttp(() => ({ permission: "write" })));
    assert.equal(
      (
        await ok.getCollaboratorPermission(
          TrackerScopeVo.fromRepository(repo),
          "alice",
        )
      ).equals(CollaboratorPermissionVo.Write),
      true,
    );
    const ng = new GitHubIssueApi(
      makeHttp(() => {
        throw new Error("404");
      }),
    );
    assert.equal(
      (
        await ng.getCollaboratorPermission(
          TrackerScopeVo.fromRepository(repo),
          "bob",
        )
      ).equals(CollaboratorPermissionVo.None),
      true,
    );
  });

  it("squashMerge は expectedHeadSha 指定時のみ sha をボディに含める", async () => {
    const bodies: unknown[] = [];
    const api = new GitHubPullRequestApi(
      makeHttp((_p, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return {};
      }),
    );
    await api.squashMerge(repo, prNum);
    await api.squashMerge(repo, prNum, undefined, CommitSha.of(SHA));
    assert.deepEqual(bodies, [
      { merge_method: "squash" },
      { merge_method: "squash", sha: SHA },
    ]);
  });
});
