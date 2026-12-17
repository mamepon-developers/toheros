import "reflect-metadata";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  CountVo,
  IssueNumber,
  IssueStateFilterVo,
  ItemStateVo,
  LabelColorVo,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
  TitleVo,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { GitHubActionsRunContext } from "../src/client/implement/GitHubActionsRunContext.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import { GitHubPullRequestLabelApi } from "../src/client/implement/GitHubPullRequestLabelApi.ts";

type RecordedRestCall = { path: string; method: string; body?: unknown };

describe("Client layer — GitHubLabelApi & interface purity", () => {
  it("keeps src/client/interfaces free of GitHubHttpClient / GitHubHttpError imports", () => {
    const dir = join(import.meta.dirname, "..", "src", "client", "interfaces");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const src = readFileSync(join(dir, file), "utf8");
      assert.doesNotMatch(
        src,
        /\b(?:IGitHubHttpClient|GitHubHttpClient|GitHubHttpError)\b/,
        file,
      );
    }
  });

  it("ensureLabel skips POST when GET succeeds, creates with color/description on miss, and swallows POST failure", async () => {
    const calls: RecordedRestCall[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "GET" && path.endsWith("/labels/AI")) return {} as T;
        if (method === "GET") throw new Error("404 Not Found");
        if (method === "POST" && (body as { name?: string })?.name === "race")
          throw new Error("422 Already Exists");
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubLabelApi(http),
      repo = new RepositorySlug("org/repo");

    await api.ensureLabel(
      TrackerScopeVo.fromRepository(repo),
      new LabelName("AI"),
      {
        color: new LabelColorVo("5319e7"),
      },
    );
    await api.ensureLabel(TrackerScopeVo.fromRepository(repo), "status:ready", {
      color: new LabelColorVo("0e8a16"),
      description: new TextVo("Ready for implementation"),
    });
    await api.ensureLabel(TrackerScopeVo.fromRepository(repo), "race", {
      color: new LabelColorVo("ededed"),
    });

    assert.deepEqual(calls, [
      { path: "/repos/org/repo/labels/AI", method: "GET", body: undefined },
      {
        path: "/repos/org/repo/labels/status%3Aready",
        method: "GET",
        body: undefined,
      },
      {
        path: "/repos/org/repo/labels",
        method: "POST",
        body: {
          name: "status:ready",
          color: "0e8a16",
          description: "Ready for implementation",
        },
      },
      { path: "/repos/org/repo/labels/race", method: "GET", body: undefined },
      {
        path: "/repos/org/repo/labels",
        method: "POST",
        body: { name: "race", color: "ededed" },
      },
    ]);
  });

  it("addLabels, setLabels, removeLabel, and listLabels issue expected REST paths, methods, and bodies", async () => {
    const calls: RecordedRestCall[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "DELETE") throw new Error("404 Label does not exist");
        if (method === "GET" && path === "/repos/org/repo/issues/42")
          return {
            labels: [{ name: "AI" }, { name: "auto-release:eligible" }],
          } as T;
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubLabelApi(http),
      prApi = new GitHubPullRequestLabelApi(http),
      repo = new RepositorySlug("org/repo");

    await api.addLabels(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(15),
      [],
    );
    await api.addLabels(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(15),
      [new LabelName("AI"), "status:ready"],
    );
    await prApi.setLabels(repo, new PullRequestNumber(42), [
      "AI",
      "auto-release:eligible",
    ]);
    await api.removeLabel(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(15),
      "status:backlog",
    );
    const listed = await prApi.listLabels(repo, new PullRequestNumber(42));

    assert.deepEqual(
      listed.map((l) => l.getValue()),
      ["AI", "auto-release:eligible"],
    );
    assert.deepEqual(calls, [
      {
        path: "/repos/org/repo/issues/15/labels",
        method: "POST",
        body: { labels: ["AI", "status:ready"] },
      },
      {
        path: "/repos/org/repo/issues/42/labels",
        method: "PUT",
        body: { labels: ["AI", "auto-release:eligible"] },
      },
      {
        path: "/repos/org/repo/issues/15/labels/status%3Abacklog",
        method: "DELETE",
        body: undefined,
      },
      {
        path: "/repos/org/repo/issues/42",
        method: "GET",
        body: undefined,
      },
    ]);
  });
});

