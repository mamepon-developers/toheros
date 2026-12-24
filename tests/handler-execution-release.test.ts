import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type {
  IssueContextDto,
  KanbanLabelSyncRequestDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import {
  type ILogger,
  type IShellExecutor,
  Logger,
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
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import { ImplementApplyHandler } from "../src/handler/implement/ImplementApplyHandler.ts";
import { ImplementApplySupport } from "../src/handler/implement/ImplementApplySupport.ts";
import { ImplementHandler } from "../src/handler/implement/ImplementHandler.ts";
import { ImplementThinkHandler } from "../src/handler/implement/ImplementThinkHandler.ts";
import { PromoteReleaseApplyHandler } from "../src/handler/implement/PromoteReleaseApplyHandler.ts";
import { PromoteReleaseEffects } from "../src/handler/implement/PromoteReleaseEffects.ts";
import { PromoteReleaseHandler } from "../src/handler/implement/PromoteReleaseHandler.ts";
import { PromoteReleasePrepareHandler } from "../src/handler/implement/PromoteReleasePrepareHandler.ts";
import { PromoteReleaseSupport } from "../src/handler/implement/PromoteReleaseSupport.ts";
import { PromoteReleaseThinkHandler } from "../src/handler/implement/PromoteReleaseThinkHandler.ts";
import { RevisePrApplySupport } from "../src/handler/implement/RevisePrApplySupport.ts";
import { RevisePrHandler } from "../src/handler/implement/RevisePrHandler.ts";
import { RevisePrThinkHandler } from "../src/handler/implement/RevisePrThinkHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { DiscoveryLogic } from "../src/logic/implement/DiscoveryLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { ExecutionProfileLogic } from "../src/logic/implement/ExecutionProfileLogic.ts";
import { FileBundleLogic } from "../src/logic/implement/FileBundleLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { PatchVerificationLogic } from "../src/logic/implement/PatchVerificationLogic.ts";
import { ProtectedPathLogic } from "../src/logic/implement/ProtectedPathLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../src/repository/interfaces/IOidcAuthProvider.ts";
import { GitPublisher } from "../src/workspace/implement/GitPublisher.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import { WorkspaceFileReader } from "../src/workspace/implement/WorkspaceFileReader.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { makeTestPatch, runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createDeployAndDiscoverContext,
  createImplementContext,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockOidcAuthProvider,
  createMockPullRequestPresenter,
  createPromoteReleaseContext,
} from "./helpers/mocks.ts";
import { runRevisePrFlow } from "./helpers/revisePrFlow.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

describe("Handler layer Part 3 (Implement / RevisePr / PromoteRelease / DeployAndDiscover)", () => {
  it("keeps src/handler/ free of concrete implement/* imports across layers", () => {
    const root = join(import.meta.dirname, "..", "src", "handler");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(root, sub))) {
        const src = readFileSync(join(root, sub, f), "utf8");
        assert.doesNotMatch(src, /from\s+["'][^"']*\/implement\//, f);
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(stages|policies|types)\//,
          f,
        );
      }
  });
  const runExecutionReleaseFlow = async () => {
    let nextJson: unknown = {},
      failRebase = false,
      phase = "";
    const labelSyncs: string[] = [],
      kanbanSyncPhases: string[] = [];
    const integrationPrTitles: string[] = [],
      closedIssues: number[] = [],
      agentPrompts: string[] = [],
      claudeCalls: Array<Parameters<IClaudeRepository["runJson"]>[0]> = [],
      replies: string[] = [];
    const mockClaude: IClaudeRepository = {
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
        claudeCalls.push(req);
        return nextJson as T;
      },
      runAgent: async (req) => {
        claudeCalls.push(req);
        agentPrompts.push(req.promptFileName?.getValue() ?? "");
      },
    };
    const mockIssue = createMockIssuePresenter({
      extractUncheckedChecklist: () => [
        {
          index: new CountVo(0),
          text: new TextVo("tests pass"),
          details: new TextVo(""),
        },
      ],
      formatProjectIntegrationPrLine: () => "",
      applyVerifiedChecklist: (md: string) => md.replace("[ ]", "[x]"),
      upsertPullRequestSection: (md: string, url: string) => `${url}\n${md}`,
      upsertChildPullRequestLink: (b: string) => b,
      linkChildPullRequestToParent: async () => {},
      upsertProjectIntegrationPrLine: (b: string) => `${b}\n統合 PR: #300`,
      postComment: async () => {},
      postWaitComment: async () => {},
      updateIssueBody: async () => {},
      closeIssue: async (_r: RepositorySlug, n: IssueNumber) => {
        closedIssues.push(n.getValue());
      },
      addLabels: async () => {},
      createIssue: async (_r: RepositorySlug, inp: { title: string }) => ({
        id: new CountVo(301),
        nodeId: new TextVo("N_301"),
        issueNumber: new IssueNumber(301),
        htmlUrl: new TextVo(`https://github.com/o/r/issues/301?${inp.title}`),
      }),
    });
    const mockPr = createMockPullRequestPresenter({
      pushBranch: () => {},
      requestReviewers: async () => {},
      setAutoReleaseGateLabel: async () => {},
      clearAutoReleaseGateLabels: async () => {},
      postComment: async () => {},
      addLabels: async () => {},
      listTags: async () => [],
      remoteBranchExists: async () => true,
      createRemoteBranchFromBase: async () => ({ created: false }),
      renderIssuePr: () => ({
        title: new TitleVo("feat: #163"),
        body: new BodyVo("Refs #163"),
      }),
      renderProjectIntegrationPr: (inp) => ({
        title: new TitleVo(
          `${inp.template?.titleTemplate?.getValue() ?? "default"}:#${inp.parentIssueNumber.getValue()}`,
        ),
        body: new BodyVo("Closes #152"),
      }),
      createOrUpdatePullRequest: async (
        _r: RepositorySlug,
        inp: { title: TitleVo | string },
      ) => {
        const titleStr =
          inp.title instanceof TitleVo ? inp.title.getValue() : inp.title;
        if (titleStr.includes("#152")) integrationPrTitles.push(titleStr);
        return {
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(300),
            htmlUrl: new TextVo("https://github.com/o/r/pull/300"),
          },
          conflictReason: null,
        };
      },
      replyToReviewComment: async (
        _r: RepositorySlug,
        _p: PullRequestNumber,
        _id: number,
        body: string,
      ) => {
        replies.push(body);
      },
      squashMerge: async () => {},
    });
    const mockShell = new ShellExecutor({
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
                ? "5\t1\tsrc/a.ts"
                : "a".repeat(40),
    });
    const c = new Container();
    for (const [t, impl] of [
      [DI_TYPES.BranchLogic, BranchLogic],
      [DI_TYPES.ConfigLogic, ConfigLogic],
      [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
      [DI_TYPES.ExecutionProfileLogic, ExecutionProfileLogic],
      [DI_TYPES.FileBundleLogic, FileBundleLogic],
      [DI_TYPES.WorkspaceFileReader, WorkspaceFileReader],
      [DI_TYPES.KanbanLogic, KanbanLogic],
      [DI_TYPES.RiskLogic, RiskLogic],
      [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
      [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
      [DI_TYPES.VersionLogic, VersionLogic],
      [DI_TYPES.DiscoveryLogic, DiscoveryLogic],
      [DI_TYPES.RevisionLogic, RevisionLogic],
      [DI_TYPES.ReleasePromotionLogic, ReleasePromotionLogic],
      [DI_TYPES.ProtectedPathLogic, ProtectedPathLogic],
      [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
      [DI_TYPES.DecompositionLogic, DecompositionLogic],
      [DI_TYPES.SyncLogic, SyncLogic],
      [DI_TYPES.ParentAggregationLogic, ParentAggregationLogic],
      [DI_TYPES.PatchVerificationLogic, PatchVerificationLogic],
      [DI_TYPES.AdvanceParentProjectHandler, AdvanceParentProjectHandler],
      [DI_TYPES.ImplementThinkHandler, ImplementThinkHandler],
      [DI_TYPES.ImplementApplySupport, ImplementApplySupport],
      [DI_TYPES.ImplementApplyHandler, ImplementApplyHandler],
      [DI_TYPES.ImplementHandler, ImplementHandler],
      [DI_TYPES.RevisePrThinkHandler, RevisePrThinkHandler],
      [DI_TYPES.RevisePrApplySupport, RevisePrApplySupport],
      [DI_TYPES.RevisePrHandler, RevisePrHandler],
      [DI_TYPES.PromoteReleaseSupport, PromoteReleaseSupport],
      [DI_TYPES.PromoteReleaseEffects, PromoteReleaseEffects],
      [DI_TYPES.PromoteReleasePrepareHandler, PromoteReleasePrepareHandler],
      [DI_TYPES.PromoteReleaseThinkHandler, PromoteReleaseThinkHandler],
      [DI_TYPES.PromoteReleaseApplyHandler, PromoteReleaseApplyHandler],
      [DI_TYPES.PromoteReleaseHandler, PromoteReleaseHandler],
      [DI_TYPES.DeployAndDiscoverHandler, DeployAndDiscoverHandler],
    ] as const)
      c.bind(t)
        .to(impl as never)
        .inSingletonScope();
    c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue(
      mockClaude,
    );
    c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider).toConstantValue(
      createMockOidcAuthProvider({
        hasConfiguredAuth: () => true,
      }),
    );
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      createMockKanbanPresenter({
        async ensureLabel() {},
        async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
          labelSyncs.push(
            `${phase}:#${req.issueNumber.getValue()}:${req.status?.getValue() ?? "-"}`,
          );
        },
        async syncIssueKanban() {
          kanbanSyncPhases.push(phase);
          return { projectItemId: "PVTI_1" };
        },
      }),
    );
    c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(mockIssue);
    c.bind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(mockPr);
    c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(mockShell);
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
    c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
      new GitWorkspace(mockShell),
    );
    c.bind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue(
      new GitPublisher(mockShell),
    );
    const repo = new RepositorySlug("mamepon-developers/toheros");
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        issue: "feature/issue-{{ISSUE_NUMBER}}",
      },
      pullRequest: {
        projectIntegration: {
          titleTemplate: "CustomIntegrate {{ISSUE_NUMBER}}",
        },
      },
    });
    const parent: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(152),
      state: ItemStateVo.Open,
      title: new TextVo("Project"),
      body: new BodyVo("Overview"),
      labels: [new LabelName("status:taskgroup")],
      status: KanbanStatus.TaskGroup,
      impact: null,
      severity: null,
    };
    const child: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(163),
      state: ItemStateVo.Open,
      title: new TextVo("Part 3"),
      body: new BodyVo("- [ ] tests pass"),
      labels: [
        new LabelName("AI"),
        new LabelName("impact:medium"),
        new LabelName("severity:low"),
        new LabelName("status:release"),
      ],
      status: KanbanStatus.Ready,
      impact: RiskImpact.Medium,
      severity: RiskSeverity.Low,
    };
    const advCtx = {
      repository: repo,
      config,
      defaultBranch: new BranchName("develop"),
      hierarchy: {
        parent,
        subIssues: [child],
        integrationBranch: new BranchName("feature/base-issue-152"),
      },
    };
    phase = "implement";
    nextJson = { verified_indices: [0], unmet_required_indices: [] };
    const implRes = await runImplementFlow(
      c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
      createImplementContext({
        issue: child,
        config,
        defaultBranch: new BranchName("develop"),
        parentIssueNumber: new IssueNumber(152),
        parentLabels: ["status:taskgroup"],
        projectBranchExists: true,
      }),
    );
    assert.equal(
      implRes.success &&
        implRes.data?.outcome.getValue() === "implemented" &&
        implRes.data.baseBranch?.getValue() === "feature/base-issue-152",
      true,
    );
    const prCtx: PullRequestContextDto = {
      repository: repo,
      pullRequestNumber: new PullRequestNumber(187),
      linkedIssueNumber: new IssueNumber(163),
      headBranch: new BranchName("feature/issue-163"),
      baseBranch: new BranchName("feature/base-issue-152"),
      title: new TextVo("feat"),
      body: new BodyVo("Closes #163"),
      labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
    };
    nextJson = {
      summary: "Fixed types",
      replies: [{ comment_id: 10, reply: "Done" }],
    };
    phase = "revise";
    const revRes = await runRevisePrFlow(
      c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler),
      {
        pullRequest: prCtx,
        prState: ItemStateVo.Open,
        linkedIssue: { ...child, status: KanbanStatus.InReview },
        config,
        reviews: [
          {
            id: new CountVo(1),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("Fix type"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: ClientActorVo.fromPlain({ login: "alice" }),
          },
        ],
        inlineComments: [
          {
            id: new CountVo(10),
            pullRequestReviewId: null,
            inReplyToId: null,
            path: new TextVo("src/a.ts"),
            line: null,
            originalLine: null,
            diffHunk: null,
            body: new BodyVo("Nit"),
            authorAssociation: null,
            user: ClientActorVo.fromPlain({ login: "alice" }),
          },
        ],
      },
    );
    assert.equal(
      revRes.success &&
        revRes.data?.outcome.getValue() === "revised" &&
        replies[0] === "Done",
      true,
    );
    failRebase = true;
    phase = "promote";
    const promoRes = await runPromoteFlow(
      c.get<IPromoteReleaseHandler>(DI_TYPES.PromoteReleaseHandler),
      createPromoteReleaseContext({
        pullRequest: prCtx,
        prState: ItemStateVo.Open,
        linkedIssue: child,
        config,
        defaultBranch: new BranchName("develop"),
        mergeable: false,
        mergeableState: "dirty",
        readWorkspaceFile: () => "clean content",
        parentAdvanceContext: advCtx,
      }),
    );
    assert.equal(
      promoRes.success &&
        // 非 artifact 経路の Apply は拒否されるため、安全側（Wait 退避）で終了する。
        promoRes.data?.outcome.getValue() === "escalated_wait" &&
        !promoRes.data.rebased.getValue() &&
        !promoRes.data.advancedParent.getValue() &&
        agentPrompts.includes("conflict-resolver.md") &&
        !closedIssues.includes(163),
      true,
    );
    nextJson = { should_create: true, title: "refactor: next loop task" };
    phase = "deploy";
    const depRes = await c
      .get<IDeployAndDiscoverHandler>(DI_TYPES.DeployAndDiscoverHandler)
      .handle(
        createDeployAndDiscoverContext({
          repository: repo,
          config,
          releaseTargets: [
            { issueNumber: new IssueNumber(163), parentAdvanceContext: advCtx },
          ],
          openAiBacklogCount: 0,
          recentIssueTitles: ["Part 3"],
        }),
      );
    assert.equal(
      depRes.success &&
        depRes.data !== undefined &&
        depRes.data.parentIssueNumbers === undefined &&
        depRes.data.discoveredIssueNumber?.getValue() === 301,
      true,
    );
    // PromoteRelease / DeployAndDiscover は親統合をインプロセスで行わない（advance-parent ステージが担う）。
    assert.deepEqual(integrationPrTitles, []);
    const expectedRepoConfigJson = c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .buildPromptRepoConfigJson(config);
    return {
      labelSyncs,
      kanbanSyncPhases,
      claudeCalls,
      expectedRepoConfigJson,
      container: c,
      repo,
      child,
    };
  };
  it("executes Implement, RevisePr, PromoteRelease, and DeployAndDiscover consistently applying AdvanceParentProjectHandler", async () => {
    await runExecutionReleaseFlow();
  });
  it("updates kanban via syncIssueLabels only and never calls syncIssueKanban in Implement / RevisePr / PromoteRelease / DeployAndDiscover", async () => {
    const { labelSyncs, kanbanSyncPhases } = await runExecutionReleaseFlow();
    assert.deepEqual(kanbanSyncPhases, []);
    assert.deepEqual(labelSyncs, [
      "implement:#163:inprogress",
      "implement:#163:inreview",
      "revise:#163:inprogress",
      "revise:#163:inreview",
      "deploy:#163:release",
    ]);
  });

  it("passes role-specific default models (sonnet / haiku), efforts, and slim REPO_CONFIG_JSON across execution and release handlers (#377)", async () => {
    const { claudeCalls, expectedRepoConfigJson, container, repo, child } =
      await runExecutionReleaseFlow();

    assert.deepEqual(
      claudeCalls.map((r) => [
        r.promptFileName?.getValue(),
        r.model?.getValue(),
        r.effort?.getValue(),
      ]),
      [
        ["implementer.md", "sonnet", ""],
        ["acceptance-checker.md", "haiku", ""],
        ["pr-reviser.md", "sonnet", ""],
        ["revision-summarizer.md", "haiku", ""],
        ["conflict-resolver.md", "sonnet", ""],
        ["issue-discoverer.md", "haiku", ""],
      ],
    );

    const repoConfigPrompts = new Set([
      "implementer.md",
      "pr-reviser.md",
      "conflict-resolver.md",
      "issue-discoverer.md",
    ]);
    for (const call of claudeCalls) {
      const promptName = call.promptFileName?.getValue() ?? "";
      if (!repoConfigPrompts.has(promptName)) continue;
      const rawJson = String(
        call.variables?.get("REPO_CONFIG_JSON")?.getValue() ?? "",
      );
      assert.equal(rawJson, expectedRepoConfigJson, promptName);
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      for (const excluded of [
        "board",
        "anthropic",
        "branches",
        "pullRequest",
      ]) {
        assert.equal(excluded in parsed, false, `${promptName}:${excluded}`);
      }
    }

    // Verify ImplementHandler resume path passes revisionSummarizer model/effort and custom overrides
    const customConfig = container
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({
        anthropic: {
          models: {
            implementer: "opus",
            acceptanceChecker: "sonnet",
            revisionSummarizer: "sonnet",
          },
          efforts: {
            implementer: "high",
            revisionSummarizer: "low",
          },
        },
      });
    const beforeCount = claudeCalls.length;
    const impl = container.get<IImplementHandler>(DI_TYPES.ImplementHandler);
    await runImplementFlow(
      impl,
      createImplementContext({
        issue: child,
        config: customConfig,
        defaultBranch: new BranchName("develop"),
        detectReviewResume: async () => ({
          pullRequestNumber: new PullRequestNumber(199),
          targetReview: {
            id: new CountVo(9),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("Fix edge case"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: ClientActorVo.fromPlain({ login: "alice" }),
          },
          inlineComments: [],
          reviewFeedbackMarkdown: new TextVo("Fix edge case"),
          iteration: new CountVo(1),
        }),
      }),
    );
    assert.deepEqual(
      claudeCalls
        .slice(beforeCount)
        .map((r) => [
          r.promptFileName?.getValue(),
          r.model?.getValue(),
          r.effort?.getValue(),
        ]),
      [
        ["implementer.md", "opus", "high"],
        ["acceptance-checker.md", "sonnet", ""],
        ["revision-summarizer.md", "sonnet", "low"],
      ],
    );
    assert.equal(repo.getValue(), "mamepon-developers/toheros");
  });
});
