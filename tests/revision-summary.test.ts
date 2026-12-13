import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REVISION_SUMMARY_COMMENT_MARKER } from "../core/entities/constants/index.ts";
import { createGitHubClient } from "./helpers/di-github-client-adapter.ts";
import {
  buildRevisionSummaryComment,
  type GitHubComment,
  type GitHubPullRequestReview,
  type GitHubPullRequestReviewComment,
  MAX_REVISION_SUMMARY_CHARS,
  postRevisionSummary,
  type RevisionSummaryOutput,
  sanitizeRevisionReplies,
  selectPendingRevisionReview,
  selectRevisionReplyTargetComments,
} from "./helpers/di-policy-adapters.ts";

function comment(
  id: number,
  reviewId: number | null,
  body: string,
  user: { login?: string; type?: string } = { login: "alice", type: "User" },
): GitHubPullRequestReviewComment {
  return {
    id,
    pull_request_review_id: reviewId,
    path: "src/a.ts",
    line: 1,
    body,
    user,
  };
}

describe("selectRevisionReplyTargetComments", () => {
  it("returns only human comments belonging to the target review", () => {
    const comments = [
      comment(1, 10, "fix"),
      comment(2, 20, "other"),
      comment(3, 10, "and this"),
    ];
    const result = selectRevisionReplyTargetComments(comments, 10);
    assert.deepEqual(
      result.map((c) => c.id),
      [1, 3],
    );
  });

  it("excludes bot and empty-body comments", () => {
    const result = selectRevisionReplyTargetComments(
      [
        comment(1, 10, "ok"),
        comment(2, 10, "bot", { login: "someone", type: "Bot" }),
        comment(3, 10, "bot2", { login: "ci[bot]", type: "User" }),
        comment(4, 10, "   "),
      ],
      10,
    );
    assert.deepEqual(
      result.map((c) => c.id),
      [1],
    );
  });

  it("falls back to all human comments when none belong to the target review", () => {
    const result = selectRevisionReplyTargetComments(
      [
        comment(1, 20, "a"),
        comment(2, null, "b"),
        comment(3, 20, "x", { login: "x[bot]" }),
      ],
      10,
    );
    assert.deepEqual(
      result.map((c) => c.id),
      [1, 2],
    );
  });

  it("returns all human comments when no target review id is given", () => {
    const result = selectRevisionReplyTargetComments(
      [comment(1, 20, "a"), comment(2, 30, "b")],
      null,
    );
    assert.deepEqual(
      result.map((c) => c.id),
      [1, 2],
    );
  });
});

describe("sanitizeRevisionReplies", () => {
  it("drops unknown ids, blank replies, duplicates (first wins) and non-integer ids", () => {
    const result = sanitizeRevisionReplies(
      [
        { comment_id: 1, reply: " first " },
        { comment_id: 99, reply: "unknown" },
        { comment_id: 2, reply: "   " },
        { comment_id: 1, reply: "duplicate" },
        { comment_id: 2.5, reply: "float" },
        { comment_id: "3", reply: "string id" },
        { comment_id: 3, reply: "third" },
        null,
      ],
      [1, 2, 3],
    );
    assert.deepEqual(result, [
      { comment_id: 1, reply: "first" },
      { comment_id: 3, reply: "third" },
    ]);
  });

  it("returns [] for undefined or non-array input", () => {
    assert.deepEqual(sanitizeRevisionReplies(undefined, [1]), []);
    assert.deepEqual(
      sanitizeRevisionReplies({ comment_id: 1, reply: "x" }, [1]),
      [],
    );
    assert.deepEqual(sanitizeRevisionReplies("nope", [1]), []);
  });
});

describe("buildRevisionSummaryComment", () => {
  const base = {
    reviewerLogin: "alice",
    reviewUrl: "https://github.com/o/r/pull/1#pullrequestreview-10",
    iteration: 2,
    maxIterations: 3,
    commitSha: "abc1234def",
    changedFiles: ["src/a.ts", "tests/a.test.ts"],
  };

  it("includes marker, mention, review link, round, sha, summary and files", () => {
    const body = buildRevisionSummaryComment({
      ...base,
      summary: "- fixed null check",
    });
    const expected = [
      REVISION_SUMMARY_COMMENT_MARKER,
      "@alice",
      base.reviewUrl,
      "Round 2/3",
      "abc1234def",
      "- fixed null check",
      "src/a.ts",
      "tests/a.test.ts",
    ];
    for (const text of expected) assert.ok(body.includes(text), text);
  });

  it("uses a fallback text when summary is empty", () => {
    const body = buildRevisionSummaryComment({ ...base, summary: "  " });
    assert.ok(body.includes("（要約生成に失敗しました）"));
    assert.ok(body.includes("abc1234def"));
  });

  it("truncates to MAX_REVISION_SUMMARY_CHARS", () => {
    const body = buildRevisionSummaryComment({
      ...base,
      summary: "x".repeat(MAX_REVISION_SUMMARY_CHARS * 2),
    });
    assert.ok(body.length <= MAX_REVISION_SUMMARY_CHARS);
    assert.ok(body.startsWith(REVISION_SUMMARY_COMMENT_MARKER));
  });
});

