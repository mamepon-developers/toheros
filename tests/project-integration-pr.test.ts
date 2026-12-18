import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createGitHubClient,
  type GitHubClientOptions,
} from "./helpers/di-github-client-adapter.ts";
import {
  type BoardConfig,
  formatProjectIntegrationPrLine,
} from "./helpers/di-policy-adapters.ts";

const API = "https://api.github.com";
const REPO = "org/repo";
const PARENT = 118;
const CHILD = 125;

const board = {
  owner: "org",
  projectNumber: 1,
  fields: { status: "Status", impact: "Impact", severity: "Severity" },
  statuses: {
    project: "Project",
    backlog: "Backlog",
    ready: "Ready",
    inprogress: "InProgress",
    inreview: "InReview",
    release: "Release",
    done: "Done",
    wait: "Wait",
  },
} as unknown as BoardConfig;

interface RecordedCall {
  method: string;
  url: string;
  body?: unknown;
}

const PARENT_BODY = [
  "## 1. 概要・目的",
  "ブランチ命名と PR テンプレートを設定駆動にする。",
  "",
  "## 2. 子 Issue",
  "- 省略",
].join("\n");

function hierarchyResponse() {
  const child = (number: number, title: string) => ({
    id: `I_${number}`,
    databaseId: number,
    number,
    title,
    state: "OPEN",
    labels: { nodes: [{ name: "status:release" }] },
  });
  return {
    data: {
      repository: {
        issue: {
          id: `I_${CHILD}`,
          databaseId: CHILD,
          number: CHILD,
          title: "child",
          state: "OPEN",
          parent: {
            id: `I_${PARENT}`,
            databaseId: PARENT,
            number: PARENT,
            title: "設定駆動の PR",
            state: "OPEN",
            labels: { nodes: [{ name: "status:taskgroup" }] },
            subIssues: {
              nodes: [child(125, "統合 PR 作成"), child(120, "設定追加")],
            },
          },
          subIssues: { nodes: [] },
        },
      },
    },
  };
}

function createMockClient(
  options: {
    projectIntegration?: GitHubClientOptions["projectIntegration"];
    parentIssueStatus?: number;
    branchExists?: boolean;
    parentBody?: string;
    openPrNumber?: number;
  } = {},
) {
  const calls: RecordedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const call: RecordedCall = {
      method,
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status });

    if (url === `${API}/graphql`) return json(200, hierarchyResponse());
    if (url.startsWith(`${API}/repos/${REPO}/tags?`)) return json(200, []);
    if (url.startsWith(`${API}/repos/${REPO}/git/ref/heads/`)) {
      if (options.branchExists === false) {
        return json(404, { message: "Not Found" });
      }
      const branch = decodeURIComponent(
        url.slice(`${API}/repos/${REPO}/git/ref/heads/`.length),
      );
      return json(200, { ref: `refs/heads/${branch}`, object: { sha: "a" } });
    }
    if (url === `${API}/repos/${REPO}` && method === "GET") {
      return json(200, { default_branch: "develop" });
    }
    if (url.startsWith(`${API}/repos/${REPO}/pulls?`)) {
      return json(
        200,
        options.openPrNumber ? [{ number: options.openPrNumber }] : [],
      );
    }
    if (url === `${API}/repos/${REPO}/issues/${PARENT}` && method === "GET") {
      const status = options.parentIssueStatus ?? 200;
      if (status !== 200) return json(status, { message: "boom" });
      return json(200, {
        number: PARENT,
        title: "設定駆動の PR",
        body: options.parentBody ?? PARENT_BODY,
        labels: [],
      });
    }
    if (url === `${API}/repos/${REPO}/issues/${PARENT}` && method === "PATCH") {
      return json(200, {
        number: PARENT,
        body: (call.body as { body?: string })?.body,
      });
    }
    if (url === `${API}/repos/${REPO}/pulls` && method === "POST") {
      return json(201, {
        number: 900,
        html_url: "https://github.com/org/repo/pull/900",
      });
    }
    if (url === `${API}/repos/${REPO}/pulls/900/requested_reviewers`) {
      return json(201, {});
    }
    if (url.endsWith("/comments") && method === "POST") {
      return json(201, { id: 1, body: "" });
    }
    return json(404, { message: `unexpected ${method} ${url}` });
  };
  const gh = createGitHubClient("test-token", {
    fetchImpl,
    maxRetries: 0,
    sleepImpl: async () => {},
    projectIntegration: options.projectIntegration,
  });
  return { gh, calls };
}

function findCreatePrCall(calls: RecordedCall[]) {
  return calls.find(
    (c) => c.method === "POST" && c.url === `${API}/repos/${REPO}/pulls`,
  );
}