describe("Client layer — GitHubIssueApi write operations", () => {
  it("createComment, updateBody, close, and create issue expected REST paths, methods, and bodies", async () => {
    const calls: RecordedRestCall[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "POST" && path === "/repos/org/repo/issues")
          return {
            id: 9001,
            node_id: "I_kwDO_267",
            number: 267,
            html_url: "https://github.com/org/repo/issues/267",
          } as T;
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubIssueApi(http),
      repo = new RepositorySlug("org/repo"),
      issueNum = new IssueNumber(25);

    await api.createComment(
      TrackerScopeVo.fromRepository(repo),
      issueNum,
      "hello comment",
    );
    await api.updateBody(
      TrackerScopeVo.fromRepository(repo),
      issueNum,
      "## Updated Spec",
    );
    await api.close(TrackerScopeVo.fromRepository(repo), issueNum);
    const created = await api.create(TrackerScopeVo.fromRepository(repo), {
      title: new TitleVo("feat: client issue api"),
      body: new BodyVo("spec body"),
      labels: [
        new LabelName("AI"),
        new LabelName(" status:backlog "),
        new LabelName(""),
      ],
    });

    assert.equal(created.id.getValue(), 9001);
    assert.equal(created.nodeId.getValue(), "I_kwDO_267");
    assert.equal(created.issueNumber.getValue(), 267);
    assert.equal(
      created.htmlUrl.getValue(),
      "https://github.com/org/repo/issues/267",
    );
    assert.deepEqual(calls, [
      {
        path: "/repos/org/repo/issues/25/comments",
        method: "POST",
        body: { body: "hello comment" },
      },
      {
        path: "/repos/org/repo/issues/25",
        method: "PATCH",
        body: { body: "## Updated Spec" },
      },
      {
        path: "/repos/org/repo/issues/25",
        method: "PATCH",
        body: { state: "closed" },
      },
      {
        path: "/repos/org/repo/issues",
        method: "POST",
        body: {
          title: "feat: client issue api",
          body: "spec body",
          labels: ["AI", "status:backlog"],
        },
      },
    ]);
  });

  it("linkSubIssue links via GraphQL addSubIssue and falls back to REST sub_issues when GraphQL fails", async () => {
    const restCalls: RecordedRestCall[] = [],
      gqlCalls: Array<{
        query: string;
        variables?: Record<string, unknown>;
        headers?: Record<string, string>;
      }> = [];
    let shouldFailGql = false;
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        restCalls.push({ path, method, body });
        if (method === "GET" && path === "/repos/org/repo/issues/100")
          return { node_id: "I_parent_100" } as T;
        if (method === "GET" && path === "/repos/org/repo/issues/101")
          return { id: 5101, node_id: "I_child_101" } as T;
        return {} as T;
      },
      async graphql<T>(
        query: string,
        variables?: Record<string, unknown>,
        headers?: Record<string, string>,
      ): Promise<T> {
        gqlCalls.push({ query, variables, headers });
        if (shouldFailGql) throw new Error("sub_issues GraphQL unavailable");
        return { addSubIssue: { issue: { id: "I_parent_100" } } } as T;
      },
    };
    const api = new GitHubIssueApi(http),
      repo = new RepositorySlug("org/repo");

    await api.linkSubIssue(TrackerScopeVo.fromRepository(repo), {
      parentIssueNumber: new IssueNumber(100),
      parentNodeId: new TextVo("I_parent_100"),
      childIssueNumber: new IssueNumber(102),
      childNodeId: new TextVo("I_child_102"),
      childDatabaseId: new CountVo(5102),
    });
    assert.equal(restCalls.length, 0);
    assert.equal(gqlCalls.length, 1);
    assert.match(gqlCalls[0].query, /addSubIssue\(/);
    assert.deepEqual(gqlCalls[0].variables, {
      parentId: "I_parent_100",
      childId: "I_child_102",
    });
    assert.deepEqual(gqlCalls[0].headers, { "GraphQL-Features": "sub_issues" });

    shouldFailGql = true;
    await api.linkSubIssue(TrackerScopeVo.fromRepository(repo), {
      parentIssueNumber: new IssueNumber(100),
      childIssueNumber: new IssueNumber(101),
    });
    assert.equal(gqlCalls.length, 2);
    assert.deepEqual(restCalls, [
      { path: "/repos/org/repo/issues/100", method: "GET", body: undefined },
      { path: "/repos/org/repo/issues/101", method: "GET", body: undefined },
      {
        path: "/repos/org/repo/issues/100/sub_issues",
        method: "POST",
        body: { sub_issue_id: 5101 },
      },
    ]);
  });

  it("linkSubIssue は childRepository 指定時に子の node_id/databaseId を子リポジトリで解決し、REST フォールバックも Cross-Repo で動作する", async () => {
    const restCalls: RecordedRestCall[] = [],
      gqlCalls: Array<{ variables?: Record<string, unknown> }> = [];
    let shouldFailGql = false;
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        restCalls.push({ path, method, body });
        if (method === "GET" && path === "/repos/org/parent-repo/issues/1")
          return { node_id: "I_parent_1" } as T;
        if (method === "GET" && path === "/repos/org/child-repo/issues/5")
          return { id: 9005, node_id: "I_child_5" } as T;
        return {} as T;
      },
      async graphql<T>(
        _query: string,
        variables?: Record<string, unknown>,
      ): Promise<T> {
        gqlCalls.push({ variables });
        if (shouldFailGql) throw new Error("sub_issues GraphQL unavailable");
        return { addSubIssue: { issue: { id: "I_parent_1" } } } as T;
      },
    };
    const api = new GitHubIssueApi(http),
      parentRepo = new RepositorySlug("org/parent-repo"),
      input = {
        parentIssueNumber: new IssueNumber(1),
        childIssueNumber: new IssueNumber(5),
        childRepository: new RepositorySlug("org/child-repo"),
      };

    await api.linkSubIssue(TrackerScopeVo.fromRepository(parentRepo), input);
    assert.deepEqual(
      restCalls.map((c) => c.path),
      ["/repos/org/parent-repo/issues/1", "/repos/org/child-repo/issues/5"],
    );
    assert.deepEqual(gqlCalls[0].variables, {
      parentId: "I_parent_1",
      childId: "I_child_5",
    });

    restCalls.length = 0;
    shouldFailGql = true;
    await api.linkSubIssue(TrackerScopeVo.fromRepository(parentRepo), input);
    assert.deepEqual(restCalls, [
      {
        path: "/repos/org/parent-repo/issues/1",
        method: "GET",
        body: undefined,
      },
      {
        path: "/repos/org/child-repo/issues/5",
        method: "GET",
        body: undefined,
      },
      {
        path: "/repos/org/parent-repo/issues/1/sub_issues",
        method: "POST",
        body: { sub_issue_id: 9005 },
      },
    ]);
  });
});

