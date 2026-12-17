import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { ClientRunContextDto } from "../core/entities/dto/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  ClientActorVo,
  CountVo,
  FlagVo,
  IssueEventTypeVo,
  IssueNumber,
  IssueStateFilterVo,
  ItemStateVo,
  LabelColorVo,
  LabelName,
  LabelTargetVo,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
  TitleVo,
  TrackerScopeVo,
  ValueObject,
} from "../core/entities/vo/index.ts";
import { GitHubActionsRunContext } from "../src/client/implement/GitHubActionsRunContext.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import { GitHubPullRequestLabelApi } from "../src/client/implement/GitHubPullRequestLabelApi.ts";

describe("ClientVo 単体テスト（等価性・不変性・不正値拒否）(#594)", () => {
  it("ItemStateVo / IssueStateFilterVo / BranchCreateResultVo / LabelTargetVo / LabelColorVo の妥当性と等価性", () => {
    assert.equal(ItemStateVo.Open.isValid(), true);
    assert.equal(ItemStateVo.Closed.isValid(), true);
    assert.equal(ItemStateVo.from("CLOSED").equals(ItemStateVo.Closed), true);
    assert.equal(ItemStateVo.from("open").equals(ItemStateVo.Open), true);
    assert.equal(ItemStateVo.from(undefined).equals(ItemStateVo.Open), true);
    assert.equal(
      new ItemStateVo("merged" as unknown as "open").isValid(),
      false,
    );

    assert.equal(IssueStateFilterVo.All.isValid(), true);
    assert.equal(
      new IssueStateFilterVo("draft" as unknown as "open").isValid(),
      false,
    );

    assert.equal(BranchCreateResultVo.Created.isValid(), true);
    assert.equal(BranchCreateResultVo.Exists.isValid(), true);
    assert.equal(
      BranchCreateResultVo.Created.equals(BranchCreateResultVo.Exists),
      false,
    );
    assert.equal(
      new BranchCreateResultVo("failed" as unknown as "created").isValid(),
      false,
    );

    assert.equal(LabelTargetVo.Issue.isValid(), true);
    assert.equal(LabelTargetVo.PullRequest.isValid(), true);
    assert.equal(
      new LabelTargetVo("board" as unknown as "issue").isValid(),
      false,
    );

    assert.equal(new LabelColorVo("5319e7").isValid(), true);
    assert.equal(new LabelColorVo("0E8A16").isValid(), true);
    for (const bad of ["", "#5319e7", "5319e", "5319e70", "zzzzzz"]) {
      assert.equal(new LabelColorVo(bad).isValid(), false, bad);
    }
  });

  it("ClientActorVo の等価性・不変性・null 許容・不正値拒否", () => {
    const a = ClientActorVo.fromPlain({ login: "alice", type: "User" });
    const b = ClientActorVo.fromPlain({ login: "alice", type: "User" });
    const bot = ClientActorVo.fromPlain({ login: "toheros[bot]", type: null });
    assert.ok(a && b && bot);
    assert.equal(a.isValid(), true);
    assert.equal(bot.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(bot), false);
    assert.equal(a.equals(null), false);
    assert.equal(Object.isFrozen(a.getValue()), true);
    assert.deepEqual(bot.toPlain(), { login: "toheros[bot]", type: null });
    assert.equal(ClientActorVo.fromPlain(null), null);
    assert.equal(
      new ClientActorVo({
        login: "raw" as unknown as TextVo,
        type: null,
      }).isValid(),
      false,
    );
  });
});

