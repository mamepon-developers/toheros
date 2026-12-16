import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BranchName,
  IssueNumber,
  ItemStateVo,
  LabelName,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { ParentProjectContextLoader } from "../src/router/implement/shared/ParentProjectContextLoader.ts";

const repo = new RepositorySlug("owner/repo");
const issue = (n: number) => ({
  issueNumber: new IssueNumber(n),
  title: undefined,
  body: undefined,
  state: ItemStateVo.Open,
  labels: [new LabelName("AI")],
});

const make = (h: {
  parent: unknown;
  subIssues: unknown[];
  parentSubIssues: unknown[];
}) => {
  const resolver = {
    toIssueDto: (r: RepositorySlug, raw: { number: number }) => ({
      issueNumber: new IssueNumber(raw.number),
      repository: r,
      labels: [],
    }),
    fetchIssueEvents: async () => [],
    fetchIssue: async (_r: unknown, n: IssueNumber) => ({
      dto: { issueNumber: n, labels: [] },
    }),
  };
  const l = new ParentProjectContextLoader(
    {
      expandPattern: (_p: string, n: IssueNumber) =>
        new BranchName(`b-${n.getValue()}`),
    } as never,
    { needsEventsForDisambiguation: () => false } as never,
    {
      loadConfig: () => ({
        branches: { projectBase: { getValue: () => "p" } },
      }),
      readEventPayload: () => null,
      repo: () => repo,
      resolveDefaultBranch: async () => new BranchName("main"),
    } as never,
    resolver as never,
    { getHierarchy: async () => h } as never,
    {
      branchExists: async () => false,
      findOpenByHead: async () => null,
    } as never,
    { STAGE_PARENT_ISSUE_NUMBER: "9" },
  );
  return l;
};

describe("ParentProjectContextLoader", () => {
  it("inSingletonScope で DI 接続されている", () => {
    const c = buildBaseContainer({});
    const a = c.get(DI_TYPES.ParentProjectContextLoader);
    assert.ok(a instanceof ParentProjectContextLoader);
    assert.equal(a, c.get(DI_TYPES.ParentProjectContextLoader));
  });
  it("親なしの場合 parent は null で buildParentAdvanceContext も null", async () => {
    const l = make({ parent: null, subIssues: [], parentSubIssues: [] });
    const h = await l.fetchHierarchy(repo, new IssueNumber(1));
    assert.equal(h.parent, null);
    assert.equal(
      await l.buildParentAdvanceContext(repo, {} as never, new IssueNumber(1)),
      null,
    );
  });
  it("子なしの親は subIssues が空になる", async () => {
    const l = make({ parent: issue(9), subIssues: [], parentSubIssues: [] });
    const h = await l.fetchHierarchy(repo, new IssueNumber(9));
    assert.equal(h.parent?.issueNumber.getValue(), 9);
    assert.deepEqual(h.subIssues, []);
  });
  it("Cross-Repo では親・子それぞれの実リポジトリを設定する", async () => {
    const parentRepo = new RepositorySlug("org/parent-repo"),
      childRepo = new RepositorySlug("org/child-repo");
    const l = make({
      parent: { ...issue(9), repository: parentRepo },
      subIssues: [{ ...issue(10), repository: childRepo }],
      parentSubIssues: [{ ...issue(11), repository: childRepo }],
    });
    const h = await l.fetchHierarchy(parentRepo, new IssueNumber(10));
    assert.equal(h.parent?.repository.getValue(), "org/parent-repo");
    assert.equal(h.subIssues[0]?.repository.getValue(), "org/child-repo");
    assert.equal(h.parentSubIssues[0]?.repository.getValue(), "org/child-repo");
  });
  it("repository が無い場合は引数 repo にフォールバックする", async () => {
    const l = make({
      parent: issue(9),
      subIssues: [issue(10)],
      parentSubIssues: [],
    });
    const h = await l.fetchHierarchy(repo, new IssueNumber(9));
    assert.equal(h.parent?.repository.getValue(), "owner/repo");
    assert.equal(h.subIssues[0]?.repository.getValue(), "owner/repo");
  });
  it("複数子を順序通りに変換し advance-parent を組み立てる", async () => {
    const l = make({
      parent: issue(9),
      subIssues: [issue(10), issue(11)],
      parentSubIssues: [],
    });
    const h = await l.fetchHierarchy(repo, new IssueNumber(9));
    assert.deepEqual(
      h.subIssues.map((s) => s.issueNumber.getValue()),
      [10, 11],
    );
    const ctx = await l.loadAdvanceParentContext();
    assert.equal(ctx.hierarchy?.parent.issueNumber.getValue(), 9);
    assert.equal(ctx.hierarchy?.subIssues.length, 2);
    assert.equal(ctx.hierarchy?.integrationBranch, null);
    assert.equal(ctx.defaultBranch.getValue(), "main");
    assert.equal(ctx.existingIntegrationPrNumber, null);
  });
});