describe("github-client replyToPullRequestReviewComment", () => {
  it("POSTs { body } to /pulls/{n}/comments/{id}/replies", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetchImpl = (async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      return new Response(JSON.stringify({ id: 555 }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;
    const gh = createGitHubClient("test-token", { fetchImpl, maxRetries: 0 });
    await gh.replyToPullRequestReviewComment(
      "owner/repo",
      7,
      42,
      "対応しました",
    );
    assert.equal(calls.length, 1);
    assert.ok(
      calls[0].url.endsWith("/repos/owner/repo/pulls/7/comments/42/replies"),
    );
    assert.equal(calls[0].method, "POST");
    assert.deepEqual(calls[0].body, { body: "対応しました" });
  });
});

const review = (
  id: number,
  state: string,
  at: string,
  user = { login: "alice", type: "User" },
): GitHubPullRequestReview => ({
  id,
  state,
  body: "fix",
  submitted_at: at,
  html_url: `https://x/r/${id}`,
  user,
});
const SELF_APP = { id: 42, slug: "toheros-app" };
const prComment = (
  body: string,
  at: string,
  app: GitHubComment["performed_via_github_app"] = SELF_APP,
): GitHubComment => ({
  id: 1,
  body,
  created_at: at,
  performed_via_github_app: app,
});

describe("selectPendingRevisionReview", () => {
  const cr = review(10, "CHANGES_REQUESTED", "2026-01-01T00:00:00Z");
  const marker = (at: string) => [
    prComment(`${REVISION_SUMMARY_COMMENT_MARKER}\nfixed`, at),
  ];

  it("returns the human CHANGES_REQUESTED review when no PR comments exist", () => {
    assert.equal(
      selectPendingRevisionReview({ reviews: [cr], prComments: [] })?.id,
      10,
    );
  });

  it("returns null when a marker comment was posted after the review", () => {
    assert.equal(
      selectPendingRevisionReview({
        reviews: [cr],
        selfApp: SELF_APP,
        prComments: marker("2026-01-02T00:00:00Z"),
      }),
      null,
    );
  });

  it("自 App の Check Run toheros/revision（external_id = レビュー ID）があれば対応済みとする", () => {
    assert.equal(
      selectPendingRevisionReview({
        reviews: [cr],
        selfApp: SELF_APP,
        checkRuns: [
          {
            name: "toheros/revision",
            externalId: "10",
            conclusion: "success",
            app: SELF_APP,
          },
        ],
      }),
      null,
    );
  });

  it("他の App の Check Run や external_id 不一致では対応済みにならない", () => {
    const base = {
      name: "toheros/revision",
      externalId: "10",
      conclusion: "success",
    };
    for (const run of [
      { ...base, app: { id: 999, slug: "other" } },
      { ...base, app: null },
      { ...base, externalId: "11", app: SELF_APP },
      { ...base, name: "other/check", app: SELF_APP },
      { ...base, conclusion: "failure", app: SELF_APP },
    ])
      assert.equal(
        selectPendingRevisionReview({
          reviews: [cr],
          selfApp: SELF_APP,
          checkRuns: [run],
        })?.id,
        10,
      );
  });

  it("returns the review when the marker comment predates it", () => {
    assert.equal(
      selectPendingRevisionReview({
        reviews: [cr],
        selfApp: SELF_APP,
        prComments: marker("2025-12-31T00:00:00Z"),
      })?.id,
      10,
    );
  });

  it("returns null for bot CHANGES_REQUESTED or APPROVED / COMMENTED only", () => {
    const at = "2026-01-01T00:00:00Z";
    const reviews = [
      review(1, "CHANGES_REQUESTED", at, { login: "x[bot]", type: "User" }),
      review(2, "CHANGES_REQUESTED", at, { login: "app", type: "Bot" }),
      review(3, "APPROVED", at),
      review(4, "COMMENTED", at),
    ];
    assert.equal(
      selectPendingRevisionReview({ reviews, prComments: [] }),
      null,
    );
  });

  it("returns null when a human APPROVED review was submitted after the CHANGES_REQUESTED", () => {
    const reviews = [
      cr,
      review(11, "APPROVED", "2026-01-02T00:00:00Z", {
        login: "bob",
        type: "User",
      }),
    ];
    assert.equal(
      selectPendingRevisionReview({ reviews, prComments: [] }),
      null,
    );
    const botApproval = review(12, "APPROVED", "2026-01-02T00:00:00Z", {
      login: "x[bot]",
      type: "Bot",
    });
    assert.equal(
      selectPendingRevisionReview({
        reviews: [cr, botApproval],
        prComments: [],
      })?.id,
      10,
    );
  });

  it("treats a marker comment posted in the same second as the review as answered", () => {
    assert.equal(
      selectPendingRevisionReview({
        reviews: [cr],
        selfApp: SELF_APP,
        prComments: marker("2026-01-01T00:00:00Z"),
      }),
      null,
    );
  });

  it("ignores marker comments written by other bots or humans", () => {
    const at = "2026-01-02T00:00:00Z";
    const body = `${REVISION_SUMMARY_COMMENT_MARKER}\nfixed`;
    for (const app of [null, { id: 7, slug: "other-app" }]) {
      assert.equal(
        selectPendingRevisionReview({
          reviews: [cr],
          selfApp: SELF_APP,
          prComments: [prComment(body, at, app)],
        })?.id,
        10,
      );
    }
  });

  it("matches the self app by slug when ids are unavailable", () => {
    assert.equal(
      selectPendingRevisionReview({
        reviews: [cr],
        selfApp: { slug: "Toheros-App" },
        prComments: marker("2026-01-02T00:00:00Z"),
      }),
      null,
    );
  });

  it("treats the review as pending when the self app is unknown", () => {
    assert.equal(
      selectPendingRevisionReview({
        reviews: [cr],
        selfApp: null,
        prComments: marker("2026-01-02T00:00:00Z"),
      })?.id,
      10,
    );
  });

  it("evaluates the most recently submitted human CHANGES_REQUESTED review", () => {
    const reviews = [
      review(30, "CHANGES_REQUESTED", "2026-01-03T00:00:00Z"),
      review(20, "CHANGES_REQUESTED", "2026-01-01T00:00:00Z"),
    ];
    assert.equal(
      selectPendingRevisionReview({
        reviews,
        selfApp: SELF_APP,
        prComments: marker("2026-01-02T00:00:00Z"),
      })?.id,
      30,
    );
  });
});

describe("buildRevisionSummaryComment resumedFromWait", () => {
  const base = {
    reviewerLogin: "alice",
    iteration: 1,
    maxIterations: 3,
    commitSha: "abc",
    summary: "s",
  };

  it("adds a resumed-from-Wait line only when resumedFromWait is true", () => {
    assert.ok(
      buildRevisionSummaryComment({ ...base, resumedFromWait: true }).includes(
        "`Wait` から人間の再開指示（`status:ready`）を受けて対応しました",
      ),
    );
    assert.equal(
      buildRevisionSummaryComment(base),
      buildRevisionSummaryComment({ ...base, resumedFromWait: false }),
    );
    assert.ok(!buildRevisionSummaryComment(base).includes("status:ready"));
  });
});

describe("postRevisionSummary", () => {
  async function run(runClaudeJson: () => Promise<RevisionSummaryOutput>) {
    const posted: string[] = [];
    const replies: Array<[number, string]> = [];
    const gh = {
      commentIssue: async (_r: string, _n: number, body: string) =>
        void posted.push(body),
      replyToPullRequestReviewComment: async (
        _r: string,
        _n: number,
        id: number,
        body: string,
      ) => void replies.push([id, body]),
    } as never;
    await postRevisionSummary({
      gh,
      repo: "o/r",
      prNumber: 7,
      config: { language: "Japanese", anthropic: { oidc: {} } } as never,
      targetReview: review(10, "CHANGES_REQUESTED", "2026-01-01T00:00:00Z"),
      inlineComments: [
        comment(1, 10, "fix this"),
        { ...comment(2, 10, "and this"), in_reply_to_id: 1 },
      ],
      reviewFeedbackMarkdown: "md",
      iteration: 4,
      maxIterations: 3,
      resumedFromWait: true,
      deps: {
        shCapture: (cmd) =>
          cmd.includes("rev-parse") ? "sha123\n" : "src/a.ts\n",
        runClaudeJson,
      },
    });
    return { posted, replies };
  }

  it("posts the summary comment and threaded replies onto the root comment", async () => {
    const replies = [
      { comment_id: 1, reply: "done 1" },
      { comment_id: 2, reply: "done 2" },
      { comment_id: 99, reply: "x" },
    ];
    const r = await run(async () => ({ summary: "fixed both", replies }));
    assert.equal(r.posted.length, 1);
    for (const t of [
      REVISION_SUMMARY_COMMENT_MARKER,
      "@alice",
      "Round 4/3",
      "sha123",
      "fixed both",
      "src/a.ts",
      "status:ready",
    ]) {
      assert.ok(r.posted[0].includes(t), t);
    }
    assert.deepEqual(r.replies, [
      [1, "done 1"],
      [1, "done 2"],
    ]);
  });

  it("posts a fallback summary without replies when Claude fails (never throws)", async () => {
    const r = await run(async () => {
      throw new Error("boom");
    });
    assert.equal(r.posted.length, 1);
    assert.ok(r.posted[0].includes("（要約生成に失敗しました）"));
    assert.equal(r.replies.length, 0);
  });
});