describe("GitHub 具象クライアントの VO 生成検証 (#594)", () => {
  const repo = new RepositorySlug("acme/toheros");

  it("GitHubIssueApi が getIssue / listEvents / listComments / create の全フィールドを VO として返す", async () => {
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        if (init.method === "POST")
          return {
            id: 42,
            node_id: "I_42",
            number: 42,
            html_url: "https://github.com/acme/toheros/issues/42",
          } as T;
        if (path.includes("/events?"))
          return [
            {
              id: 7,
              event: "labeled",
              created_at: "2026-12-11T00:00:00Z",
              label: { name: "status:ready" },
            },
          ] as T;
        if (path.includes("/comments?"))
          return [
            {
              body: "human comment",
              created_at: "2026-12-11T01:00:00Z",
              author_association: "MEMBER",
              user: { login: "alice", type: "User" },
            },
          ] as T;
        return {
          number: 10,
          node_id: "I_10",
          state: "OPEN",
          title: "VO Issue",
          body: "Spec",
          labels: [{ name: "AI" }],
          parent_issue_url:
            "https://api.github.com/repos/acme/toheros/issues/1",
          sub_issues_summary: { total: 3 },
          author_association: "OWNER",
          user: { login: "owner", type: "User" },
        } as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubIssueApi(http);
    const issue = await api.getIssue(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(10),
    );
    assert.ok(issue.issueNumber instanceof IssueNumber);
    assert.ok(issue.nodeId instanceof TextVo && issue.nodeId.isValid());
    assert.ok(issue.state instanceof ItemStateVo && issue.state.isValid());
    assert.ok(issue.title instanceof TextVo && issue.title.isValid());
    assert.ok(issue.body instanceof BodyVo && issue.body.isValid());
    assert.ok(issue.labels.every((l) => l instanceof LabelName && l.isValid()));
    assert.ok(issue.isPullRequest instanceof FlagVo);
    assert.ok(
      issue.hasParent instanceof FlagVo && issue.hasParent.getValue() === true,
    );
    assert.ok(
      issue.subIssueCount instanceof CountVo &&
        issue.subIssueCount.getValue() === 3,
    );
    assert.ok(issue.authorAssociation instanceof AuthorAssociationVo);
    assert.ok(issue.user instanceof ClientActorVo && issue.user.isValid());

    const [ev] = await api.listEvents(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(10),
    );
    assert.ok(ev.id instanceof CountVo && ev.id.getValue() === 7);
    assert.ok(
      ev.event instanceof IssueEventTypeVo && ev.event.getValue() === "labeled",
    );
    assert.ok(ev.createdAt instanceof TextVo);
    assert.ok(
      ev.label instanceof LabelName && ev.label.getValue() === "status:ready",
    );

    const [cm] = await api.listComments(
      TrackerScopeVo.fromRepository(repo),
      new IssueNumber(10),
    );
    assert.ok(
      cm.body instanceof BodyVo && cm.body.getValue() === "human comment",
    );
    assert.ok(
      cm.authorAssociation instanceof AuthorAssociationVo &&
        cm.authorAssociation.getValue() === "MEMBER",
    );
    assert.ok(cm.user instanceof ClientActorVo && cm.user.isValid());

    const created = await api.create(TrackerScopeVo.fromRepository(repo), {
      title: new TitleVo("New"),
      body: new BodyVo("Body"),
      labels: [new LabelName("AI")],
    });
    assert.ok(created.id instanceof CountVo && created.id.getValue() === 42);
    assert.ok(created.nodeId instanceof TextVo);
    assert.ok(created.htmlUrl instanceof TextVo);
  });

  it("GitHubPullRequestApi / GitHubLabelApi / GitHubProjectBoardApi が VO 構成の DTO を返す", async () => {
    let conflict = false;
    const http: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        if (init.method === "POST" && path.endsWith("/pulls")) {
          if (conflict)
            throw new GitHubHttpError("A pull request already exists", 422);
          return {
            number: 99,
            html_url: "https://github.com/acme/toheros/pull/99",
          } as T;
        }
        if (path.includes("/files?"))
          return [{ filename: "src/a.ts", additions: 5, deletions: 2 }] as T;
        if (path.endsWith("/issues/99"))
          return { labels: [{ name: "AI" }] } as T;
        return {
          number: 99,
          state: "open",
          title: "PR title",
          body: "Refs #10",
          head: { ref: "feature/issue-10" },
          base: { ref: "develop" },
          labels: [{ name: "AI" }],
          mergeable: true,
          mergeable_state: "clean",
        } as T;
      },
      async graphql<T>(query: string): Promise<T> {
        if (query.includes("addProjectV2ItemById"))
          return { addProjectV2ItemById: { item: { id: "PVTI_9" } } } as T;
        return {
          repository: {
            projectsV2: {
              nodes: [
                {
                  id: "PVT_1",
                  number: 1,
                  closed: false,
                  fields: {
                    nodes: [
                      {
                        id: "F_1",
                        name: "Status",
                        options: [{ id: "O_1", name: "Ready" }],
                      },
                    ],
                  },
                },
              ],
            },
          },
        } as T;
      },
    };
    const prApi = new GitHubPullRequestApi(http),
      prLabelApi = new GitHubPullRequestLabelApi(http),
      boardApi = new GitHubProjectBoardApi(http),
      prNum = new PullRequestNumber(99);

    const pr = await prApi.get(repo, prNum);
    assert.ok(pr.state instanceof ItemStateVo && pr.state.isValid());
    assert.ok(pr.title instanceof TextVo);
    assert.ok(pr.body instanceof BodyVo);
    assert.ok(pr.mergeable instanceof FlagVo && pr.mergeable.getValue());
    assert.ok(pr.mergeableState instanceof PullRequestMergeableStateVo);

    const [file] = await prApi.listChangedFiles(repo, prNum);
    assert.ok(file.filename instanceof TextVo);
    assert.ok(
      file.additions instanceof CountVo && file.additions.getValue() === 5,
    );
    assert.ok(
      file.deletions instanceof CountVo && file.deletions.getValue() === 2,
    );

    const createdPr = await prApi.create(repo, {
      headBranch: new BranchName("feature/issue-10"),
      baseBranch: new BranchName("develop"),
      title: new TitleVo("feat"),
      body: new BodyVo("body"),
    });
    assert.ok(
      createdPr.created instanceof FlagVo && createdPr.created.getValue(),
    );
    assert.ok(createdPr.pullRequest?.htmlUrl instanceof TextVo);

    conflict = true;
    const conflictPr = await prApi.create(repo, {
      headBranch: new BranchName("feature/issue-10"),
      baseBranch: new BranchName("develop"),
      title: new TitleVo("feat"),
      body: new BodyVo("body"),
    });
    assert.equal(conflictPr.created.getValue(), false);
    assert.ok(conflictPr.conflictReason instanceof TextVo);

    const labels = await prLabelApi.listLabels(repo, prNum);
    assert.ok(labels.every((l) => l instanceof LabelName && l.isValid()));

    const board = await boardApi.resolveBoard({
      scope: TrackerScopeVo.fromRepository(repo),
    });
    assert.ok(board);
    assert.ok(
      board.id instanceof ValueObject && board.number instanceof CountVo,
    );
    assert.ok(board.fields[0]?.name instanceof TitleVo);
    assert.ok(board.fields[0]?.options[0]?.name instanceof TitleVo);

    const added = await boardApi.addItem(
      new TextVo("PVT_1"),
      new TextVo("I_10"),
    );
    assert.ok(added.added instanceof FlagVo && added.added.getValue());
    assert.ok(added.itemId instanceof TextVo);
  });
});

