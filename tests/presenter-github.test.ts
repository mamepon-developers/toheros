import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type { BoardConfigDto } from "../core/entities/dto/index.ts";
import type {
  IGitHubHttpClient,
  ILogger,
  IShellExecutor,
  ITemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  Logger,
  ShellExecutor,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  CollaboratorPermissionVo,
  CountVo,
  FlagVo,
  IssueNumber,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import { GitHubPullRequestLabelApi } from "../src/client/implement/GitHubPullRequestLabelApi.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { ActionOutputPresenter } from "../src/presenter/implement/ActionOutputPresenter.ts";
import { IssuePresenter } from "../src/presenter/implement/IssuePresenter.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import { PullRequestPresenter } from "../src/presenter/implement/PullRequestPresenter.ts";
import type { IActionOutputPresenter } from "../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import { buildBoardConfig } from "./helpers/di-policy-adapters.ts";

const BOARD: BoardConfigDto = buildBoardConfig({
  owner: "mamepon-developers",
  projectNumber: 1,
});

import { createMockClientPullRequestApi } from "./helpers/mocks.ts";

describe("Presenter layer (Kanban / Issue / PullRequest / ActionOutput)", () => {
  it("keeps src/presenter/ free of router / handler / repository / logic / legacy dependencies and cross-implement imports", () => {
    const presRoot = join(import.meta.dirname, "..", "src", "presenter");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(presRoot, sub))) {
        const src = readFileSync(join(presRoot, sub, f), "utf8");
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(router|handler|repository|logic|stages|policies|types)\//,
          f,
        );
        if (sub === "implement")
          assert.doesNotMatch(
            src,
            /from\s+["']\.\/[A-Za-z]+Presenter\.ts["']/,
            f,
          );
      }
  });

  it("syncs exclusive labels & Projects v2 fields, formats PR/Issue Markdown, and writes GITHUB_OUTPUT", async () => {
    const restCalls: Array<{ path: string; method: string; body?: unknown }> =
        [],
      gqlCalls: string[] = [],
      shellCmds: string[] = [];
    const mockHttp: IGitHubHttpClient = {
      async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
        const method = init.method ?? "GET",
          body = init.body ? JSON.parse(String(init.body)) : undefined;
        restCalls.push({ path, method, body });
        if (path.includes("/labels/") && method === "GET")
          throw new Error("404");
        if (path.endsWith("/issues/160") && method === "GET")
          return {
            node_id: "I_160",
            labels: [{ name: "status:ready" }, { name: "AI" }],
          } as T;
        if (path.endsWith("/issues/180") && method === "GET")
          return {
            labels: [{ name: "auto-release:blocked" }, { name: "AI" }],
          } as T;
        return {} as T;
      },
      async graphql<T>(query: string): Promise<T> {
        gqlCalls.push(query);
        if (query.includes("projectsV2"))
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
                          id: "F_ST",
                          name: "Status",
                          options: [{ id: "O_REL", name: "Release" }],
                        },
                      ],
                    },
                  },
                ],
              },
            },
          } as T;
        if (query.includes("addProjectV2ItemById"))
          return { addProjectV2ItemById: { item: { id: "PVTI_1" } } } as T;
        return {} as T;
      },
    };
    const c = new Container();
    c.bind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient).toConstantValue(
      mockHttp,
    );
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
    c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: (cmd) => {
          shellCmds.push(cmd);
        },
      }),
    );
    for (const [t, impl] of [
      [DI_TYPES.ClientLabelApi, GitHubLabelApi],
      [DI_TYPES.ClientPullRequestLabelApi, GitHubPullRequestLabelApi],
      [DI_TYPES.ClientIssueApi, GitHubIssueApi],
      [DI_TYPES.ClientPullRequestApi, GitHubPullRequestApi],
      [DI_TYPES.ClientBoardApi, GitHubProjectBoardApi],
      [DI_TYPES.KanbanPresenter, KanbanPresenter],
      [DI_TYPES.IssuePresenter, IssuePresenter],
      [DI_TYPES.PullRequestPresenter, PullRequestPresenter],
      [DI_TYPES.ActionOutputPresenter, ActionOutputPresenter],
    ] as const)
      c.bind(t)
        .to(impl as never)
        .inSingletonScope();

    const repo = new RepositorySlug("mamepon-developers/toheros"),
      issueNum = new IssueNumber(160);
    const syncRes = await c
      .get<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
      .syncIssueKanban({
        repository: repo,
        issueNumber: issueNum,
        board: BOARD,
        status: KanbanStatus.Release,
        impact: RiskImpact.Low,
        severity: RiskSeverity.Low,
      });
    assert.equal(
      syncRes.projectItemId === "PVTI_1" &&
        restCalls.some(
          (r) =>
            r.method === "DELETE" && r.path.endsWith("/labels/status%3Aready"),
        ) &&
        !restCalls.some((r) => r.path.includes("/pulls")) &&
        gqlCalls.some((q) => q.includes("updateProjectV2ItemFieldValue")),
      true,
    );

    const prPres = c.get<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter),
      renderedPr = prPres.renderIssuePr({
        issueNumber: issueNum,
        issueTitle: new TextVo('feat: presenter "$test"'),
        headBranch: new BranchName("feature/issue-160"),
        baseBranch: new BranchName("feature/base-issue-152"),
        parentProjectIssueNumber: new IssueNumber(152),
      });
    assert.equal(
      renderedPr.title.getValue(),
      "feat: feat: presenter test (#160)",
    );
    assert.match(
      renderedPr.body.getValue(),
      /- Refs #160 feat: presenter "\$test"[\s\S]*親 TaskGroup #152/,
    );
    const projPr = prPres.renderProjectIntegrationPr({
      parentIssueNumber: new IssueNumber(152),
      parentTitle: new TextVo("6-Layer DIP"),
      parentBody: new BodyVo("## 1. 概要・目的\nDIP architecture"),
      subIssues: [
        { issueNumber: new IssueNumber(160), title: new TextVo("Presenter") },
        { issueNumber: new IssueNumber(154), title: new TextVo("VO") },
      ],
      headBranch: new BranchName("feature/base-issue-152"),
      baseBranch: new BranchName("develop"),
    });
    assert.match(
      projPr.body.getValue(),
      /- Closes #152 6-Layer DIP[\s\S]*DIP architecture[\s\S]*- Refs #154 VO\n- Refs #160 Presenter/,
    );
    prPres.pushBranch(new BranchName("feature/issue-160"), {
      forceWithLease: true,
    });
    assert.match(
      shellCmds[0],
      /git push --force-with-lease -u origin 'feature\/issue-160'/,
    );
    await prPres.setAutoReleaseGateLabel(
      repo,
      new PullRequestNumber(180),
      true,
    );
    assert.deepEqual(
      (restCalls.at(-1)?.body as { labels?: string[] } | undefined)?.labels,
      ["AI", "auto-release:eligible"],
    );

    const issuePres = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
      withPr = issuePres.upsertPullRequestSection(
        "## Spec\n- [ ] item 1",
        "https://github.com/o/r/pull/180",
      );
    assert.equal(
      issuePres.extractUncheckedChecklist(withPr).length === 1 &&
        /- \[x\] item 1/.test(issuePres.applyVerifiedChecklist(withPr, [0])),
      true,
    );

    const dir = mkdtempSync(join(tmpdir(), "pres-out-"));
    try {
      const outPath = join(dir, "output.txt");
      c.get<IActionOutputPresenter>(
        DI_TYPES.ActionOutputPresenter,
      ).writeOutputs({ "pm-enabled": "true", "pm-paths": "/a\n/b" }, outPath);
      assert.match(
        readFileSync(outPath, "utf8"),
        /pm-enabled=true\npm-paths<<__TOHEROS_EOF__\n\/a\n\/b\n__TOHEROS_EOF__\n/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("operates IssuePresenter without IGitHubHttpClient using fake IClientIssueApi and IClientLabelApi", async () => {
    const issuePresenterSrc = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "src",
        "presenter",
        "implement",
        "IssuePresenter.ts",
      ),
      "utf8",
    );
    for (const forbidden of [
      "/repos/",
      "graphql",
      "IGitHubHttpClient",
      "GitHubHttp",
    ]) {
      assert.equal(
        issuePresenterSrc.includes(forbidden),
        false,
        `IssuePresenter.ts must not contain ${forbidden}`,
      );
    }

    const log: string[] = [];
    const c = new Container();
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async (_repo, label) => {
        log.push(`ensure:${String(label)}`);
      },
      syncIssueLabels: async () => {},
      syncVersionLabel: async () => {},
      syncIssueKanban: async () => ({ projectItemId: null }),
    });
    c.bind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue({
      ensureLabel: async () => {},
      addLabels: async (_repo, num, labels) => {
        log.push(`addLabels:${num.getValue()}:${labels.join(",")}`);
      },
      setLabels: async () => {},
      removeLabel: async () => {},
      listLabels: async () => [],
    });
    c.bind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      getIssue: async (_repo, num) => ({
        issueNumber: num,
        nodeId: new TextVo("I_0"),
        labels: [],
      }),
      getHierarchy: async () => ({
        parent: null,
        subIssues: [],
        parentSubIssues: [],
      }),
      listEvents: async () => [],
      listComments: async () => [],
      listByLabels: async () => [],
      createComment: async (_repo, num, body) => {
        log.push(`comment:${num.getValue()}:${body.split("\n")[0]}`);
      },
      updateBody: async (_repo, num, body) => {
        log.push(`updateBody:${num.getValue()}:${body}`);
      },
      close: async (_repo, num) => {
        log.push(`close:${num.getValue()}`);
      },
      create: async (_repo, input) => {
        log.push(`create:${input.title.getValue()}`);
        return {
          id: new CountVo(1),
          nodeId: new TextVo("I_1"),
          issueNumber: new IssueNumber(201),
          htmlUrl: new TextVo("https://example.test/issues/201"),
        };
      },
      getCollaboratorPermission: async () => CollaboratorPermissionVo.None,
      linkSubIssue: async (_repo, input) => {
        log.push(
          `link:${input.parentIssueNumber.getValue()}->${input.childIssueNumber.getValue()}${input.childRepository ? `@${input.childRepository.getValue()}` : ""}`,
        );
      },
    });
    c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter)
      .to(IssuePresenter)
      .inSingletonScope();

    const pres = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
      repo = new RepositorySlug("org/repo"),
      parent = new IssueNumber(200);
    const created = await pres.createIssue(repo, {
      title: "Child task",
      labels: ["AI"],
    });
    await pres.linkSubIssue(repo, {
      parentIssueNumber: parent,
      childIssueNumber: created.issueNumber,
    });
    await pres.linkSubIssue(repo, {
      parentIssueNumber: parent,
      childIssueNumber: new IssueNumber(7),
      childRepository: new RepositorySlug("org/child-repo"),
    });
    await pres.updateIssueBody(repo, created.issueNumber, "spec");
    await pres.postWaitComment(repo, created.issueNumber, "needs input");
    await pres.closeIssue(repo, created.issueNumber);

    assert.deepEqual(log, [
      "ensure:AI",
      "create:Child task",
      "link:200->201",
      "link:200->7@org/child-repo",
      "updateBody:201:spec",
      "ensure:human-decision-required",
      "addLabels:201:human-decision-required",
      "comment:201:<!-- toheros:human-decision -->",
      "close:201",
    ]);
  });

  it("controls createOrUpdatePullRequest (update existing, create new, re-search on conflict) via fake IClientPullRequestApi without GitHubHttpError", async () => {
    const prPresenterSrc = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "src/presenter/implement/PullRequestPresenter.ts",
      ),
      "utf8",
    );
    assert.doesNotMatch(prPresenterSrc, /\bGitHubHttpError\b/);

    const ref = (n: number) => ({
      pullRequestNumber: new PullRequestNumber(n),
      htmlUrl: new TextVo(`https://example.test/pull/${n}`),
    });
    const log: string[] = [];
    let lookupQueue: Array<ReturnType<typeof ref> | null> = [],
      createResult: Awaited<ReturnType<IClientPullRequestApi["create"]>> = {
        created: new FlagVo(true),
        pullRequest: ref(301),
        conflictReason: null,
      };
    const fakePrApi: IClientPullRequestApi = createMockClientPullRequestApi({
      branchExists: async () => false,
      createBranchFromBase: async () => BranchCreateResultVo.Created,
      listTags: async () => [],
      findOpenByHead: async (_repo, head, base) => {
        log.push(`find:${head.getValue()}->${base?.getValue() ?? ""}`);
        return lookupQueue.shift() ?? null;
      },
      get: async () => {
        throw new Error("unexpected get");
      },
      listReviews: async () => [],
      listReviewComments: async () => [],
      getSelfAppIdentity: () => null,
      listComments: async () => [],
      createComment: async () => {},
      create: async (_repo, input) => {
        log.push(`create:${input.title.getValue()}`);
        return createResult;
      },
      update: async (_repo, num, input) => {
        log.push(`update:${num.getValue()}:${input.title.getValue()}`);
        return ref(num.getValue());
      },
      requestReviewers: async () => {},
      replyToReviewComment: async () => {},
      listChangedFiles: async () => [],
      isHeadCiSucceeded: async () => false,
      countUnresolvedReviewThreads: async () => 0,
      getCollaboratorPermission: async () => CollaboratorPermissionVo.None,
      squashMerge: async () => {},
    });
    const pres = new PullRequestPresenter(
        new TemplateRenderer(),
        new ShellExecutor({ runFn: () => {} }),
        {} as IKanbanPresenter,
        fakePrApi,
        {} as IClientLabelApi,
      ),
      repo = new RepositorySlug("org/repo"),
      head = new BranchName("feature/issue-270"),
      base = new BranchName("feature/base-issue-261");

    const call = (title: string) =>
      pres.createOrUpdatePullRequest(repo, {
        headBranch: head,
        baseBranch: base,
        title,
        body: title,
      });
    lookupQueue = [ref(300)];
    const updated = await call("updated");
    assert.equal(
      updated.created.getValue() === false &&
        updated.pullRequest?.pullRequestNumber.getValue() === 300,
      true,
    );
    lookupQueue = [null];
    const created = await call("new");
    assert.equal(
      created.created.getValue() === true &&
        created.pullRequest?.pullRequestNumber.getValue() === 301,
      true,
    );
    lookupQueue = [null, ref(302)];
    createResult = {
      created: new FlagVo(false),
      pullRequest: null,
      conflictReason: new TextVo("already exists"),
    };
    const raced = await call("raced");
    assert.equal(
      raced.created.getValue() === false &&
        raced.pullRequest?.pullRequestNumber.getValue() === 302,
      true,
    );
    assert.deepEqual(log, [
      "find:feature/issue-270->feature/base-issue-261",
      "update:300:updated",
      "find:feature/issue-270->feature/base-issue-261",
      "create:new",
      "find:feature/issue-270->feature/base-issue-261",
      "create:raced",
      "find:feature/issue-270->feature/base-issue-261",
    ]);
  });

  it("operates PullRequestPresenter without IGitHubHttpClient using fake IClientPullRequestApi and IClientLabelApi", async () => {
    const prPresenterSrc = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "src/presenter/implement/PullRequestPresenter.ts",
      ),
      "utf8",
    );
    for (const forbidden of [
      "/repos/",
      "graphql",
      "GITHUB_",
      "IGitHubHttpClient",
      "GitHubHttp",
    ]) {
      assert.equal(
        prPresenterSrc.includes(forbidden),
        false,
        `PullRequestPresenter.ts must not contain ${forbidden}`,
      );
    }

    const log: string[] = [];
    let currentLabels = ["AI", "auto-release:blocked"];
    const c = new Container();
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
    c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({ runFn: () => {} }),
    );
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async (_repo, label, options) => {
        log.push(
          `ensure:${String(label)}${options?.target ? `:${options.target}` : ""}`,
        );
      },
      syncIssueLabels: async () => {},
      syncVersionLabel: async () => {},
      syncIssueKanban: async () => ({ projectItemId: null }),
    });
    c.bind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue({
      ensureLabel: async () => {},
      addLabels: async (_repo, num, labels) => {
        log.push(
          `addLabels:${num instanceof PullRequestNumber}:${num.getValue()}:${labels.map((l) => (l instanceof LabelName ? l.getValue() : String(l))).join(",")}`,
        );
      },
      setLabels: async (_repo, num, labels) => {
        currentLabels = [...labels].map((l) =>
          l instanceof LabelName ? l.getValue() : String(l),
        );
        log.push(`setLabels:${num.getValue()}:${currentLabels.join(",")}`);
      },
      removeLabel: async (_repo, num, label) => {
        log.push(
          `removeLabel:${num.getValue()}:${label instanceof LabelName ? label.getValue() : String(label)}`,
        );
      },
      listLabels: async (_repo, num) => {
        log.push(`listLabels:${num.getValue()}`);
        return currentLabels.map((l) => new LabelName(l));
      },
    });
    c.bind<IClientPullRequestApi>(
      DI_TYPES.ClientPullRequestApi,
    ).toConstantValue(
      createMockClientPullRequestApi({
        branchExists: async () => false,
        createBranchFromBase: async () => BranchCreateResultVo.Exists,
        listTags: async () => [],
        findOpenByHead: async () => null,
        get: async () => {
          throw new Error("unexpected get");
        },
        listReviews: async () => [],
        listReviewComments: async () => [],
        getSelfAppIdentity: () => null,
        listComments: async () => [],
        createComment: async (_r, num, body) => {
          log.push(`comment:${num.getValue()}:${body}`);
        },
        create: async () => ({
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(271),
            htmlUrl: new TextVo("https://example.test/pull/271"),
          },
          conflictReason: null,
        }),
        update: async (_r, num) => ({
          pullRequestNumber: num,
          htmlUrl: new TextVo("https://example.test/pull/271"),
        }),
        requestReviewers: async (_r, num, reviewers) => {
          log.push(`reviewers:${num.getValue()}:${reviewers.join(",")}`);
        },
        replyToReviewComment: async (_r, num, cid, body) => {
          log.push(`reply:${num.getValue()}:${cid}:${body}`);
        },
        listChangedFiles: async () => [],
        isHeadCiSucceeded: async () => false,
        countUnresolvedReviewThreads: async () => 0,
        getCollaboratorPermission: async () => CollaboratorPermissionVo.None,
        squashMerge: async (_r, num, title) => {
          log.push(`merge:${num.getValue()}:${title ?? ""}`);
        },
      }),
    );
    c.bind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
      .to(PullRequestPresenter)
      .inSingletonScope();

    const pres = c.get<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter),
      repo = new RepositorySlug("org/repo"),
      prNum = new PullRequestNumber(271);
    await pres.requestReviewers(repo, prNum, ["alice", "bot[bot]"]);
    await pres.setAutoReleaseGateLabel(repo, prNum, true);
    await pres.clearAutoReleaseGateLabels(repo, prNum);
    await pres.replyToReviewComment(repo, prNum, 12, "fixed");
    await pres.postComment(repo, prNum, "hello");
    await pres.addLabels(repo, prNum, ["AI"]);
    await pres.squashMerge(repo, prNum, "feat: merge (#271)");

    assert.deepEqual(log, [
      "reviewers:271:alice",
      "ensure:auto-release:eligible:pull_request",
      "ensure:auto-release:blocked:pull_request",
      "listLabels:271",
      "setLabels:271:AI,auto-release:eligible",
      "listLabels:271",
      "removeLabel:271:auto-release:eligible",
      "reply:271:12:fixed",
      "comment:271:hello",
      "ensure:AI:pull_request",
      "addLabels:true:271:AI",
      "merge:271:feat: merge (#271)",
    ]);
  });
});