describe("completeParentProjectIfAllSubIssuesReleased integration PR", () => {
  it("(a) resolves the head branch from a custom projectBase pattern", async () => {
    const { gh, calls } = createMockClient({
      projectIntegration: {
        branches: { projectBase: "feature/base-issue-{{ISSUE_NUMBER}}" },
      },
    });
    const result = await gh.completeParentProjectIfAllSubIssuesReleased(
      REPO,
      CHILD,
      board,
    );
    assert.equal(result, false);
    assert.ok(
      calls.some(
        (c) =>
          c.url ===
          `${API}/repos/${REPO}/git/ref/heads/feature/base-issue-${PARENT}`,
      ),
    );
    const create = findCreatePrCall(calls);
    const body = create?.body as { head: string; base: string; title: string };
    assert.equal(body.head, `feature/base-issue-${PARENT}`);
    assert.equal(body.base, "feature/tag-0.1.0");
    assert.equal(
      body.title,
      `TaskGroup #${PARENT}: 統合ブランチ feature/base-issue-${PARENT} を feature/tag-0.1.0 へマージ`,
    );
  });

  it("(b) creates the PR with Closes, overview and sorted sub-Issue list", async () => {
    const { gh, calls } = createMockClient({
      projectIntegration: {
        pullRequest: {
          titleTemplate: "chore: integrate {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})",
          bodyTemplatePath: "",
        },
      },
    });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    const create = findCreatePrCall(calls);
    const body = create?.body as { title: string; body: string; head: string };
    assert.equal(body.title, `chore: integrate 設定駆動の PR (#${PARENT})`);
    assert.match(body.body, new RegExp(`- Closes #${PARENT} 設定駆動の PR`));
    assert.match(body.body, /## 概要/);
    assert.match(body.body, /ブランチ命名と PR テンプレートを設定駆動にする。/);
    assert.match(body.body, /## 変更内容/);
    assert.match(body.body, /- Refs #120 設定追加\n- Refs #125 統合 PR 作成/);
    assert.match(body.body, /## レビュー/);
    assert.ok(!body.body.includes("{{"), "all placeholders expanded");
    // Integration PRs must not get the AI label.
    assert.ok(!calls.some((c) => c.url.includes(`/issues/900/labels`)));
  });

  it("(c) POSTs requested_reviewers when reviewers are configured", async () => {
    const { gh, calls } = createMockClient({
      projectIntegration: { reviewers: ["alice", "bob"] },
    });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    const reviewerCall = calls.find(
      (c) => c.url === `${API}/repos/${REPO}/pulls/900/requested_reviewers`,
    );
    assert.equal(reviewerCall?.method, "POST");
    assert.deepEqual(reviewerCall?.body, { reviewers: ["alice", "bob"] });
  });

  it("(d) defaults the head to ai/project-<N> and skips reviewers without options", async () => {
    const { gh, calls } = createMockClient();
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    const create = findCreatePrCall(calls);
    const body = create?.body as { head: string; title: string };
    assert.equal(body.head, `ai/project-${PARENT}`);
    assert.equal(
      body.title,
      `TaskGroup #${PARENT}: 統合ブランチ ai/project-${PARENT} を feature/tag-0.1.0 へマージ`,
    );
    assert.ok(!calls.some((c) => c.url.includes("requested_reviewers")));
  });

  it("falls back to (概要なし) when fetching the parent body fails", async () => {
    const { gh, calls } = createMockClient({ parentIssueStatus: 404 });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    const create = findCreatePrCall(calls);
    const body = create?.body as { body: string };
    assert.ok(create, "integration PR is still created");
    assert.match(body.body, new RegExp(`Closes #${PARENT}`));
    assert.match(body.body, /\(概要なし\)/);
  });

  it("does not move to Done, close or comment when no integration branch exists", async () => {
    const { gh, calls } = createMockClient({ branchExists: false });
    const result = await gh.completeParentProjectIfAllSubIssuesReleased(
      REPO,
      CHILD,
      board,
    );
    assert.equal(result, false);
    assert.ok(
      calls.some((c) => c.url.includes(`/git/ref/heads/ai/project-${PARENT}`)),
      "integration branch lookup was attempted",
    );
    assert.ok(
      !calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.url === `${API}/repos/${REPO}/issues/${PARENT}`,
      ),
      "parent Issue is not closed",
    );
    assert.ok(
      !calls.some((c) => c.method === "POST" && c.url.endsWith("/comments")),
      "no comment is posted",
    );
    assert.equal(findCreatePrCall(calls), undefined, "no PR is created");
    assert.ok(
      !calls.some(
        (c) =>
          c.url === `${API}/graphql` &&
          JSON.stringify(c.body ?? "").includes(
            "updateProjectV2ItemFieldValue",
          ),
      ),
      "no Done status mutation",
    );
  });

  it("replaces the 統合 PR placeholder line in the parent body with the PR number and URL", async () => {
    const parentBody = `${PARENT_BODY}\n\n${formatProjectIntegrationPrLine()}\n\n1. #125 統合 PR 作成`;
    const { gh, calls } = createMockClient({ parentBody });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    const patch = calls.find(
      (c) =>
        c.method === "PATCH" &&
        c.url === `${API}/repos/${REPO}/issues/${PARENT}`,
    );
    const body = (patch?.body as { body: string; state?: string }) ?? {
      body: "",
    };
    assert.ok(patch, "parent body is updated");
    assert.equal(body.state, undefined, "parent Issue is not closed");
    assert.ok(!body.body.includes("未作成"));
    assert.ok(
      body.body.includes(
        formatProjectIntegrationPrLine({
          number: 900,
          html_url: "https://github.com/org/repo/pull/900",
        }),
      ),
    );
    assert.match(body.body, /1\. #125 統合 PR 作成/);
  });

  it("skips the parent body PATCH when the PR line is already recorded", async () => {
    const parentBody = `${PARENT_BODY}\n\n${formatProjectIntegrationPrLine({
      number: 900,
      html_url: "https://github.com/org/repo/pull/900",
    })}`;
    const { gh, calls } = createMockClient({ parentBody });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    assert.ok(findCreatePrCall(calls), "integration PR is created");
    assert.ok(
      !calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.url === `${API}/repos/${REPO}/issues/${PARENT}`,
      ),
    );
  });

  it("self-heals a 未作成 placeholder when the integration PR is already open", async () => {
    const parentBody = `${PARENT_BODY}\n\n${formatProjectIntegrationPrLine()}`;
    const { gh, calls } = createMockClient({ parentBody, openPrNumber: 900 });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    assert.equal(
      findCreatePrCall(calls),
      undefined,
      "no duplicate integration PR",
    );
    const patch = calls.find(
      (c) =>
        c.method === "PATCH" &&
        c.url === `${API}/repos/${REPO}/issues/${PARENT}`,
    );
    const body = (patch?.body as { body: string; state?: string }) ?? {
      body: "",
    };
    assert.ok(patch, "parent body is healed");
    assert.equal(body.state, undefined, "parent Issue is not closed");
    assert.ok(
      body.body.includes(formatProjectIntegrationPrLine({ number: 900 })),
    );
    assert.ok(!body.body.includes("未作成"));
  });

  it("does not rewrite an already recorded PR line when the integration PR is already open", async () => {
    const parentBody = `${PARENT_BODY}\n\n${formatProjectIntegrationPrLine({
      number: 900,
      html_url: "https://github.com/org/repo/pull/900",
    })}`;
    const { gh, calls } = createMockClient({ parentBody, openPrNumber: 900 });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    assert.ok(
      !calls.some(
        (c) =>
          c.method === "PATCH" &&
          c.url === `${API}/repos/${REPO}/issues/${PARENT}`,
      ),
    );
  });

  it("places the created PR link at the top of the parent body (opened_integration_pr)", async () => {
    const parentBody = `${PARENT_BODY}\n\n---\n\n## 分割された子 Issue（Sub-issues）\n${formatProjectIntegrationPrLine()}\n1. #125 統合 PR 作成`;
    const { gh, calls } = createMockClient({ parentBody });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    assert.ok(findCreatePrCall(calls), "integration PR is created");
    const patch = calls.find(
      (c) =>
        c.method === "PATCH" &&
        c.url === `${API}/repos/${REPO}/issues/${PARENT}`,
    );
    const body = (patch?.body as { body: string }) ?? { body: "" };
    const line = formatProjectIntegrationPrLine({
      number: 900,
      html_url: "https://github.com/org/repo/pull/900",
    });
    assert.ok(patch, "parent body is updated");
    assert.ok(body.body.startsWith(`${line}\n\n`));
    assert.equal(body.body.split(line).length - 1, 1);
    assert.ok(!body.body.includes("未作成"));
    assert.match(body.body, /1\. #125 統合 PR 作成/);
  });

  it("places the existing PR link at the top of the parent body (already_open)", async () => {
    const parentBody = `${PARENT_BODY}\n\n${formatProjectIntegrationPrLine()}`;
    const { gh, calls } = createMockClient({ parentBody, openPrNumber: 900 });
    await gh.completeParentProjectIfAllSubIssuesReleased(REPO, CHILD, board);
    assert.equal(findCreatePrCall(calls), undefined);
    const patch = calls.find(
      (c) =>
        c.method === "PATCH" &&
        c.url === `${API}/repos/${REPO}/issues/${PARENT}`,
    );
    const body = (patch?.body as { body: string }) ?? { body: "" };
    assert.ok(patch, "parent body is healed");
    assert.ok(
      body.body.startsWith(
        `${formatProjectIntegrationPrLine({ number: 900 })}\n\n`,
      ),
    );
    assert.ok(
      body.body.includes("ブランチ命名と PR テンプレートを設定駆動にする。"),
    );
    assert.ok(!body.body.includes("未作成"));
  });
});
