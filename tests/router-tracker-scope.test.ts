import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BranchName,
  IssueNumber,
  RepositorySlug,
  TextVo,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { IssueContextResolver } from "../src/router/implement/shared/IssueContextResolver.ts";
import { ParentProjectContextLoader } from "../src/router/implement/shared/ParentProjectContextLoader.ts";

const repo = new RepositorySlug("code-owner/code-repo"),
  ticketRepo = new RepositorySlug("ticket-owner/parent-repo");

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

  it("チケット先（親リポジトリ）とコードリポジトリ先が異なる場合、チケット系 API には親側の TrackerScopeVo を渡し Context.repository はコードリポジトリを維持する", async () => {
    const ticketScopes: unknown[] = [];
    const issueApi = {
      getIssue: async (scope: unknown) => {
        ticketScopes.push(scope);
        return {
          issueNumber: new IssueNumber(10),
          labels: [],
          state: "open",
        };
      },
      getHierarchy: async (scope: unknown) => {
        ticketScopes.push(scope);
        return { parent: null, subIssues: [], parentSubIssues: [] };
      },
    };
    const resolver = new IssueContextResolver(
      {} as never,
      {} as never,
      issueApi as never,
      { resolveLatestStatus: () => null } as never,
      { extractRiskFromLabels: () => ({}) } as never,
    );
    const loader = new ParentProjectContextLoader(
      { expandPattern: () => new BranchName("feature/base-issue-10") } as never,
      { needsEventsForDisambiguation: () => false } as never,
      {
        repo: () => repo,
        loadConfig: () => ({
          branches: { projectBase: new TextVo("feature/base-issue-{{issue}}") },
        }),
        readEventPayload: () => null,
        resolveDefaultBranch: async () => new BranchName("main"),
      } as never,
      resolver,
      issueApi as never,
      { branchExists: async () => false } as never,
      { STAGE_PARENT_ISSUE_NUMBER: "10" },
    );
    const ctx = await loader.loadAdvanceParentContext(ticketRepo);
    assert.equal(ticketScopes.length, 2);
    for (const s of ticketScopes) {
      assert.ok(s instanceof TrackerScopeVo);
      assert.equal(s.getValue(), "ticket-owner/parent-repo");
    }
    assert.ok(ctx.repository.equals(repo));
    assert.ok(ctx.parentRepository?.equals(ticketRepo));
  });
});
