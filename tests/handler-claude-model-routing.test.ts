import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  IssueContextDto,
  PullRequestContextDto,
  ToherosConfigDto,
} from "../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  ClientActorVo,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IEvaluateGateHandler } from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../src/repository/interfaces/IOidcAuthProvider.ts";
import { runEvaluateGate } from "./helpers/evaluateGateFlow.ts";
import { makeTestPatch, runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createDecomposeProjectContext,
  createDeployAndDiscoverContext,
  createEvaluateGateContext,
  createImplementContext,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockOidcAuthProvider,
  createMockPullRequestPresenter,
  createPromoteReleaseContext,
  createWriteSpecContext,
} from "./helpers/mocks.ts";
import { runRevisePrFlow } from "./helpers/revisePrFlow.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

describe("Handler Claude model and effort routing (#381)", () => {
  const repo = new RepositorySlug("mamepon-developers/toheros");
  const baseBranch = new BranchName("develop");

  const createRoutingHarness = () => {
    const c = createContainer({});
    let nextJson: unknown = {};
    let failRebase = false;
    const calls: Array<Parameters<IClaudeRepository["runJson"]>[0]> = [];

    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
        calls.push(req);
        return nextJson as T;
      },
      runAgent: async (req) => {
        calls.push(req);
      },
    });
    c.rebind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider).toConstantValue(
      createMockOidcAuthProvider({
        hasConfiguredAuth: () => true,
      }),
    );
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      createMockKanbanPresenter({
        ensureLabel: async () => {},
        syncIssueLabels: async () => {},
        syncVersionLabel: async () => {},
        syncIssueKanban: async () => ({ projectItemId: "P_1" }),
      }),
    );
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
      createMockIssuePresenter({
        renderSpecBody: () => "<!-- ai-spec-generated -->\nSpec",
        renderReviewGateComment: () => "Gate OK",
        formatProjectIntegrationPrLine: () => "統合 PR: 未作成",
        extractUncheckedChecklist: () => [
          {
            index: new CountVo(0),
            text: new TextVo("A"),
            details: new TextVo(""),
          },
        ],
        applyVerifiedChecklist: (md: string) => md.replace("[ ]", "[x]"),
        upsertPullRequestSection: (md: string) => md,
        upsertChildPullRequestLink: (b: string) => b,
        linkChildPullRequestToParent: async () => {},
        upsertProjectIntegrationPrLine: (md: string) => md,
        postComment: async () => {},
        postWaitComment: async () => {},
        updateIssueBody: async () => {},
        closeIssue: async () => {},
        addLabels: async () => {},
        linkSubIssue: async () => {},
        createIssue: async () => ({
          id: new CountVo(1),
          nodeId: new TextVo("N_1"),
          issueNumber: new IssueNumber(400),
          htmlUrl: new TextVo("https://github.com/o/r/issues/400"),
        }),
      }),
    );
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(
      createMockPullRequestPresenter({
        pushBranch: () => {},
        requestReviewers: async () => {},
        setAutoReleaseGateLabel: async () => {},
        clearAutoReleaseGateLabels: async () => {},
        postComment: async () => {},
        addLabels: async () => {},
        listTags: async () => [],
        remoteBranchExists: async () => true,
        createRemoteBranchFromBase: async () => ({ created: true }),
        renderIssuePr: () => ({
          title: new TitleVo("feat"),
          body: new BodyVo("Closes #1"),
        }),
        renderProjectIntegrationPr: () => ({
          title: new TitleVo("proj"),
          body: new BodyVo("Closes #2"),
        }),
        createOrUpdatePullRequest: async () => ({
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(50),
            htmlUrl: new TextVo("https://github.com/o/r/pull/50"),
          },
          conflictReason: null,
        }),
        replyToReviewComment: async () => {},
        squashMerge: async () => {},
      }),
    );
    c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: (cmd) => {
          if (failRebase && cmd.startsWith("git rebase "))
            throw new Error("conflict");
        },
        captureFn: (cmd) =>
          cmd.includes("status --porcelain")
            ? "M src/a.ts"
            : cmd.includes("diff --binary")
              ? makeTestPatch("src/a.ts")
              : cmd.includes("--diff-filter=U")
                ? "src/a.ts"
                : cmd.includes("--numstat")
                  ? "3\t1\tsrc/a.ts"
                  : "a".repeat(40),
      }),
    );

    return {
      c,
      calls,
      implement: c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
      setJson: (v: unknown) => {
        nextJson = v;
      },
      setConflict: (v: boolean) => {
        failRebase = v;
      },
    };
  };

  const makeIssue = (
    n: number,
    labels: string[],
    status: KanbanStatus | null = KanbanStatus.Ready,
    body = "- [ ] A",
  ): IssueContextDto => ({
    repository: repo,
    issueNumber: new IssueNumber(n),
    state: ItemStateVo.Open,
    title: new TextVo(`Issue ${n}`),
    body: new BodyVo(body),
    labels: labels.map((l) => new LabelName(l)),
    status,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  });

  it("routes default sonnet / haiku models across all 7 handlers and 10 invocation sites", async () => {
    const h = createRoutingHarness();
    const config = h.c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({});
    const ready = makeIssue(3, [
      "AI",
      "impact:low",
      "severity:low",
      "status:ready",
    ]);
    const prCtx: PullRequestContextDto = {
      repository: repo,
      pullRequestNumber: new PullRequestNumber(40),
      linkedIssueNumber: new IssueNumber(3),
      headBranch: new BranchName("feature/issue-3"),
      baseBranch,
      title: new TextVo("feat"),
      body: new BodyVo("Closes #3"),
      labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
    };

    h.setJson({ impact: "Low", severity: "Low", overview: "Spec" });
    await h.c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler).handle(
      createWriteSpecContext({
        issue: makeIssue(1, ["AI"], null, ""),
        config,
        eventAction: "labeled",
      }),
    );

    h.setJson({
      tasks: [{ title: "C", impact: "Low", severity: "Low" }],
    });
    await h.c
      .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
      .handle(
        createDecomposeProjectContext({
          issue: makeIssue(
            2,
            ["AI", "status:taskgroup"],
            KanbanStatus.TaskGroup,
          ),
          config,
          defaultBranch: baseBranch,
        }),
      );

    h.setJson({ verified_indices: [0], unmet_required_indices: [] });
    await runImplementFlow(
      h.implement,
      createImplementContext({
        issue: ready,
        config,
        defaultBranch: baseBranch,
        detectReviewResume: async () => ({
          pullRequestNumber: new PullRequestNumber(30),
          targetReview: {
            id: new CountVo(1),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("Fix"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: null,
          },
          inlineComments: [],
          reviewFeedbackMarkdown: new TextVo("Fix"),
          iteration: new CountVo(1),
        }),
      }),
    );

    h.setJson({ impact: "Low", severity: "Low", spec_aligned: true });
    await runEvaluateGate(
      h.c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
      createEvaluateGateContext({
        pullRequest: prCtx,
        linkedIssue: ready,
        config,
        numstatOutput: new TextVo("2\t1\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );

    h.setJson({ summary: "Revised" });
    await runRevisePrFlow(h.c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler), {
      pullRequest: prCtx,
      prState: ItemStateVo.Open,
      linkedIssue: { ...ready, status: KanbanStatus.InReview },
      config,
      reviews: [
        {
          id: new CountVo(2),
          state: PullRequestReviewStateVo.ChangesRequested,
          body: new BodyVo("Nit"),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: ClientActorVo.fromPlain({ login: "alice" }),
        },
      ],
      inlineComments: [],
    });

    h.setConflict(true);
    await runPromoteFlow(
      h.c.get<IPromoteReleaseHandler>(DI_TYPES.PromoteReleaseHandler),
      createPromoteReleaseContext({
        pullRequest: prCtx,
        prState: ItemStateVo.Open,
        linkedIssue: ready,
        config,
        defaultBranch: baseBranch,
        mergeable: false,
        mergeableState: "dirty",
        readWorkspaceFile: () => "resolved",
      }),
    );

    h.setJson({ title: "chore: next improvement" });
    await h.c
      .get<IDeployAndDiscoverHandler>(DI_TYPES.DeployAndDiscoverHandler)
      .handle(
        createDeployAndDiscoverContext({
          repository: repo,
          config,
          releaseTargets: [],
          discoverOnly: true,
          openAiBacklogCount: 0,
          recentIssueTitles: [],
        }),
      );

    assert.deepEqual(
      h.calls.map((r) => [
        r.promptFileName?.getValue(),
        r.model?.getValue(),
        r.effort?.getValue(),
      ]),
      [
        ["spec-decider.md", "haiku", ""],
        ["spec-writer.md", "sonnet", ""],
        ["project-decomposer.md", "sonnet", ""],
        ["implementer.md", "sonnet", ""],
        ["acceptance-checker.md", "haiku", ""],
        ["revision-summarizer.md", "haiku", ""],
        ["review-judge.md", "haiku", ""],
        ["pr-reviser.md", "sonnet", ""],
        ["revision-summarizer.md", "haiku", ""],
        ["conflict-resolver.md", "sonnet", ""],
        ["issue-discoverer.md", "haiku", ""],
      ],
    );

    const expectedRepoConfigJson = h.c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .buildPromptRepoConfigJson(config);
    const repoConfigPrompts = [
      "spec-writer.md",
      "project-decomposer.md",
      "implementer.md",
      "pr-reviser.md",
      "conflict-resolver.md",
      "issue-discoverer.md",
    ];
    for (const promptName of repoConfigPrompts) {
      const call = h.calls.find(
        (r) => r.promptFileName?.getValue() === promptName,
      );
      assert.ok(call, promptName);
      assert.equal(
        call.variables?.get("REPO_CONFIG_JSON")?.getValue(),
        expectedRepoConfigJson,
        promptName,
      );
    }
  });

  it("開発系 Handler が usageContext（stage / issue / parent / pr）を渡し、対象外 Handler は付与しない", async () => {
    const h = createRoutingHarness();
    const config = h.c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({});
    const ready = makeIssue(3, [
      "AI",
      "impact:low",
      "severity:low",
      "status:ready",
    ]);
    const makePr = (
      n: number,
      head: string,
      linked: number | null,
    ): PullRequestContextDto => ({
      repository: repo,
      pullRequestNumber: new PullRequestNumber(n),
      linkedIssueNumber: linked === null ? null : new IssueNumber(linked),
      headBranch: new BranchName(head),
      baseBranch,
      title: new TextVo("feat"),
      body: new BodyVo("Closes #3"),
      labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
    });
    const ctxOf = (prompt: string) => {
      const call = h.calls.find((r) => r.promptFileName?.getValue() === prompt);
      assert.ok(call, prompt);
      const u = call.usageContext;
      return {
        stage: u?.stage?.getValue(),
        issue: u?.issueNumber?.getValue(),
        parent: u?.parentIssueNumber?.getValue(),
        pr: u?.pullRequestNumber?.getValue(),
      };
    };

    h.setJson({ impact: "Low", severity: "Low", overview: "Spec" });
    await h.c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler).handle(
      createWriteSpecContext({
        issue: makeIssue(1, ["AI"], null, ""),
        config,
        eventAction: "labeled",
      }),
    );
    assert.deepEqual(ctxOf("spec-decider.md"), {
      stage: "Spec",
      issue: 1,
      parent: undefined,
      pr: undefined,
    });
    assert.equal(ctxOf("spec-writer.md").stage, "Spec");

    h.setJson({ tasks: [{ title: "C", impact: "Low", severity: "Low" }] });
    await h.c
      .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
      .handle(
        createDecomposeProjectContext({
          issue: makeIssue(
            2,
            ["AI", "status:taskgroup"],
            KanbanStatus.TaskGroup,
          ),
          config,
          defaultBranch: baseBranch,
        }),
      );
    assert.deepEqual(ctxOf("project-decomposer.md"), {
      stage: "Decompose",
      issue: 2,
      parent: undefined,
      pr: undefined,
    });

    h.setJson({ verified_indices: [0], unmet_required_indices: [] });
    await runImplementFlow(
      h.implement,
      createImplementContext({
        issue: ready,
        config,
        defaultBranch: baseBranch,
        parentIssueNumber: new IssueNumber(9),
        detectReviewResume: async () => ({
          pullRequestNumber: new PullRequestNumber(30),
          targetReview: {
            id: new CountVo(1),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("Fix"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: null,
          },
          inlineComments: [],
          reviewFeedbackMarkdown: new TextVo("Fix"),
          iteration: new CountVo(1),
        }),
      }),
    );
    for (const prompt of [
      "implementer.md",
      "acceptance-checker.md",
      "revision-summarizer.md",
    ]) {
      assert.deepEqual(
        ctxOf(prompt),
        { stage: "Implement", issue: 3, parent: 9, pr: 30 },
        prompt,
      );
    }

    // 子 Issue の PR: issue は紐付き Issue、親は不明のため未設定。
    h.setJson({ impact: "Low", severity: "Low", spec_aligned: true });
    await runEvaluateGate(
      h.c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
      createEvaluateGateContext({
        pullRequest: makePr(40, "feature/issue-3", 3),
        linkedIssue: ready,
        config,
        numstatOutput: new TextVo("2\t1\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );
    assert.deepEqual(ctxOf("review-judge.md"), {
      stage: "Review",
      issue: 3,
      parent: undefined,
      pr: 40,
    });

    // 統合 PR（projectBase 一致、既定 ai/project-<N>）: 親 Project 番号を issue / parent に設定。
    h.calls.length = 0;
    await runEvaluateGate(
      h.c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
      createEvaluateGateContext({
        pullRequest: makePr(41, "ai/project-7", null),
        linkedIssue: null,
        config,
        numstatOutput: new TextVo("2\t1\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );
    assert.deepEqual(ctxOf("review-judge.md"), {
      stage: "Review",
      issue: 7,
      parent: 7,
      pr: 41,
    });

    h.calls.length = 0;
    h.setJson({ summary: "Revised" });
    await runRevisePrFlow(h.c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler), {
      pullRequest: makePr(42, "ai/project-7", 7),
      prState: ItemStateVo.Open,
      linkedIssue: { ...makeIssue(7, ["AI"]), status: KanbanStatus.InReview },
      config,
      reviews: [
        {
          id: new CountVo(2),
          state: PullRequestReviewStateVo.ChangesRequested,
          body: new BodyVo("Nit"),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: ClientActorVo.fromPlain({ login: "alice" }),
        },
      ],
      inlineComments: [],
    });
    for (const prompt of ["pr-reviser.md", "revision-summarizer.md"]) {
      assert.deepEqual(
        ctxOf(prompt),
        { stage: "Revise", issue: 7, parent: 7, pr: 42 },
        prompt,
      );
    }

    h.calls.length = 0;
    h.setJson({ title: "chore: next improvement" });
    await h.c
      .get<IDeployAndDiscoverHandler>(DI_TYPES.DeployAndDiscoverHandler)
      .handle(
        createDeployAndDiscoverContext({
          repository: repo,
          config,
          releaseTargets: [],
          discoverOnly: true,
          openAiBacklogCount: 0,
          recentIssueTitles: [],
        }),
      );
    assert.ok(h.calls.length > 0);
    assert.ok(h.calls.every((r) => r.usageContext === undefined));
  });

  it("applies anthropic.models / efforts overrides and falls back safely on partial mock configs", async () => {
    const h = createRoutingHarness();
    const customConfig = h.c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({
        anthropic: {
          models: { implementer: "opus", acceptanceChecker: "sonnet" },
          efforts: { implementer: "high" },
        },
      });
    const issue = makeIssue(10, [
      "AI",
      "impact:low",
      "severity:low",
      "status:ready",
    ]);
    h.setJson({ verified_indices: [0], unmet_required_indices: [] });

    await runImplementFlow(
      h.implement,
      createImplementContext({
        issue,
        config: customConfig,
        defaultBranch: baseBranch,
      }),
    );
    assert.deepEqual(
      h.calls.map((r) => [
        r.promptFileName?.getValue(),
        r.model?.getValue(),
        r.effort?.getValue(),
      ]),
      [
        ["implementer.md", "opus", "high"],
        ["acceptance-checker.md", "sonnet", ""],
      ],
    );

    const partialConfig = {
      ...customConfig,
      anthropic: { oidc: customConfig.anthropic.oidc },
    } as unknown as ToherosConfigDto;
    await runImplementFlow(
      h.implement,
      createImplementContext({
        issue,
        config: partialConfig,
        defaultBranch: baseBranch,
      }),
    );
    assert.deepEqual(
      h.calls
        .slice(2)
        .map((r) => [
          r.promptFileName?.getValue(),
          r.model?.getValue(),
          r.effort?.getValue(),
        ]),
      [
        ["implementer.md", "sonnet", undefined],
        ["acceptance-checker.md", "haiku", undefined],
      ],
    );
  });
});