describe("Client layer — GitHubPullRequestApi branch operations", () => {
  it("branchExists returns true on 200, false on 404, and rethrows non-404 GitHubHttpError", async () => {
    const calls: RecordedRestCall[] = [];
    let mode: "ok" | "404" | "401" = "ok";
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        calls.push({ path, method: init.method ?? "GET" });
        if (mode === "ok") return { object: { sha: "sha-123" } } as T;
        if (mode === "404") throw new GitHubHttpError("Not Found", 404);
        throw new GitHubHttpError("Bad credentials", 401);
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubPullRequestApi(http),
      repo = new RepositorySlug("org/repo");

    assert.equal(
      await api.branchExists(repo, new BranchName("feature/issue-269")),
      true,
    );
    mode = "404";
    assert.equal(
      await api.branchExists(repo, new BranchName("feature/missing")),
      false,
    );
    mode = "401";
    await assert.rejects(
      api.branchExists(repo, new BranchName("develop")),
      (err: unknown) => err instanceof GitHubHttpError && err.status === 401,
    );
    assert.deepEqual(
      calls.map((c) => c.path),
      [
        "/repos/org/repo/git/ref/heads/feature/issue-269",
        "/repos/org/repo/git/ref/heads/feature/missing",
        "/repos/org/repo/git/ref/heads/develop",
      ],
    );
  });

  it("createBranchFromBase returns 'created', maps 422 already-exists to 'exists', and rethrows other errors", async () => {
    const calls: RecordedRestCall[] = [];
    let postMode: "ok" | "exists" | "other422" | "500" = "ok";
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "GET") return { object: { sha: "base-sha-999" } } as T;
        if (postMode === "exists")
          throw new GitHubHttpError("Reference already exists", 422);
        if (postMode === "other422")
          throw new GitHubHttpError("Reference update failed", 422);
        if (postMode === "500")
          throw new GitHubHttpError("Internal Error", 500);
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubPullRequestApi(http),
      repo = new RepositorySlug("org/repo"),
      branch = new BranchName("feature/issue-269"),
      base = new BranchName("feature/base-issue-261");

    assert.equal(
      (await api.createBranchFromBase(repo, branch, base)).equals(
        BranchCreateResultVo.Created,
      ),
      true,
    );
    assert.deepEqual(calls.slice(0, 2), [
      {
        path: "/repos/org/repo/git/ref/heads/feature/base-issue-261",
        method: "GET",
        body: undefined,
      },
      {
        path: "/repos/org/repo/git/refs",
        method: "POST",
        body: { ref: "refs/heads/feature/issue-269", sha: "base-sha-999" },
      },
    ]);

    postMode = "exists";
    assert.equal(
      (await api.createBranchFromBase(repo, branch, base)).equals(
        BranchCreateResultVo.Exists,
      ),
      true,
    );

    postMode = "other422";
    await assert.rejects(
      api.createBranchFromBase(repo, branch, base),
      (err: unknown) => err instanceof GitHubHttpError && err.status === 422,
    );

    postMode = "500";
    await assert.rejects(
      api.createBranchFromBase(repo, branch, base),
      (err: unknown) => err instanceof GitHubHttpError && err.status === 500,
    );
  });

  it("findOpenByHead, create, and update issue expected REST paths and map 422 conflict", async () => {
    const calls: RecordedRestCall[] = [],
      prRow = { number: 270, html_url: "https://github.com/org/repo/pull/270" };
    let openPrs: Array<{ number: number; html_url?: string }> = [],
      createMode: "ok" | "conflict" | "other422" = "ok";
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (method === "GET" && path.includes("/pulls?")) return openPrs as T;
        if (method === "POST" && path === "/repos/org/repo/pulls") {
          if (createMode === "conflict")
            throw new GitHubHttpError("A pull request already exists", 422);
          if (createMode === "other422")
            throw new GitHubHttpError("Validation Failed: invalid base", 422);
          return prRow as T;
        }
        return (method === "PATCH" ? prRow : {}) as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubPullRequestApi(http),
      repo = new RepositorySlug("org/repo"),
      head = new BranchName("feature/issue-270"),
      base = new BranchName("feature/base-issue-261"),
      input = {
        headBranch: head,
        baseBranch: base,
        title: new TitleVo("feat: #270"),
        body: new BodyVo("Refs #270"),
      };

    assert.equal(await api.findOpenByHead(repo, head, base), null);
    openPrs = [prRow];
    assert.equal(
      (await api.findOpenByHead(repo, head))?.pullRequestNumber.getValue(),
      270,
    );
    const created = await api.create(repo, input);
    assert.equal(
      created.created.getValue() &&
        created.pullRequest?.pullRequestNumber.getValue() === 270,
      true,
    );
    createMode = "conflict";
    assert.equal((await api.create(repo, input)).created.getValue(), false);
    createMode = "other422";
    await assert.rejects(
      api.create(repo, input),
      (err: unknown) => err instanceof GitHubHttpError && err.status === 422,
    );
    const updated = await api.update(repo, new PullRequestNumber(270), {
      title: new TitleVo("feat: updated"),
      body: new BodyVo("updated body"),
    });
    assert.equal(updated.pullRequestNumber.getValue(), 270);
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      [
        "GET /repos/org/repo/pulls?state=open&head=org%3Afeature%2Fissue-270&base=feature%2Fbase-issue-261",
        "GET /repos/org/repo/pulls?state=open&head=org%3Afeature%2Fissue-270",
        "POST /repos/org/repo/pulls",
        "POST /repos/org/repo/pulls",
        "POST /repos/org/repo/pulls",
        "PATCH /repos/org/repo/pulls/270",
      ],
    );
  });

  it("listComments と createComment は issues/{n}/comments を GET / POST する", async () => {
    const calls: RecordedRestCall[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        calls.push({
          path,
          method: init.method ?? "GET",
          body: init.body ? JSON.parse(String(init.body)) : undefined,
        });
        return [] as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubPullRequestApi(http),
      repo = new RepositorySlug("org/repo"),
      prNum = new PullRequestNumber(271);
    await api.listComments(repo, prNum);
    await api.createComment(repo, prNum, "hi");
    assert.deepEqual(calls, [
      {
        path: "/repos/org/repo/issues/271/comments?per_page=100",
        method: "GET",
        body: undefined,
      },
      {
        path: "/repos/org/repo/issues/271/comments",
        method: "POST",
        body: { body: "hi" },
      },
    ]);
  });

  it("requestReviewers, replyToReviewComment, and squashMerge issue expected REST paths, methods, and bodies", async () => {
    const calls: RecordedRestCall[] = [];
    let failReviewers = false;
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ path, method, body });
        if (failReviewers && path.endsWith("/requested_reviewers"))
          throw new GitHubHttpError("Review cannot be requested", 422);
        return {} as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubPullRequestApi(http),
      repo = new RepositorySlug("org/repo"),
      prNum = new PullRequestNumber(271);

    await api.requestReviewers(repo, prNum, ["", "toheros[bot]"]);
    await api.requestReviewers(repo, prNum, [
      " alice ",
      "alice",
      "bot[BOT]",
      "bob",
    ]);
    failReviewers = true;
    await api.requestReviewers(repo, prNum, ["charlie"]);
    await api.replyToReviewComment(repo, prNum, 88, "addressed in 1234abc");
    await api.squashMerge(repo, prNum);
    await api.squashMerge(repo, prNum, "feat: squash title (#271)");

    assert.deepEqual(calls, [
      {
        path: "/repos/org/repo/pulls/271/requested_reviewers",
        method: "POST",
        body: { reviewers: ["alice", "bob"] },
      },
      {
        path: "/repos/org/repo/pulls/271/requested_reviewers",
        method: "POST",
        body: { reviewers: ["charlie"] },
      },
      {
        path: "/repos/org/repo/pulls/271/comments/88/replies",
        method: "POST",
        body: { body: "addressed in 1234abc" },
      },
      {
        path: "/repos/org/repo/pulls/271/merge",
        method: "PUT",
        body: { merge_method: "squash" },
      },
      {
        path: "/repos/org/repo/pulls/271/merge",
        method: "PUT",
        body: {
          merge_method: "squash",
          commit_title: "feat: squash title (#271)",
        },
      },
    ]);
  });
});