describe("ClientEvent* / Review* / ClientRunContext* の VO 生成・Nullable 検証 (#595)", () => {
  const dummyHttp: IGitHubHttpClient = {
    async rest<T>(): Promise<T> {
      return { default_branch: "main" } as T;
    },
    async graphql<T>(): Promise<T> {
      throw new Error("unexpected graphql");
    },
  };

  it("GitHubActionsRunContext が完全なイベントペイロードを VO のみの DTO に変換し ClientRunContextDto を返す", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-vo-"));
    try {
      const eventPath = join(dir, "event.json");
      writeFileSync(
        eventPath,
        JSON.stringify({
          action: "submitted",
          label: { name: "status:inreview" },
          sender: { login: "reviewer", type: "User" },
          issue: {
            number: 595,
            id: 100595,
            node_id: "I_595",
            title: "VO event",
            body: "body text",
            state: "OPEN",
            pull_request: undefined,
            parent_issue_url:
              "https://api.github.com/repos/acme/toheros/issues/588",
            sub_issues_summary: { total: 8 },
            author_association: "MEMBER",
            user: { login: "author", type: "User" },
            labels: [{ name: "AI" }, "impact:medium"],
          },
          pull_request: {
            number: 604,
            state: "open",
            title: "feat: #595",
            body: "Closes #595",
            mergeable: true,
            mergeable_state: "clean",
            head: { ref: "feature/issue-595" },
            base: { ref: "feature/base-issue-588" },
            labels: [{ name: "AI" }],
          },
          repository: { default_branch: "develop" },
          head_commit: { message: "feat: implement (#595)" },
          review: {
            id: 901,
            state: "APPROVED",
            author_association: "OWNER",
            user: { login: "lead", type: "User" },
          },
        }),
      );
      const ctx = new GitHubActionsRunContext(
        {
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_REPOSITORY: "acme/toheros",
          GITHUB_SERVER_URL: "https://github.com",
          GITHUB_RUN_ID: "777",
          GITHUB_OUTPUT: "/tmp/out",
        },
        dummyHttp,
      );
      const snap: ClientRunContextDto = ctx.toDto();
      assert.ok(
        snap.repository instanceof RepositorySlug && snap.repository.isValid(),
      );
      assert.ok(snap.runUrl instanceof TextVo && snap.runUrl.isValid());
      assert.equal(snap.outputFilePath?.getValue(), "/tmp/out");

      const ev = snap.eventPayload;
      assert.ok(ev);
      assert.equal(ev.action?.getValue(), "submitted");
      assert.equal(ev.label?.getValue(), "status:inreview");
      assert.equal(ev.sender?.login?.getValue(), "reviewer");
      assert.equal(ev.defaultBranch?.getValue(), "develop");
      assert.equal(ev.headCommitMessage?.getValue(), "feat: implement (#595)");

      assert.ok(ev.issue);
      assert.equal(ev.issue.issueNumber.getValue(), 595);
      assert.equal(ev.issue.id?.getValue(), 100595);
      assert.equal(ev.issue.nodeId?.getValue(), "I_595");
      assert.equal(ev.issue.state?.equals(ItemStateVo.Open), true);
      assert.equal(ev.issue.isPullRequest.getValue(), false);
      assert.equal(ev.issue.hasParent?.getValue(), true);
      assert.equal(ev.issue.subIssueCount?.getValue(), 8);
      assert.deepEqual(
        ev.issue.labels.map((l) => l.getValue()),
        ["AI", "impact:medium"],
      );

      assert.ok(ev.pullRequest);
      assert.equal(ev.pullRequest.pullRequestNumber.getValue(), 604);
      assert.equal(ev.pullRequest.headBranch?.getValue(), "feature/issue-595");
      assert.equal(
        ev.pullRequest.baseBranch?.getValue(),
        "feature/base-issue-588",
      );
      assert.equal(ev.pullRequest.mergeable?.getValue(), true);
      assert.equal(ev.pullRequest.mergeableState?.getValue(), "clean");

      assert.ok(ev.review);
      assert.equal(ev.review.id?.getValue(), 901);
      assert.equal(ev.review.state?.getValue(), "APPROVED");
      assert.equal(ev.review.authorAssociation?.getValue(), "OWNER");
      assert.equal(ev.review.user?.login?.getValue(), "lead");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("欠損・null・不正値を含むペイロードが Nullable<Vo> 方針に従い null へ正規化される", () => {
    const dir = mkdtempSync(join(tmpdir(), "event-null-"));
    try {
      const eventPath = join(dir, "event.json");
      writeFileSync(
        eventPath,
        JSON.stringify({
          action: "   ",
          label: { name: "" },
          sender: null,
          issue: {
            number: 12,
            body: null,
            labels: [null, { name: "  " }, { name: "AI" }],
          },
          pull_request: {
            number: 34,
            mergeable: null,
            mergeable_state: null,
            head: { ref: "bad..branch" },
            base: null,
          },
          repository: { default_branch: "" },
          head_commit: null,
          review: { id: -1, state: null, author_association: null, user: null },
        }),
      );
      const ctx = new GitHubActionsRunContext(
        { GITHUB_EVENT_PATH: eventPath, GITHUB_REPOSITORY: "acme/toheros" },
        dummyHttp,
      );
      assert.equal(ctx.outputFilePath(), null);
      const ev = ctx.readEventPayload();
      assert.ok(ev);
      assert.equal(ev.action, null);
      assert.equal(ev.label, null);
      assert.equal(ev.sender, null);
      assert.equal(ev.defaultBranch, null);
      assert.equal(ev.headCommitMessage, null);

      assert.ok(ev.issue);
      assert.equal(ev.issue.id, null);
      assert.equal(ev.issue.nodeId, null);
      assert.equal(ev.issue.title, null);
      assert.equal(ev.issue.body, null);
      assert.equal(ev.issue.state, null);
      assert.equal(ev.issue.hasParent, null);
      assert.equal(ev.issue.subIssueCount, null);
      assert.equal(ev.issue.authorAssociation, null);
      assert.equal(ev.issue.user, null);
      assert.deepEqual(
        ev.issue.labels.map((l) => l.getValue()),
        ["AI"],
      );

      assert.ok(ev.pullRequest);
      assert.equal(ev.pullRequest.mergeable, null);
      assert.equal(ev.pullRequest.mergeableState, null);
      assert.equal(ev.pullRequest.headBranch, null);
      assert.equal(ev.pullRequest.baseBranch, null);

      assert.ok(ev.review);
      assert.equal(ev.review.id, null);
      assert.equal(ev.review.state, null);
      assert.equal(ev.review.authorAssociation, null);
      assert.equal(ev.review.user, null);

      // 非オブジェクト JSON や壊れた JSON は null を返す
      writeFileSync(eventPath, "[]");
      assert.equal(ctx.readEventPayload(), null);
      writeFileSync(eventPath, "{broken");
      assert.equal(ctx.readEventPayload(), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("GitHubPullRequestApi.listReviews / listReviewComments が VO と null のみで構成された DTO を返す", async () => {
    const http: IGitHubHttpClient = {
      async rest<T>(path: string): Promise<T> {
        if (path.includes("/reviews?"))
          return [
            {
              id: 51,
              state: "CHANGES_REQUESTED",
              body: null,
              submitted_at: "2026-12-11T00:00:00Z",
              html_url: null,
              author_association: "MEMBER",
              user: { login: "rev", type: null },
            },
          ] as T;
        return [
          {
            id: 61,
            pull_request_review_id: 51,
            in_reply_to_id: null,
            path: "src/x.ts",
            line: 12,
            original_line: null,
            diff_hunk: "@@ -1 +1 @@",
            body: "fix this",
            author_association: null,
            user: null,
          },
        ] as T;
      },
      async graphql<T>(): Promise<T> {
        throw new Error("unexpected graphql");
      },
    };
    const api = new GitHubPullRequestApi(http),
      repo = new RepositorySlug("acme/toheros"),
      prNum = new PullRequestNumber(10);
    const [rev] = await api.listReviews(repo, prNum);
    assert.ok(rev.id instanceof CountVo && rev.id.getValue() === 51);
    assert.equal(rev.state?.getValue(), "CHANGES_REQUESTED");
    assert.equal(rev.body, null);
    assert.equal(rev.htmlUrl, null);
    assert.equal(rev.user?.login?.getValue(), "rev");
    assert.equal(rev.user?.type, null);

    const [cm] = await api.listReviewComments(repo, prNum);
    assert.ok(cm.id instanceof CountVo && cm.id.getValue() === 61);
    assert.equal(cm.pullRequestReviewId?.getValue(), 51);
    assert.equal(cm.inReplyToId, null);
    assert.equal(cm.path.getValue(), "src/x.ts");
    assert.equal(cm.line?.getValue(), 12);
    assert.equal(cm.originalLine, null);
    assert.equal(cm.diffHunk?.getValue(), "@@ -1 +1 @@");
    assert.equal(cm.body.getValue(), "fix this");
    assert.equal(cm.authorAssociation, null);
    assert.equal(cm.user, null);
  });

  it("ClientDto.ts に生プリミティブやインライン構造体型のプロパティが残っていない", () => {
    const src = readFileSync(
      join(import.meta.dirname, "..", "core/entities/dto/ClientDto.ts"),
      "utf8",
    );
    const withoutComments = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(
      withoutComments,
      /:\s*(?:readonly\s+)?(?:string|number|boolean|unknown|any)\b/,
    );
    for (const block of withoutComments.matchAll(
      /export\s+interface\s+\w+\s*\{([\s\S]*?)\}/g,
    )) {
      assert.doesNotMatch(block[1], /\{/, block[0]);
    }
  });
});
