import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createGitHubClient,
  isProjectItemAlreadyExistsError,
} from "./helpers/di-github-client-adapter.ts";
import { DEFAULT_CONFIG, renderPrompt } from "./helpers/di-policy-adapters.ts";

describe("project hierarchy client & project-decomposer prompt integration", () => {
  it("renders project-decomposer.md with repo guardrail limits cleanly", () => {
    const rendered = renderPrompt("project-decomposer.md", {
      ISSUE_TITLE: "feat: Project management overhaul",
      ISSUE_BODY: "Split into safe PR-sized tasks",
      HUMAN_COMMENTS: "(補足コメントなし)",
      REPO_CONFIG_JSON: "{}",
      ALLOWED_RISK_CELLS: "`Low × Low`・`Low × Medium`・`Medium × Low`",
      MAX_CHANGED_FILES: "12",
      MAX_CHANGED_LINES: "400",
      PROTECTED_GLOBS: ".github/**, package.json",
    });
    assert.ok(rendered.includes("feat: Project management overhaul"));
    assert.ok(rendered.includes("`12` 以内"));
    assert.ok(rendered.includes("`400` 以内"));
    assert.ok(rendered.includes(".github/**, package.json"));
  });

  it("renders project-decomposer.md with integration branch (ai/project-<N>) decomposition guideline", () => {
    const rendered = renderPrompt("project-decomposer.md", {
      ISSUE_TITLE: "feat: Integration branch project",
      ISSUE_BODY: "Stack child PRs on the integration branch",
      HUMAN_COMMENTS: "(補足コメントなし)",
      REPO_CONFIG_JSON: "{}",
      ALLOWED_RISK_CELLS: "`Low × Low`",
      MAX_CHANGED_FILES: "12",
      MAX_CHANGED_LINES: "400",
      PROTECTED_GLOBS: ".github/**",
    });
    assert.ok(rendered.includes("ai/project-<親Issue番号>"));
    assert.ok(rendered.includes("統合ブランチ"));
    assert.ok(rendered.includes("各 PR が単体で品質ゲートを通過"));
    assert.ok(!rendered.includes("{{ISSUE_TITLE}}"));
  });

  it("keeps parent Project open (no Done, no close) when the last child syncs to Release without an integration branch", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body: parsedBody });

      if (url.endsWith("/graphql")) {
        const query = String(parsedBody?.query ?? "");
        const vars = parsedBody?.variables ?? {};

        // 1. resolveCallerBoard -> return empty repo projects so board GraphQL mutations are skipped cleanly
        if (query.includes("projectsV2(")) {
          return new Response(
            JSON.stringify({
              data: { repository: { projectsV2: { nodes: [] } } },
            }),
            { status: 200 },
          );
        }

        // 2. getIssueHierarchy for child #102 -> parent #100 (OPEN, status:project) with sub-issues #101 & #102 both in status:release
        if (query.includes("subIssues(") && vars.issueNumber === 102) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  issue: {
                    id: "I_child_102",
                    databaseId: 1002,
                    number: 102,
                    title: "Child task 2",
                    state: "CLOSED",
                    parent: {
                      id: "I_parent_100",
                      databaseId: 1000,
                      number: 100,
                      title: "Parent Project",
                      state: "OPEN",
                      labels: {
                        nodes: [{ name: "AI" }, { name: "status:taskgroup" }],
                      },
                      subIssues: {
                        nodes: [
                          {
                            id: "I_child_101",
                            databaseId: 1001,
                            number: 101,
                            title: "Child task 1",
                            state: "CLOSED",
                            labels: {
                              nodes: [
                                { name: "AI" },
                                { name: "status:release" },
                              ],
                            },
                          },
                          {
                            id: "I_child_102",
                            databaseId: 1002,
                            number: 102,
                            title: "Child task 2",
                            state: "CLOSED",
                            labels: {
                              nodes: [
                                { name: "AI" },
                                { name: "status:release" },
                              ],
                            },
                          },
                        ],
                      },
                    },
                    subIssues: { nodes: [] },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        // 3. addSubIssue mutation
        if (query.includes("addSubIssue(")) {
          return new Response(
            JSON.stringify({
              data: {
                addSubIssue: {
                  issue: { id: vars.parentId },
                  subIssue: { id: vars.childId },
                },
              },
            }),
            { status: 200 },
          );
        }
      }

      // REST GET issue #102
      if (method === "GET" && url.endsWith("/repos/org/repo/issues/102")) {
        return new Response(
          JSON.stringify({
            id: 1002,
            number: 102,
            node_id: "I_child_102",
            title: "Child task 2",
            body: "",
            state: "open",
            labels: [{ name: "AI" }, { name: "status:inreview" }],
          }),
          { status: 200 },
        );
      }

      // REST GET parent issue #100
      if (method === "GET" && url.endsWith("/repos/org/repo/issues/100")) {
        return new Response(
          JSON.stringify({
            id: 1000,
            number: 100,
            node_id: "I_parent_100",
            title: "Parent Project",
            body: "",
            state: "open",
            labels: [{ name: "AI" }, { name: "status:taskgroup" }],
          }),
          { status: 200 },
        );
      }

      // Label checks / mutations / comments / PATCH close
      return new Response(JSON.stringify({ id: 1, number: 100 }), {
        status: 200,
      });
    };

    const gh = createGitHubClient("test-token", {
      fetchImpl: mockFetch,
      maxRetries: 0,
    });

    await gh.addSubIssue("org/repo", {
      parentIssueNumber: 100,
      parentNodeId: "I_parent_100",
      childIssueNumber: 102,
      childNodeId: "I_child_102",
      childDatabaseId: 1002,
    });

    await gh.syncIssueKanban({
      repo: "org/repo",
      issueNumber: 102,
      board: { ...DEFAULT_CONFIG.board, projectNumber: null },
      statusKey: "release",
    });

    // Without an integration branch, the parent must not be moved to Done nor closed.
    const parentDoneLabelPost = calls.some(
      (c) =>
        c.method === "POST" &&
        c.url.endsWith("/repos/org/repo/issues/100/labels"),
    );
    assert.equal(parentDoneLabelPost, false);

    const parentStaleDelete = calls.some(
      (c) =>
        c.method === "DELETE" &&
        c.url.endsWith("/repos/org/repo/issues/100/labels/status%3Aproject"),
    );
    assert.equal(parentStaleDelete, false);

    const parentClosePatch = calls.find(
      (c) =>
        c.method === "PATCH" && c.url.endsWith("/repos/org/repo/issues/100"),
    );
    assert.equal(parentClosePatch, undefined);

    const parentComment = calls.some(
      (c) =>
        c.method === "POST" &&
        c.url.endsWith("/repos/org/repo/issues/100/comments"),
    );
    assert.equal(parentComment, false);
  });

  function createIntegrationMock(
    existingOpenPrNumbers: number[],
    options: { racedPrNumber?: number; defaultBranchFails?: boolean } = {},
  ) {
    let prCreateAttempted = false;
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body: parsedBody });

      if (url.endsWith("/graphql")) {
        const query = String(parsedBody?.query ?? "");
        if (query.includes("projectsV2(")) {
          return new Response(
            JSON.stringify({
              data: { repository: { projectsV2: { nodes: [] } } },
            }),
            { status: 200 },
          );
        }
        if (query.includes("subIssues(")) {
          const releasedChild = (n: number) => ({
            id: `I_child_${n}`,
            databaseId: 1000 + n,
            number: n,
            title: `Child task ${n}`,
            state: "CLOSED",
            labels: { nodes: [{ name: "AI" }, { name: "status:release" }] },
          });
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  issue: {
                    ...releasedChild(302),
                    parent: {
                      id: "I_parent_300",
                      databaseId: 3000,
                      number: 300,
                      title: "Parent Project",
                      state: "OPEN",
                      labels: {
                        nodes: [{ name: "AI" }, { name: "status:taskgroup" }],
                      },
                      subIssues: {
                        nodes: [releasedChild(301), releasedChild(302)],
                      },
                    },
                    subIssues: { nodes: [] },
                  },
                },
              },
            }),
            { status: 200 },
          );
        }
      }

      if (method === "GET" && url.includes("/repos/org/repo/tags?")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (
        method === "GET" &&
        url.endsWith("/repos/org/repo/git/ref/heads/feature/tag-0.1.0")
      ) {
        return new Response(
          JSON.stringify({
            ref: "refs/heads/feature/tag-0.1.0",
            object: { sha: "abc" },
          }),
          { status: 200 },
        );
      }
      if (
        method === "GET" &&
        url.endsWith("/repos/org/repo/git/ref/heads/ai/project-300")
      ) {
        return new Response(
          JSON.stringify({
            ref: "refs/heads/ai/project-300",
            object: { sha: "abc" },
          }),
          { status: 200 },
        );
      }
      if (method === "GET" && url.endsWith("/repos/org/repo")) {
        if (options.defaultBranchFails) {
          return new Response(JSON.stringify({ message: "Server Error" }), {
            status: 500,
          });
        }
        return new Response(JSON.stringify({ default_branch: "main" }), {
          status: 200,
        });
      }
      if (method === "GET" && url.includes("/repos/org/repo/pulls?")) {
        const open =
          prCreateAttempted && options.racedPrNumber !== undefined
            ? [options.racedPrNumber]
            : existingOpenPrNumbers;
        return new Response(
          JSON.stringify(open.map((number) => ({ number }))),
          { status: 200 },
        );
      }
      if (method === "POST" && url.endsWith("/repos/org/repo/pulls")) {
        prCreateAttempted = true;
        if (options.racedPrNumber !== undefined) {
          return new Response(
            JSON.stringify({
              message: "Validation Failed: A pull request already exists",
            }),
            { status: 422 },
          );
        }
        return new Response(
          JSON.stringify({
            number: 400,
            html_url: "https://github.com/org/repo/pull/400",
          }),
          { status: 201 },
        );
      }
      if (method === "GET" && url.endsWith("/repos/org/repo/issues/302")) {
        return new Response(
          JSON.stringify({
            id: 1302,
            number: 302,
            node_id: "I_child_302",
            title: "Child task 302",
            body: "",
            state: "open",
            labels: [{ name: "AI" }, { name: "status:inreview" }],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ id: 1, number: 302 }), {
        status: 200,
      });
    };
    const gh = createGitHubClient("test-token", {
      fetchImpl: mockFetch,
      maxRetries: 0,
    });
    return { gh, calls };
  }

  function assertParentKeptAsProject(
    calls: Array<{ method: string; url: string; body?: unknown }>,
  ) {
    assert.equal(
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.endsWith("/repos/org/repo/issues/300/labels"),
      ),
      false,
    );
    assert.equal(
      calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.url.endsWith("/repos/org/repo/issues/300") &&
          // Body-only PATCHes (recording the integration PR line) are allowed; closing is not.
          (c.body as { state?: string } | undefined)?.state !== undefined,
      ),
      false,
    );
  }

  it("opens an integration PR (ai/project-<N> -> default branch) instead of completing the parent when the integration branch exists", async () => {
    const { gh, calls } = createIntegrationMock([]);

    await gh.syncIssueKanban({
      repo: "org/repo",
      issueNumber: 302,
      board: { ...DEFAULT_CONFIG.board, projectNumber: null },
      statusKey: "release",
    });

    const prPosts = calls.filter(
      (c) => c.method === "POST" && c.url.endsWith("/repos/org/repo/pulls"),
    );
    assert.equal(prPosts.length, 1);
    const prBody = prPosts[0].body as {
      head: string;
      base: string;
      body: string;
      labels?: unknown;
    };
    assert.equal(prBody.head, "ai/project-300");
    assert.equal(prBody.base, "feature/tag-0.1.0");
    assert.ok(prBody.body.includes("Closes #300"));
    assert.equal(prBody.labels, undefined);
    assert.equal(
      calls.some((c) => c.url.includes("/issues/400/labels")),
      true,
    );

    const parentComments = calls.filter(
      (c) =>
        c.method === "POST" &&
        c.url.endsWith("/repos/org/repo/issues/300/comments"),
    );
    assert.equal(parentComments.length, 1);
    const commentBody = String(
      (parentComments[0].body as { body: string }).body,
    );
    assert.ok(commentBody.includes("https://github.com/org/repo/pull/400"));
    assert.ok(commentBody.includes("Done"));

    assertParentKeptAsProject(calls);
  });

  it("does not create a duplicate integration PR or comment when an open integration PR already exists", async () => {
    const { gh, calls } = createIntegrationMock([401]);

    await gh.syncIssueKanban({
      repo: "org/repo",
      issueNumber: 302,
      board: { ...DEFAULT_CONFIG.board, projectNumber: null },
      statusKey: "release",
    });

    const pullsQuery = calls.find(
      (c) => c.method === "GET" && c.url.includes("/repos/org/repo/pulls?"),
    );
    assert.ok(pullsQuery);
    assert.ok(pullsQuery.url.includes("head=org%3Aai%2Fproject-300"));
    assert.ok(pullsQuery.url.includes("base=main"));
    assert.equal(
      calls.some(
        (c) => c.method === "POST" && c.url.endsWith("/repos/org/repo/pulls"),
      ),
      false,
    );
    assert.equal(
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.endsWith("/repos/org/repo/issues/300/comments"),
      ),
      false,
    );
    assertParentKeptAsProject(calls);
  });

  it("skips quietly without a duplicate comment when a concurrent run opened the integration PR first (422 race)", async () => {
    const { gh, calls } = createIntegrationMock([], { racedPrNumber: 402 });

    await gh.syncIssueKanban({
      repo: "org/repo",
      issueNumber: 302,
      board: { ...DEFAULT_CONFIG.board, projectNumber: null },
      statusKey: "release",
    });

    assert.equal(
      calls.filter(
        (c) => c.method === "POST" && c.url.endsWith("/repos/org/repo/pulls"),
      ).length,
      1,
    );
    assert.equal(
      calls.filter(
        (c) => c.method === "GET" && c.url.includes("/repos/org/repo/pulls?"),
      ).length,
      2,
    );
    assert.equal(
      calls.some(
        (c) =>
          c.method === "POST" &&
          c.url.endsWith("/repos/org/repo/issues/300/comments"),
      ),
      false,
    );
    assertParentKeptAsProject(calls);
  });

  it("falls back to DEFAULT_BASE_BRANCH as the integration PR base when the default branch lookup fails", async () => {
    const { gh, calls } = createIntegrationMock([], {
      defaultBranchFails: true,
    });

    await gh.syncIssueKanban({
      repo: "org/repo",
      issueNumber: 302,
      board: { ...DEFAULT_CONFIG.board, projectNumber: null },
      statusKey: "release",
    });

    const prPosts = calls.filter(
      (c) => c.method === "POST" && c.url.endsWith("/repos/org/repo/pulls"),
    );
    assert.equal(prPosts.length, 1);
    assert.equal(
      (prPosts[0].body as { base: string }).base,
      "feature/tag-0.1.0",
    );
    assertParentKeptAsProject(calls);
  });

  it("recovers from UNPROCESSABLE 'Content already exists in this project' in syncIssueKanban (including archived items & replica lag)", async () => {
    assert.equal(
      isProjectItemAlreadyExistsError(
        new Error(
          'GitHub GraphQL error: [{"type":"UNPROCESSABLE","path":["addProjectV2ItemById"],"message":"Content already exists in this project"}]',
        ),
      ),
      true,
    );
    assert.equal(
      isProjectItemAlreadyExistsError([
        {
          type: "FORBIDDEN",
          message: "Resource not accessible by integration",
        },
      ]),
      false,
    );

    const graphqlCalls: Array<{
      query: string;
      variables: Record<string, unknown>;
    }> = [];
    let projectItemsReadCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;

      if (url.endsWith("/graphql")) {
        const query = String(parsedBody?.query ?? "");
        const variables = (parsedBody?.variables ?? {}) as Record<
          string,
          unknown
        >;
        graphqlCalls.push({ query, variables });

        if (query.includes("projectsV2(")) {
          return new Response(
            JSON.stringify({
              data: {
                repository: {
                  projectsV2: {
                    nodes: [
                      {
                        id: "PVT_proj_1",
                        number: 1,
                        title: "Dev Board",
                        closed: false,
                        fields: {
                          nodes: [
                            {
                              id: "PVTSSF_status",
                              name: "Status",
                              options: [
                                { id: "OPT_backlog", name: "Backlog" },
                                { id: "OPT_wait", name: "Wait" },
                              ],
                            },
                            {
                              id: "PVTSSF_impact",
                              name: "Impact",
                              options: [{ id: "OPT_impact_low", name: "Low" }],
                            },
                            {
                              id: "PVTSSF_severity",
                              name: "Severity",
                              options: [{ id: "OPT_sev_low", name: "Low" }],
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        if (query.includes("addProjectV2ItemById")) {
          return new Response(
            JSON.stringify({
              errors: [
                {
                  type: "UNPROCESSABLE",
                  path: ["addProjectV2ItemById"],
                  locations: [{ line: 2, column: 9 }],
                  message: "Content already exists in this project",
                },
              ],
            }),
            { status: 200 },
          );
        }

        if (query.includes("projectItems(")) {
          projectItemsReadCount++;
          // Simulate eventual consistency lag on 1st read, then return archived item on 2nd read
          if (projectItemsReadCount === 1) {
            return new Response(
              JSON.stringify({
                data: {
                  node: {
                    projectItems: {
                      pageInfo: { hasNextPage: false, endCursor: null },
                      nodes: [],
                    },
                  },
                },
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              data: {
                node: {
                  projectItems: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        id: "PVTI_other_project",
                        isArchived: false,
                        project: { id: "PVT_other" },
                      },
                      {
                        id: "PVTI_child_201",
                        isArchived: true,
                        project: { id: "PVT_proj_1" },
                      },
                    ],
                  },
                },
              },
            }),
            { status: 200 },
          );
        }

        if (query.includes("unarchiveProjectV2Item")) {
          return new Response(
            JSON.stringify({
              data: {
                unarchiveProjectV2Item: { item: { id: variables.itemId } },
              },
            }),
            { status: 200 },
          );
        }

        if (query.includes("updateProjectV2ItemFieldValue")) {
          return new Response(
            JSON.stringify({
              data: {
                updateProjectV2ItemFieldValue: {
                  projectV2Item: { id: variables.itemId },
                },
              },
            }),
            { status: 200 },
          );
        }
      }

      if (method === "GET" && url.endsWith("/repos/org/repo/issues/201")) {
        return new Response(
          JSON.stringify({
            id: 2001,
            number: 201,
            node_id: "I_child_201",
            title: "Decomposed child task",
            body: "",
            state: "open",
            labels: [
              { name: "AI" },
              { name: "status:backlog" },
              { name: "impact:low" },
              { name: "severity:low" },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({ id: 1, number: 201 }), {
        status: 200,
      });
    };

    const gh = createGitHubClient("test-token", {
      fetchImpl: mockFetch,
      maxRetries: 2,
      baseDelayMs: 1,
      maxDelayMs: 5,
      sleepImpl: async () => {},
    });

    const result = await gh.syncIssueKanban({
      repo: "org/repo",
      issueNumber: 201,
      board: { ...DEFAULT_CONFIG.board, projectNumber: 1 },
      statusKey: "backlog",
      impact: "Low",
      severity: "Low",
    });

    assert.equal(result.projectItemId, "PVTI_child_201");
    assert.equal(projectItemsReadCount, 2);

    const unarchiveCalls = graphqlCalls.filter((c) =>
      c.query.includes("unarchiveProjectV2Item"),
    );
    assert.equal(unarchiveCalls.length, 1);
    assert.deepEqual(unarchiveCalls[0].variables, {
      projectId: "PVT_proj_1",
      itemId: "PVTI_child_201",
    });

    const fieldUpdateCalls = graphqlCalls.filter((c) =>
      c.query.includes("updateProjectV2ItemFieldValue"),
    );
    assert.equal(fieldUpdateCalls.length, 3);
    assert.deepEqual(
      fieldUpdateCalls.map((c) => c.variables.optionId),
      ["OPT_backlog", "OPT_impact_low", "OPT_sev_low"],
    );
  });
});