describe("Client layer — GitHubProjectBoardApi board resolution & field updates", () => {
  it("resolveBoard falls back across repository -> user -> organization and updateSingleSelectField issues mutation", async () => {
    const gql: Array<{ query: string; variables?: Record<string, unknown> }> =
        [],
      boardNode = (id: string, num: number) => ({
        id,
        number: num,
        closed: false,
        fields: {
          nodes: [
            {
              id: "F_ST",
              name: "Status",
              options: [{ id: "O_RDY", name: "Ready" }],
            },
          ],
        },
      });
    let hitAt: "repo" | "user" | "org" = "org";
    const http: IGitHubHttpClient = {
      async rest<T>(): Promise<T> {
        throw new Error("unexpected rest");
      },
      async graphql<T>(
        query: string,
        variables?: Record<string, unknown>,
      ): Promise<T> {
        gql.push({ query, variables });
        if (query.includes("repository("))
          return {
            repository: {
              projectsV2: {
                nodes: hitAt === "repo" ? [boardNode("PVT_repo", 3)] : [],
              },
            },
          } as T;
        if (query.includes("user(")) {
          if (hitAt !== "user") throw new Error("not a user");
          return { user: { projectV2: boardNode("PVT_user", 3) } } as T;
        }
        if (query.includes("organization("))
          return {
            organization: {
              projectV2: hitAt === "org" ? boardNode("PVT_org", 3) : null,
            },
          } as T;
        return {} as T;
      },
    };
    const api = new GitHubProjectBoardApi(http),
      repository = new RepositorySlug("acme/repo");

    const orgBoard = await api.resolveBoard({
      scope: TrackerScopeVo.fromRepository(repository),
      owner: new TextVo("acme-org"),
      projectNumber: new CountVo(3),
    });
    assert.equal(orgBoard?.id.getValue(), "PVT_org");
    assert.equal(orgBoard?.fields[0]?.options[0]?.id.getValue(), "O_RDY");
    assert.equal(gql.length, 3);
    assert.match(gql[0].query, /repository\(/);
    assert.match(gql[1].query, /user\(/);
    assert.match(gql[2].query, /organization\(/);
    assert.deepEqual(gql[2].variables, { o: "acme-org", num: 3 });

    hitAt = "user";
    assert.equal(
      (
        await api.resolveBoard({
          scope: TrackerScopeVo.fromRepository(repository),
          projectNumber: new CountVo(3),
        })
      )?.id.getValue(),
      "PVT_user",
    );
    hitAt = "repo";
    assert.equal(
      (
        await api.resolveBoard({
          scope: TrackerScopeVo.fromRepository(repository),
        })
      )?.id.getValue(),
      "PVT_repo",
    );

    await api.updateSingleSelectField({
      boardId: new TextVo("PVT_org"),
      itemId: new TextVo("PVTI_1"),
      fieldId: new TextVo("F_ST"),
      optionId: new TextVo("O_RDY"),
    });
    assert.match(gql.at(-1)?.query ?? "", /updateProjectV2ItemFieldValue/);
    assert.deepEqual(gql.at(-1)?.variables, {
      projectId: "PVT_org",
      itemId: "PVTI_1",
      fieldId: "F_ST",
      optionId: "O_RDY",
    });
  });

  it("findItemId paginates projectItems and unarchives archived hit, addItem maps conflict, and GitHubIssueApi.getIssue fetches nodeId/labels", async () => {
    const gql: Array<{ query: string; variables?: Record<string, unknown> }> =
      [];
    let failAdd = false;
    const http: IGitHubHttpClient = {
      async rest<T>(path: string): Promise<T> {
        assert.equal(path, "/repos/acme/repo/issues/273");
        return {
          number: 273,
          node_id: "I_273",
          labels: [{ name: "AI" }, { name: "status:ready" }],
        } as T;
      },
      async graphql<T>(
        query: string,
        variables?: Record<string, unknown>,
      ): Promise<T> {
        gql.push({ query, variables });
        if (query.includes("projectItems(")) {
          if (!variables?.cur)
            return {
              node: {
                projectItems: {
                  pageInfo: { hasNextPage: true, endCursor: "CUR_1" },
                  nodes: [
                    {
                      id: "PVTI_other",
                      isArchived: false,
                      project: { id: "PVT_other" },
                    },
                  ],
                },
              },
            } as T;
          return {
            node: {
              projectItems: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    id: "PVTI_hit",
                    isArchived: true,
                    project: { id: "PVT_target" },
                  },
                ],
              },
            },
          } as T;
        }
        if (query.includes("addProjectV2ItemById")) {
          if (failAdd)
            throw new Error("Content already exists in this project");
          return { addProjectV2ItemById: { item: { id: "PVTI_added" } } } as T;
        }
        return {} as T;
      },
    };
    const boardApi = new GitHubProjectBoardApi(http),
      issueApi = new GitHubIssueApi(http);

    const issue = await issueApi.getIssue(
      TrackerScopeVo.github("acme/repo"),
      new IssueNumber(273),
    );
    assert.equal(issue.nodeId.getValue(), "I_273");
    assert.deepEqual(
      issue.labels.map((l) => l.getValue()),
      ["AI", "status:ready"],
    );

    const itemId = await boardApi.findItemId(
      new TextVo("PVT_target"),
      new TextVo("I_273"),
    );
    assert.equal(itemId?.getValue(), "PVTI_hit");
    assert.deepEqual(
      gql.map((c) => c.variables),
      [
        { c: "I_273", cur: null },
        { c: "I_273", cur: "CUR_1" },
        { projectId: "PVT_target", itemId: "PVTI_hit" },
      ],
    );
    assert.match(gql[2].query, /unarchiveProjectV2Item/);

    const addedRes = await boardApi.addItem(
      new TextVo("PVT_target"),
      new TextVo("I_273"),
    );
    assert.equal(addedRes.added.getValue(), true);
    assert.equal(addedRes.itemId?.getValue(), "PVTI_added");
    failAdd = true;
    assert.equal(
      (
        await boardApi.addItem(new TextVo("PVT_target"), new TextVo("I_273"))
      ).added.getValue(),
      false,
    );
  });
});

