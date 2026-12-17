import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IssueNumber,
  RepositorySlug,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { IssueContextResolver } from "../src/router/implement/shared/IssueContextResolver.ts";
import { ParentProjectContextLoader } from "../src/router/implement/shared/ParentProjectContextLoader.ts";

const repo = new RepositorySlug("code-owner/code-repo");

describe("Router Loader のチケット管理空間とコードリポジトリの区別", () => {
  it("IssueContextResolver はチケット系 API に TrackerScopeVo を渡し、DTO の repository はコードリポジトリのまま", async () => {
    const scopes: unknown[] = [];
    const issueApi = {
      getIssue: async (scope: unknown) => {
        scopes.push(scope);
        return {
          issueNumber: new IssueNumber(1),
          labels: [],
          state: "open",
        };
      },
    };
    const resolver = new IssueContextResolver(
      {} as never,
      {} as never,
      issueApi as never,
      { resolveLatestStatus: () => null } as never,
      { extractRiskFromLabels: () => ({}) } as never,
    );
    const { dto } = await resolver.fetchIssue(repo, new IssueNumber(1));
    assert.ok(scopes[0] instanceof TrackerScopeVo);
    assert.ok(
      (scopes[0] as TrackerScopeVo).equals(TrackerScopeVo.fromRepository(repo)),
    );
    assert.equal(dto.repository, repo);
  });

  it("ParentProjectContextLoader.fetchHierarchy は getHierarchy に TrackerScopeVo を渡す", async () => {
    const scopes: unknown[] = [];
    const issueApi = {
      getHierarchy: async (scope: unknown) => {
        scopes.push(scope);
        return { parent: null, subIssues: [], parentSubIssues: [] };
      },
    };
    const loader = new ParentProjectContextLoader(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      issueApi as never,
      {} as never,
      {},
    );
    const h = await loader.fetchHierarchy(repo, new IssueNumber(2));
    assert.equal(h.parent, null);
    assert.ok(scopes[0] instanceof TrackerScopeVo);
    assert.equal(
      (scopes[0] as TrackerScopeVo).getValue(),
      "code-owner/code-repo",
    );
  });
});
