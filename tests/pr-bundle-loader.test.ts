import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BodyVo,
  BranchName,
  IssueNumber,
  ItemStateVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { PrBundleLoader } from "../src/router/implement/shared/PrBundleLoader.ts";

const repo = new RepositorySlug("owner/repo");
const prNum = new PullRequestNumber(7);
const evPayload = (mergeable: unknown = null) =>
  ({
    pullRequest: {
      pullRequestNumber: prNum,
      headBranch: new BranchName("feature/x"),
      baseBranch: new BranchName("main"),
      state: null,
      title: new TextVo("T"),
      body: new BodyVo("Closes #5"),
      labels: [],
      mergeable,
      mergeableState: null,
      merged: null,
    },
  }) as never;

const make = (linked: IssueNumber | null = new IssueNumber(5)) => {
  const calls = { get: 0, fetchIssue: 0, comments: 0 };
  const prApi = {
    get: async () => {
      calls.get++;
      return {
        pullRequestNumber: prNum,
        state: ItemStateVo.Open,
        title: new TextVo("T"),
        body: new BodyVo("Closes #5"),
        headBranch: new BranchName("feature/x"),
        baseBranch: new BranchName("main"),
        labels: [],
        mergeable: null,
        mergeableState: null,
        merged: null,
      };
    },
  };
  const resolver = {
    fetchIssue: async () => {
      calls.fetchIssue++;
      return { dto: { marker: "issue" }, raw: {} };
    },
    fetchTrustedIssueComments: async () => {
      calls.comments++;
      return [{ ok: 1 }];
    },
  };
  const l = new PrBundleLoader(
    prApi as never,
    { extractLinkedIssueNumber: () => linked } as never,
    resolver as never,
    {},
  );
  return { l, calls };
};

describe("PrBundleLoader", () => {
  it("buildBaseContainer に inSingletonScope で DI 接続されている", () => {
    const c = buildBaseContainer({});
    assert.ok(c.get(DI_TYPES.PrBundleLoader) instanceof PrBundleLoader);
    assert.equal(
      c.get(DI_TYPES.PrBundleLoader),
      c.get(DI_TYPES.PrBundleLoader),
    );
  });
  it("イベントペイロードが揃っていれば PR 取得 API を呼ばない", async () => {
    const { l, calls } = make();
    const b = await l.resolvePrBundle(repo, evPayload(), new TextVo("#"));
    assert.equal(calls.get, 0);
    assert.equal(b.pr.headBranch.getValue(), "feature/x");
  });
  it("mergeable 必要時にイベントへ値が無ければ API 取得する", async () => {
    const { l, calls } = make();
    await l.resolvePrBundle(repo, evPayload(), new TextVo("#"), {
      requireMergeable: true,
    });
    assert.equal(calls.get, 1);
  });
  it("紐付き Issue と信頼済みコメントを解決する", async () => {
    const { l, calls } = make();
    const b = await l.resolvePrBundle(repo, evPayload(), new TextVo("#"));
    assert.deepEqual([calls.fetchIssue, calls.comments], [1, 1]);
    assert.equal(b.linkedIssueComments.length, 1);
    const n = await l.resolvePrBundle(repo, evPayload(), new TextVo("#"), {
      includeLinkedComments: false,
    });
    assert.equal(n.linkedIssueComments.length, 0);
  });
  it("紐付き Issue が無ければ Issue 取得を行わない", async () => {
    const { l, calls } = make(null);
    const b = await l.resolvePrBundle(repo, evPayload(), new TextVo("#"));
    assert.equal(b.linkedIssue, null);
    assert.equal(calls.fetchIssue, 0);
  });
});