describe("Client layer — GitHubActionsRunContext", () => {
  it("resolves event payload, repository, runUrl, outputFilePath, and skips REST when event has default_branch", async () => {
    const outSrc = readFileSync(
        join(
          import.meta.dirname,
          "..",
          "src/presenter/implement/ActionOutputPresenter.ts",
        ),
        "utf8",
      ),
      loaderSrc = readFileSync(
        join(
          import.meta.dirname,
          "..",
          "src/router/implement/WorkflowContextLoader.ts",
        ),
        "utf8",
      );
    for (const s of ["process.env", "GITHUB_"])
      assert.equal(outSrc.includes(s), false, s);
    for (const s of [
      "process.env",
      "GitHubEventPayload",
      "GITHUB_EVENT_PATH",
      "GITHUB_REPOSITORY",
      "GITHUB_SERVER_URL",
      "GITHUB_RUN_ID",
      "GITHUB_OUTPUT",
    ])
      assert.equal(loaderSrc.includes(s), false, s);

    const dir = mkdtempSync(join(tmpdir(), "run-ctx-"));
    try {
      const eventPath = join(dir, "event.json");
      writeFileSync(
        eventPath,
        JSON.stringify({
          action: "labeled",
          repository: { default_branch: "develop" },
        }),
      );
      const restPaths: string[] = [];
      const http: IGitHubHttpClient = {
        async rest<T>(path: string): Promise<T> {
          restPaths.push(path);
          return { default_branch: "trunk" } as T;
        },
        async graphql<T>(): Promise<T> {
          throw new Error("unexpected graphql");
        },
      };
      const ctx = new GitHubActionsRunContext(
        {
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_REPOSITORY: "acme/repo",
          GITHUB_SERVER_URL: "https://ghe.example.com",
          GITHUB_RUN_ID: "98765",
          GITHUB_OUTPUT: "/tmp/gh-out",
        },
        http,
      );
      const repo = ctx.repository();
      assert.equal(repo.getValue(), "acme/repo");
      assert.equal(
        ctx.runUrl(repo).getValue(),
        "https://ghe.example.com/acme/repo/actions/runs/98765",
      );
      assert.equal(ctx.outputFilePath()?.getValue(), "/tmp/gh-out");
      assert.equal(ctx.readEventPayload()?.action?.getValue(), "labeled");
      assert.equal(
        (await ctx.resolveDefaultBranch(repo)).getValue(),
        "develop",
      );
      assert.deepEqual(restPaths, []);

      assert.equal(
        (await ctx.resolveDefaultBranch(repo, null)).getValue(),
        "trunk",
      );
      assert.deepEqual(restPaths, ["/repos/acme/repo"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Client layer — GitHubIssueApi read operations", () => {
  it("getIssue, listEvents, listComments, and listByLabels issue expected REST paths and filter PR rows", async () => {
    const paths: string[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string): Promise<T> {
        paths.push(path);
        if (path === "/repos/org/repo/issues/275")
          return {
            number: 275,
            node_id: "I_275",
            state: "CLOSED",
            title: "Read API",
            body: "body",
            labels: [{ name: "AI" }],
            parent_issue_url:
              "https://api.github.com/repos/org/repo/issues/261",
            sub_issues_summary: { total: 2 },
          } as T;
        if (path.includes("/events?"))
          return [{ id: 1, event: "labeled" }] as T;
        if (path.includes("/comments?")) return [{ body: "note" }] as T;
        if (path.includes("/issues?"))
          return [
            { number: 10, title: "Issue 10", labels: ["AI"] },
            { number: 11, title: "PR 11", pull_request: { url: "u" } },
          ] as T;
        return [] as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubIssueApi(http),
      repo = new RepositorySlug("org/repo"),
      num = new IssueNumber(275);

    const got = await api.getIssue(TrackerScopeVo.fromRepository(repo), num);
    assert.equal(got.state?.equals(ItemStateVo.Closed), true);
    assert.equal(got.hasParent?.getValue(), true);
    assert.equal(got.subIssueCount?.getValue(), 2);
    assert.equal(
      (
        await api.listEvents(TrackerScopeVo.fromRepository(repo), num)
      )[0]?.event.getValue(),
      "labeled",
    );
    assert.equal(
      (
        await api.listComments(TrackerScopeVo.fromRepository(repo), num)
      )[0]?.body?.getValue(),
      "note",
    );
    const byLabels = await api.listByLabels(
      TrackerScopeVo.fromRepository(repo),
      {
        state: IssueStateFilterVo.Open,
        labels: [new LabelName("status:backlog"), new LabelName("AI")],
        limit: new CountVo(100),
      },
    );
    assert.deepEqual(
      byLabels.map((i) => i.issueNumber.getValue()),
      [10],
    );
    await api.listByLabels(TrackerScopeVo.fromRepository(repo), {
      state: IssueStateFilterVo.All,
      limit: new CountVo(30),
    });
    assert.deepEqual(paths, [
      "/repos/org/repo/issues/275",
      "/repos/org/repo/issues/275/events?per_page=100",
      "/repos/org/repo/issues/275/comments?per_page=100",
      "/repos/org/repo/issues?state=open&labels=status%3Abacklog%2CAI&per_page=100",
      "/repos/org/repo/issues?state=all&per_page=30",
    ]);
  });

  it("getHierarchy issues sub_issues GraphQL and maps parent / subIssues / parentSubIssues to ClientIssueHierarchyDto", async () => {
    const loaderSrc = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "src/router/implement/WorkflowContextLoader.ts",
      ),
      "utf8",
    );
    assert.doesNotMatch(loaderSrc, /\b(?:graphql|GqlIssueNode)\b/);

    const gqlCalls: Array<{
      query: string;
      variables?: Record<string, unknown>;
      headers?: Record<string, string>;
    }> = [];
    let failGql = false;
    const node = (num: number, state: string, label: string) => ({
      id: `I_${num}`,
      number: num,
      title: `Issue #${num}`,
      body: `Body #${num}`,
      state,
      labels: { nodes: [{ name: label }] },
    });
    const http: IGitHubHttpClient = {
      async rest<T>(): Promise<T> {
        throw new Error("unexpected rest");
      },
      async graphql<T>(
        query: string,
        variables?: Record<string, unknown>,
        headers?: Record<string, string>,
      ): Promise<T> {
        gqlCalls.push({ query, variables, headers });
        if (failGql) throw new Error("GraphQL unavailable");
        return {
          repository: {
            issue: {
              parent: {
                ...node(261, "OPEN", "status:project"),
                subIssues: {
                  nodes: [
                    node(275, "CLOSED", "status:release"),
                    node(276, "OPEN", "status:inprogress"),
                  ],
                },
              },
              subIssues: { nodes: [] },
            },
          },
        } as T;
      },
    };
    const api = new GitHubIssueApi(http),
      repo = new RepositorySlug("acme/repo");

    const h = await api.getHierarchy(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(276),
    );
    assert.equal(gqlCalls.length, 1);
    assert.deepEqual(gqlCalls[0].variables, { o: "acme", n: "repo", num: 276 });
    assert.deepEqual(gqlCalls[0].headers, { "GraphQL-Features": "sub_issues" });
    assert.equal(h.parent?.issueNumber.getValue(), 261);
    assert.deepEqual(
      h.parent?.labels.map((l) => l.getValue()),
      ["status:project"],
    );
    assert.deepEqual(
      h.parentSubIssues.map((s) => [
        s.issueNumber.getValue(),
        s.state?.getValue(),
      ]),
      [
        [275, "closed"],
        [276, "open"],
      ],
    );
    assert.deepEqual(h.subIssues, []);

    failGql = true;
    const fallback = await api.getHierarchy(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(276),
    );
    assert.deepEqual(fallback, {
      parent: null,
      subIssues: [],
      parentSubIssues: [],
    });
  });

  it("getHierarchy が各 DTO に repository を設定し、欠落時は引数 repository にフォールバックする", async () => {
    const node = (num: number, nameWithOwner?: string) => ({
      id: `I_${num}`,
      number: num,
      title: `Issue #${num}`,
      body: "",
      state: "OPEN",
      labels: { nodes: [] },
      ...(nameWithOwner ? { repository: { nameWithOwner } } : {}),
    });
    let includeRepo = true;
    const queries: string[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(): Promise<T> {
        throw new Error("unexpected rest");
      },
      async graphql<T>(query: string): Promise<T> {
        queries.push(query);
        return {
          repository: {
            issue: {
              parent: {
                ...node(1, includeRepo ? "org/parent-repo" : undefined),
                subIssues: {
                  nodes: [node(2, includeRepo ? "org/child-repo" : undefined)],
                },
              },
              subIssues: {
                nodes: [node(3, includeRepo ? "org/child-repo" : undefined)],
              },
            },
          },
        } as T;
      },
    };
    const api = new GitHubIssueApi(http),
      repo = new RepositorySlug("org/arg-repo");

    const h = await api.getHierarchy(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(2),
    );
    assert.match(queries[0], /repository \{ nameWithOwner \}/);
    assert.equal(h.parent?.repository?.getValue(), "org/parent-repo");
    assert.equal(h.subIssues[0].repository?.getValue(), "org/child-repo");
    assert.equal(h.parentSubIssues[0].repository?.getValue(), "org/child-repo");

    includeRepo = false;
    const f = await api.getHierarchy(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(2),
    );
    assert.equal(f.parent?.repository?.getValue(), "org/arg-repo");
    assert.equal(f.subIssues[0].repository?.getValue(), "org/arg-repo");
    assert.equal(f.parentSubIssues[0].repository?.getValue(), "org/arg-repo");
  });
});

describe("Client layer — GitHubPullRequestApi read operations & loader purity", () => {
  it("get, listReviews, and listReviewComments issue expected REST paths and WorkflowContextLoader is free of HTTP/GitHub strings", async () => {
    const loaderSrc = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "src/router/implement/WorkflowContextLoader.ts",
      ),
      "utf8",
    );
    for (const forbidden of [
      "/repos/",
      "graphql",
      "GITHUB_",
      "IGitHubHttpClient",
      "GitHubHttp",
      "process.env",
    ])
      assert.equal(loaderSrc.includes(forbidden), false, forbidden);

    const paths: string[] = [];
    const http: IGitHubHttpClient = {
      async rest<T>(path: string): Promise<T> {
        paths.push(path);
        if (path === "/repos/org/repo/pulls/277")
          return {
            number: 277,
            state: "OPEN",
            title: "PR read API",
            body: "Refs #277",
            mergeable: true,
            mergeable_state: "clean",
            head: { ref: "feature/issue-277" },
            base: { ref: "feature/base-issue-261" },
            labels: [{ name: "AI" }],
          } as T;
        if (path.includes("/reviews?"))
          return [{ id: 11, state: "APPROVED" }] as T;
        if (path.includes("/comments?"))
          return [{ id: 22, path: "src/a.ts", body: "nit" }] as T;
        return [] as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubPullRequestApi(http),
      repo = new RepositorySlug("org/repo"),
      prNum = new PullRequestNumber(277);

    const pr = await api.get(repo, prNum);
    assert.equal(pr.state.equals(ItemStateVo.Open), true);
    assert.equal(pr.headBranch.getValue(), "feature/issue-277");
    assert.equal(pr.mergeable?.getValue(), true);
    assert.deepEqual(
      pr.labels.map((l) => l.getValue()),
      ["AI"],
    );
    assert.equal((await api.listReviews(repo, prNum))[0]?.id.getValue(), 11);
    assert.equal(
      (await api.listReviewComments(repo, prNum))[0]?.id.getValue(),
      22,
    );
    assert.deepEqual(paths, [
      "/repos/org/repo/pulls/277",
      "/repos/org/repo/pulls/277/reviews?per_page=100",
      "/repos/org/repo/pulls/277/comments?per_page=100",
    ]);
  });
});
