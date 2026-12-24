import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HUMAN_DECISION_COMMENT_MARKER,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_HUMAN_DECISION_REQUIRED,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../core/entities/constants/index.ts";
import {
  type IssueContextDto,
  type KanbanLabelSyncRequestDto,
  parseDecisionItems,
} from "../core/entities/dto/index.ts";
import {
  type IGitHubHttpClient,
  type IShellExecutor,
  ShellExecutor,
  toLabelNameList,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  BranchPatternVo,
  CommitSha,
  CountVo,
  FlagVo,
  HeadCiStateVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TagBranchPatternVo,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildDecideContainer, createContainer } from "../src/di.config.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IImplementDecideHandler } from "../src/handler/interfaces/IImplementDecideHandler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { ISyncKanbanHandler } from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IReleasePromotionLogic } from "../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import {
  createDeployAndDiscoverContext,
  createImplementContext,
  createMockGitWorkspace,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
  createPromoteReleaseContext,
  createSyncKanbanContext,
} from "./helpers/mocks.ts";

describe("Unified 9 Workflow Policies Verification", () => {
  const repo = new RepositorySlug("mamepon-developers/toheros");
  const defaultBranch = new BranchName("develop");

  const newTestContainer = () => {
    const c = createContainer({ GITHUB_TOKEN: "test-token" });
    c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
    );
    c.rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient).toConstantValue({
      request: async () => ({ status: 200, headers: new Headers(), data: {} }),
    } as unknown as IGitHubHttpClient);
    return c;
  };

  const makeIssue = (
    num: number,
    labels: readonly string[],
    body = "",
    status: KanbanStatus | null = null,
  ): IssueContextDto => ({
    repository: repo,
    issueNumber: new IssueNumber(num),
    state: ItemStateVo.Open,
    title: new TextVo(`Issue #${num}`),
    body: new BodyVo(body),
    labels: labels.map((l) => new LabelName(l)),
    status,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  });

  it("Policy 1 & 2: SyncKanbanHandler auto-creates projectBase on human TaskGroup (no AI label) and missing projectBase + tag branch on Ready", async () => {
    const c = newTestContainer();
    const createdBranches: Array<{ branch: string; base: string }> = [];
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue({
      createRemoteBranchFromBase: async (
        _r: RepositorySlug,
        branch: BranchName,
        base: BranchName,
      ) => {
        createdBranches.push({
          branch: branch.getValue(),
          base: base.getValue(),
        });
        return { created: true };
      },
      listTags: async () => ["v1.2.3"],
      remoteBranchExists: async () => false,
    } as unknown as IPullRequestPresenter);
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      syncIssueLabels: async () => {},
      syncIssueKanban: async () => ({ projectItemId: "P1" }),
    } as unknown as IKanbanPresenter);

    const handler = c.get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler);
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });

    // 1) AI ラベル無しの人間グループ化 (status:taskgroup) で feature/base-issue-100 を自動作成
    const groupRes = await handler.handle(
      createSyncKanbanContext({
        issue: makeIssue(100, ["status:taskgroup"], "", KanbanStatus.TaskGroup),
        config,
        eventAction: "labeled",
        triggerLabel: "status:taskgroup",
        defaultBranch,
      }),
    );
    assert.equal(groupRes.success, true);
    assert.deepEqual(createdBranches, [
      { branch: "feature/base-issue-100", base: "develop" },
    ]);

    // 2) AI ラベル無しの子 Issue が status:ready へ遷移した際、未作成の親統合ブランチ + tag ブランチを自動作成
    createdBranches.length = 0;
    const parent = makeIssue(
      100,
      ["status:taskgroup", "version:minor"],
      "",
      KanbanStatus.TaskGroup,
    );
    const childReady = makeIssue(101, ["status:ready"], "", KanbanStatus.Ready);
    const readyRes = await handler.handle(
      createSyncKanbanContext({
        issue: childReady,
        config,
        eventAction: "labeled",
        triggerLabel: "status:ready",
        hasParent: true,
        defaultBranch,
        parentAdvanceContext: {
          repository: repo,
          defaultBranch,
          config,
          hierarchy: {
            parent,
            subIssues: [childReady],
            integrationBranch: new BranchName("feature/base-issue-100"),
          },
          existingIntegrationPrNumber: null,
        },
      }),
    );
    assert.equal(readyRes.success, true);
    assert.deepEqual(createdBranches, [
      { branch: "feature/base-issue-100", base: "develop" },
      { branch: "feature/tag-1.3.0", base: "develop" },
    ]);

    // 3) AI ラベル無しの単体 Issue が status:ready + version:patch で feature/tag-1.2.4 を自動作成
    createdBranches.length = 0;
    await handler.handle(
      createSyncKanbanContext({
        issue: makeIssue(
          102,
          ["status:ready", "version:patch"],
          "",
          KanbanStatus.Ready,
        ),
        config,
        eventAction: "labeled",
        triggerLabel: "status:ready",
        defaultBranch,
      }),
    );
    assert.deepEqual(createdBranches, [
      { branch: "feature/tag-1.2.4", base: "develop" },
    ]);
  });

  it("Policy 1 & 2: ImplementHandler.prepare auto-creates missing parent projectBase and tag branch at child implementation start", async () => {
    const c = newTestContainer();
    const createdBranches: string[] = [];
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(
      createMockPullRequestPresenter({
        createRemoteBranchFromBase: async (
          _r: RepositorySlug,
          b: BranchName,
        ) => {
          createdBranches.push(b.getValue());
          return { created: true };
        },
        listTags: async () => ["v2.0.0"],
        remoteBranchExists: async () => false,
      }),
    );
    c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
      createMockGitWorkspace({
        remoteBranchSha: () => null,
        checkoutCommit: () => {},
        fetchBase: () => {},
        checkoutBranch: () => {},
        headSha: () => CommitSha.of("a".repeat(40)),
      }),
    );

    const impl = c.get<IImplementHandler>(DI_TYPES.ImplementHandler);
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });
    const prep = await impl.prepare(
      createImplementContext({
        issue: makeIssue(
          201,
          ["AI", "status:ready", "impact:low", "severity:low"],
          "- [ ] ok",
          KanbanStatus.Ready,
        ),
        config,
        defaultBranch,
        parentIssueNumber: new IssueNumber(200),
        parentLabels: ["status:taskgroup", "version:major"],
        projectBranchExists: false,
      }),
    );
    assert.ok(prep.success && prep.data);
    assert.equal(prep.data.outcome.getValue(), "ready");
    assert.equal(prep.data.baseBranch?.getValue(), "feature/base-issue-200");
    assert.equal(prep.data.isProjectBranch.getValue(), true);
    assert.deepEqual(createdBranches, [
      "feature/base-issue-200",
      "feature/tag-3.0.0",
    ]);
  });

  it("Policy 3: evaluateReleasePromotion requires AI label even for parent integration PRs, and AdvanceParentProjectHandler carries AI label iff parent has AI", async () => {
    const c = newTestContainer();
    const releasePromotionLogic = c.get<IReleasePromotionLogic>(
      DI_TYPES.ReleasePromotionLogic,
    );

    const noAiIntegration = releasePromotionLogic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(300),
      prState: ItemStateVo.Open,
      prLabels: toLabelNameList([LABEL_AUTO_RELEASE_ELIGIBLE]),
      linkedIssueLabels: toLabelNameList(["status:taskgroup"]),
      isProjectIntegrationPr: new FlagVo(true),
      headCiState: HeadCiStateVo.Succeeded,
      headBranch: new BranchName("feature/base-issue-300"),
      tagPattern: new TagBranchPatternVo("feature/tag-{{VERSION}}"),
    });
    assert.equal(noAiIntegration.shouldPromote.getValue(), false);

    const aiIntegration = releasePromotionLogic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(300),
      prState: ItemStateVo.Open,
      prLabels: toLabelNameList(["AI", LABEL_AUTO_RELEASE_ELIGIBLE]),
      linkedIssueLabels: toLabelNameList(["status:taskgroup"]),
      isProjectIntegrationPr: new FlagVo(true),
      headCiState: HeadCiStateVo.Succeeded,
      headBranch: new BranchName("feature/base-issue-300"),
      tagPattern: new TagBranchPatternVo("feature/tag-{{VERSION}}"),
    });
    assert.equal(aiIntegration.shouldPromote.getValue(), true);

    const addedPrLabels: Array<{
      pr: number;
      labels: readonly (LabelName | string)[];
    }> = [];
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
      createMockIssuePresenter({
        formatProjectIntegrationPrLine: () => "",
        upsertProjectIntegrationPrLine: (b: string) => b,
        updateIssueBody: async () => {},
        postComment: async () => {},
        closeIssue: async () => {},
      }),
    );
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(
      createMockPullRequestPresenter({
        createRemoteBranchFromBase: async () => ({ created: true }),
        listTags: async () => ["v1.0.0"],
        remoteBranchExists: async () => false,
        renderProjectIntegrationPr: () => ({
          title: new TitleVo("Integration PR"),
          body: new BodyVo("Body"),
        }),
        createOrUpdatePullRequest: async () => ({
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(901),
            htmlUrl: new TextVo("https://github.com/o/r/pull/901"),
          },
          conflictReason: null,
        }),
        addLabels: async (
          _r: RepositorySlug,
          pr: PullRequestNumber,
          ls: readonly (LabelName | string)[],
        ) => {
          addedPrLabels.push({ pr: pr.getValue(), labels: ls });
        },
        syncVersionLabel: async () => {},
        requestReviewers: async () => {},
      }),
    );
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      createMockKanbanPresenter({
        syncIssueLabels: async () => {},
      }),
    );

    const adv = c.get<IAdvanceParentProjectHandler>(
      DI_TYPES.AdvanceParentProjectHandler,
    );
    const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });
    const subDone = {
      ...makeIssue(301, ["status:release"], "", KanbanStatus.Release),
      state: ItemStateVo.Closed,
    };

    // 親に AI ラベルがある場合は統合 PR に AI ラベルを引き継ぐ
    await adv.handle({
      repository: repo,
      defaultBranch,
      config: cfg,
      hierarchy: {
        parent: makeIssue(
          300,
          ["AI", "status:taskgroup"],
          "",
          KanbanStatus.TaskGroup,
        ),
        subIssues: [subDone],
        integrationBranch: new BranchName("feature/base-issue-300"),
      },
    });
    assert.deepEqual(
      addedPrLabels.map((e) => ({
        pr: e.pr,
        labels: e.labels.map((l) => (typeof l === "string" ? l : l.getValue())),
      })),
      [{ pr: 901, labels: ["AI"] }],
    );

    // 親に AI ラベルが無い場合は統合 PR に AI ラベルを付与しない
    addedPrLabels.length = 0;
    await adv.handle({
      repository: repo,
      defaultBranch,
      config: cfg,
      hierarchy: {
        parent: makeIssue(
          302,
          ["status:taskgroup"],
          "",
          KanbanStatus.TaskGroup,
        ),
        subIssues: [subDone],
        integrationBranch: new BranchName("feature/base-issue-302"),
      },
    });
    assert.deepEqual(addedPrLabels, []);
  });

  it("Policy 4 & 5: Human manual merge (Closed + prMerged=true) immediately closes child, standalone, and parent Issues and updates RC PR without Closes #<parent>", async () => {
    const c = newTestContainer();
    const closedIssues: number[] = [];
    const syncedStatuses: Array<{ issue: number; status?: string }> = [];
    const rcCalls: Array<{
      head: string;
      closes?: readonly number[];
    }> = [];

    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
      closeIssue: async (_r: RepositorySlug, n: IssueNumber) => {
        closedIssues.push(n.getValue());
      },
      postComment: async () => {},
      postWaitComment: async () => {},
    } as unknown as IIssuePresenter);
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue({
      createOrUpdateReleaseCandidatePr: async (
        _r: RepositorySlug,
        inp: Parameters<
          IPullRequestPresenter["createOrUpdateReleaseCandidatePr"]
        >[1],
      ) => {
        rcCalls.push({
          head: inp.headBranch.getValue(),
          closes: inp.closesIssueNumbers,
        });
        return {
          pullRequestNumber: new PullRequestNumber(999),
          htmlUrl: new TextVo("https://github.com/o/r/pull/999"),
        };
      },
    } as unknown as IPullRequestPresenter);
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
        syncedStatuses.push({
          issue: req.issueNumber.getValue(),
          status: req.status?.getValue(),
        });
      },
    } as unknown as IKanbanPresenter);

    const handler = c.get<IPromoteReleaseHandler>(
      DI_TYPES.PromoteReleaseHandler,
    );
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });

    // (a) 子 PR の人間手動マージ (feature/child-issue-401 -> feature/base-issue-400)
    const childCtx = createPromoteReleaseContext({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(501),
        linkedIssueNumber: new IssueNumber(401),
        headBranch: new BranchName("feature/child-issue-401"),
        baseBranch: new BranchName("feature/base-issue-400"),
        title: new TextVo("Child PR"),
        body: new BodyVo("Refs #401"),
        labels: [],
      },
      prState: ItemStateVo.Closed,
      prMerged: true,
      linkedIssue: makeIssue(
        401,
        ["status:inreview"],
        "",
        KanbanStatus.InReview,
      ),
      config,
      defaultBranch,
    });
    const childPrep = await handler.prepare(childCtx);
    assert.ok(childPrep.success && childPrep.data);
    assert.equal(
      childPrep.data.outcome.equals(PromoteReleasePrepareOutcomeVo.ReadyDirect),
      true,
    );
    const childApply = await handler.apply(childCtx, childPrep.data, null);
    assert.ok(childApply.success && childApply.data);
    assert.equal(childApply.data.explicitlyClosedIssue.getValue(), true);
    assert.equal(childApply.data.parentIssueNumber?.getValue(), 401);

    // (b) 単体 PR の人間手動マージ (feature/issue-402 -> feature/tag-1.1.0)
    const singleCtx = createPromoteReleaseContext({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(502),
        linkedIssueNumber: new IssueNumber(402),
        headBranch: new BranchName("feature/issue-402"),
        baseBranch: new BranchName("feature/tag-1.1.0"),
        title: new TextVo("Single PR"),
        body: new BodyVo("Refs #402"),
        labels: [],
      },
      prState: ItemStateVo.Closed,
      prMerged: true,
      linkedIssue: makeIssue(
        402,
        ["status:inreview"],
        "",
        KanbanStatus.InReview,
      ),
      config,
      defaultBranch,
    });
    const singlePrep = await handler.prepare(singleCtx);
    assert.ok(singlePrep.success && singlePrep.data);
    const singleApply = await handler.apply(singleCtx, singlePrep.data, null);
    assert.ok(singleApply.success && singleApply.data);
    assert.equal(singleApply.data.explicitlyClosedIssue.getValue(), true);

    // (c) 親統合 PR の人間手動マージ (feature/base-issue-400 -> feature/tag-1.1.0)
    const parentCtx = createPromoteReleaseContext({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(503),
        linkedIssueNumber: new IssueNumber(400),
        headBranch: new BranchName("feature/base-issue-400"),
        baseBranch: new BranchName("feature/tag-1.1.0"),
        title: new TextVo("Parent Integration PR"),
        body: new BodyVo("Closes #400"),
        labels: [],
      },
      prState: ItemStateVo.Closed,
      prMerged: true,
      linkedIssue: makeIssue(
        400,
        ["status:taskgroup"],
        "",
        KanbanStatus.TaskGroup,
      ),
      config,
      defaultBranch,
    });
    const parentPrep = await handler.prepare(parentCtx);
    assert.ok(parentPrep.success && parentPrep.data);
    const parentApply = await handler.apply(parentCtx, parentPrep.data, null);
    assert.ok(parentApply.success && parentApply.data);
    assert.equal(parentApply.data.explicitlyClosedIssue.getValue(), true);
    assert.equal(parentApply.data.parentIssueNumber, null);

    assert.deepEqual(closedIssues, [401, 402, 400]);
    assert.deepEqual(syncedStatuses, [
      { issue: 401, status: "release" },
      { issue: 402, status: "release" },
      { issue: 400, status: "done" },
    ]);
    assert.equal(rcCalls.length, 2);
    assert.equal(rcCalls[1]?.closes, undefined);
  });

  it("Policy 6: SyncKanbanHandler records manual human PR creation under a single unified ## Pull Request section on child and parent Issues", async () => {
    const c = newTestContainer();
    const updatedBodies = new Map<number, string>();
    let parentBody = "## Overview\nParent project spec";

    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      getIssue: async () => ({
        id: new CountVo(1),
        nodeId: new TextVo("N_600"),
        issueNumber: new IssueNumber(600),
        title: new TextVo("Parent #600"),
        body: new BodyVo(parentBody),
        state: ItemStateVo.Open,
        htmlUrl: new TextVo("https://github.com/o/r/issues/600"),
        labels: [],
      }),
      updateBody: async (_s: unknown, n: IssueNumber, body: string) => {
        updatedBodies.set(n.getValue(), body);
        if (n.getValue() === 600) parentBody = body;
      },
    } as unknown as IClientIssueApi);
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      syncIssueLabels: async () => {},
      syncIssueKanban: async () => ({ projectItemId: "P1" }),
    } as unknown as IKanbanPresenter);

    const handler = c.get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler);
    const config = c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({});
    const parent = makeIssue(
      600,
      ["status:taskgroup"],
      parentBody,
      KanbanStatus.TaskGroup,
    );
    const child = makeIssue(
      601,
      ["status:inprogress"],
      "## Child Task",
      KanbanStatus.InProgress,
    );

    // 親に子 PR を手動作成時に記録
    await handler.handle(
      createSyncKanbanContext({
        issue: child,
        config,
        eventAction: "opened",
        hasParent: true,
        parentAdvanceContext: {
          repository: repo,
          defaultBranch,
          config,
          hierarchy: {
            parent,
            subIssues: [child],
            integrationBranch: new BranchName("feature/base-issue-600"),
          },
          existingIntegrationPrNumber: null,
        },
        pullRequestLink: {
          pullRequestNumber: new PullRequestNumber(701),
          htmlUrl: "https://github.com/o/r/pull/701",
          title: "feat: manual child PR",
          headBranch: new BranchName("feature/child-issue-601"),
        },
      }),
    );

    // さらに親統合 PR が作成された場合も単一の ## Pull Request セクション内に集約される
    await handler.handle(
      createSyncKanbanContext({
        issue: makeIssue(
          600,
          ["status:taskgroup"],
          parentBody,
          KanbanStatus.TaskGroup,
        ),
        config,
        eventAction: "opened",
        pullRequestLink: {
          pullRequestNumber: new PullRequestNumber(702),
          htmlUrl: "https://github.com/o/r/pull/702",
          title: "feat: parent integration PR",
          headBranch: new BranchName("feature/base-issue-600"),
          isProjectIntegrationPr: true,
        },
      }),
    );

    const childUpdated = updatedBodies.get(601) ?? "";
    assert.ok(childUpdated.includes(UNIFIED_PR_SECTION_START_MARKER));
    assert.ok(childUpdated.includes(UNIFIED_PR_SECTION_END_MARKER));
    assert.equal((childUpdated.match(/^## Pull Request$/gm) ?? []).length, 1);

    const parentUpdated = updatedBodies.get(600) ?? "";
    assert.equal((parentUpdated.match(/^## Pull Request$/gm) ?? []).length, 1);
    assert.match(parentUpdated, /#702/);
    assert.match(parentUpdated, /#601[\s\S]*#701/);
  });

  it("Policy 7 & 8: Unified human-decision comment renders structured options + recommendation, strips AI + attaches human-decision-required, and extracts human answers on resume", async () => {
    const c = newTestContainer();
    const postedComments: string[] = [];
    const addedLabels: string[] = [];
    const removedLabels: string[] = [];

    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      createComment: async (_s: unknown, _n: IssueNumber, b: string) => {
        postedComments.push(b);
      },
    } as unknown as IClientIssueApi);
    c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue({
      ensureLabel: async () => {},
      listLabels: async () => [
        new LabelName("AI"),
        new LabelName("status:wait"),
      ],
      addLabels: async (
        _s: unknown,
        _n: IssueNumber,
        ls: readonly string[],
      ) => {
        addedLabels.push(...ls);
      },
      removeLabel: async (_s: unknown, _n: IssueNumber, l: string) => {
        removedLabels.push(l);
      },
    } as unknown as IClientLabelApi);

    const presenter = c.get<IIssuePresenter>(DI_TYPES.IssuePresenter);

    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      runJson: async () => ({
        can_implement: false,
        should_wait: true,
        touches_protected_paths: false,
        estimated_impact: "Low",
        estimated_severity: "Low",
        candidate_paths: ["src/auth.ts"],
        reason: "認証トークンの失効方針を選択してください",
        decision_items: [
          {
            category: "design_choice",
            question: "リフレッシュトークンのローテーション方式",
            options: [
              {
                label: "即時ローテーション",
                description: "使用ごとに旧トークンを即時無効化",
              },
              {
                label: "猶予期間付きローテーション",
                description: "30秒の並列猶予を許容",
              },
            ],
            recommendation: 1,
            recommendation_reason: "並列リクエスト時の誤ログアウトを防げるため",
          },
        ],
      }),
    } as unknown as IClaudeRepository);
    c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
      captureTreeListing: () => "src/auth.ts",
    } as unknown as IGitWorkspace);

    const decideHandler = c.get<IImplementDecideHandler>(
      DI_TYPES.ImplementDecideHandler,
    );
    const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      guardrails: { decision: { enabled: true } },
    });
    const decided = await decideHandler.decide({
      issue: makeIssue(
        801,
        ["AI", "status:ready", "impact:low", "severity:low"],
        "Spec",
        KanbanStatus.Ready,
      ),
      config: cfg,
      defaultBranch,
    });
    assert.ok(decided.success && decided.data);
    assert.equal(decided.data.outcome, "wait");
    const payload = JSON.parse(decided.data.resultJson);
    assert.equal(payload.decisionItems?.length, 1);

    await presenter.postWaitComment(
      repo,
      new IssueNumber(801),
      payload.decision.reason,
      "ja",
      payload.waitReason,
      cfg.aiLabel,
      undefined,
      {
        decisionItems: parseDecisionItems(payload.decisionItems),
      },
    );

    assert.equal(postedComments.length, 1);
    assert.ok(postedComments[0]?.includes(HUMAN_DECISION_COMMENT_MARKER));
    assert.match(postedComments[0] ?? "", /⏸️ \*\*/);
    assert.match(postedComments[0] ?? "", /✅ 推奨/);
    assert.deepEqual(addedLabels, [LABEL_HUMAN_DECISION_REQUIRED]);
    assert.deepEqual(removedLabels, ["AI"]);

    // 再開時: KanbanLogic.extractHumanAnswersSinceLastWait が統一マーカー直後の人間回答を正確に抽出する
    const kanbanLogic = c.get<IKanbanLogic>(DI_TYPES.KanbanLogic);
    const answers = kanbanLogic.extractHumanAnswersSinceLastWait([
      {
        body: new BodyVo(postedComments[0] ?? ""),
        createdAt: new TextVo("2026-12-22T10:00:00Z"),
        user: {
          login: new TextVo("github-actions[bot]"),
          type: new TextVo("Bot"),
        } as never,
      },
      {
        body: new BodyVo("D1 は推奨案 B で進めてください。"),
        createdAt: new TextVo("2026-12-22T10:05:00Z"),
        authorAssociation: new AuthorAssociationVo("MEMBER"),
        user: {
          login: new TextVo("alice"),
          type: new TextVo("User"),
        } as never,
      },
    ]);
    assert.equal(answers.hasWaitComment, true);
    assert.equal(answers.answers.length, 1);
    assert.match(
      answers.answers[0]?.body ?? "",
      /D1 は推奨案 B で進めてください。/,
    );
  });

  it("Policy 9: classifyLoopMergeTrigger matches the 3 merge triggers only, and DeployAndDiscoverHandler creates 0 or 1 Issue via Haiku judgment", async () => {
    const c = newTestContainer();
    const releasePromotionLogic = c.get<IReleasePromotionLogic>(
      DI_TYPES.ReleasePromotionLogic,
    );
    const projectBase = new BranchPatternVo(
      "feature/base-issue-{{ISSUE_NUMBER}}",
    );
    const tagPattern = new TagBranchPatternVo("feature/tag-{{VERSION}}");

    assert.equal(
      releasePromotionLogic.classifyLoopMergeTrigger({
        headBranch: new BranchName("feature/child-issue-12"),
        baseBranch: new BranchName("feature/base-issue-10"),
        projectBasePattern: projectBase,
        tagPattern,
      }),
      "child_to_project_base",
    );
    assert.equal(
      releasePromotionLogic.classifyLoopMergeTrigger({
        headBranch: new BranchName("feature/issue-15"),
        baseBranch: new BranchName("feature/tag-1.4.0"),
        projectBasePattern: projectBase,
        tagPattern,
      }),
      "single_to_tag",
    );
    assert.equal(
      releasePromotionLogic.classifyLoopMergeTrigger({
        headBranch: new BranchName("feature/base-issue-10"),
        baseBranch: new BranchName("feature/tag-1.4.0"),
        projectBasePattern: projectBase,
        tagPattern,
      }),
      "project_to_tag",
    );
    // tag -> develop の RC PR マージはトリガー外
    assert.equal(
      releasePromotionLogic.classifyLoopMergeTrigger({
        headBranch: new BranchName("feature/tag-1.4.0"),
        baseBranch: new BranchName("develop"),
        projectBasePattern: projectBase,
        tagPattern,
      }),
      null,
    );

    const modelsUsed: string[] = [];
    const createdIssues: string[] = [];
    let nextClaudeJson: unknown = {
      should_create: false,
      reason: "既存のテストで十分カバーされているため起票不要",
    };

    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      runJson: async (req: { model?: TextVo }) => {
        modelsUsed.push(req.model?.getValue() ?? "");
        return nextClaudeJson;
      },
    } as unknown as IClaudeRepository);
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
      createIssue: async (_r: RepositorySlug, inp: { title: string }) => {
        createdIssues.push(inp.title);
        return {
          id: new CountVo(1),
          nodeId: new TextVo("N_950"),
          issueNumber: new IssueNumber(950),
          htmlUrl: new TextVo("https://github.com/o/r/issues/950"),
          title: inp.title,
        };
      },
      postComment: async () => {},
      postWaitComment: async () => {},
    } as unknown as IIssuePresenter);
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
      syncIssueLabels: async () => {},
    } as unknown as IKanbanPresenter);
    c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
    );

    const discoverHandler = c.get<IDeployAndDiscoverHandler>(
      DI_TYPES.DeployAndDiscoverHandler,
    );
    const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });

    // 0 件: Haiku が should_create: false と判定した場合は Issue を作成しない
    const resZero = await discoverHandler.handle(
      createDeployAndDiscoverContext({
        repository: repo,
        config: cfg,
        discoverOnly: true,
        releaseTargets: [],
        openAiBacklogCount: 0,
        recentIssueTitles: [],
        mergeTriggerMatched: true,
        mergeTriggerKind: "child_to_project_base",
        mergedPrSummary:
          "PR #501: Child task merged into feature/base-issue-400",
      }),
    );
    assert.ok(resZero.success && resZero.data);
    assert.equal(resZero.data.discoveredIssueNumber, null);
    assert.equal(createdIssues.length, 0);
    assert.equal(modelsUsed[0], "haiku");

    // 1 件: Haiku が should_create: true と判定した場合は 1 件のみ Backlog Issue を起票する
    nextClaudeJson = {
      should_create: true,
      reason: "統合ブランチ境界での異常系テストが未整備のため",
      title: "test: add integration branch edge-case coverage",
    };
    const resOne = await discoverHandler.handle(
      createDeployAndDiscoverContext({
        repository: repo,
        config: cfg,
        discoverOnly: true,
        releaseTargets: [],
        openAiBacklogCount: 0,
        recentIssueTitles: [],
        mergeTriggerMatched: true,
        mergeTriggerKind: "project_to_tag",
        mergedPrSummary:
          "PR #503: Parent integration merged into feature/tag-1.4.0",
      }),
    );
    assert.ok(resOne.success && resOne.data);
    assert.equal(resOne.data.discoveredIssueNumber?.getValue(), 950);
    assert.deepEqual(createdIssues, [
      "test: add integration branch edge-case coverage",
    ]);
  });
});
