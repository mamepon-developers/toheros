import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  type ImplementPrepareDto,
  type ImplementThinkOutputDto,
  type IssueContextDto,
  type PatchArtifactDto,
  THINK_RESULT_SCHEMA_VERSION,
} from "../core/entities/dto/index.ts";
import { AppError, ErrorCode, ok } from "../core/entities/errors/index.ts";
import { Logger, ShellExecutor } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  FlagVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  ThinkResultStatusVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { GitHubActionsRunContext } from "../src/client/implement/GitHubActionsRunContext.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import { ImplementApplyHandler } from "../src/handler/implement/ImplementApplyHandler.ts";
import { TokenScopeHandler } from "../src/handler/implement/TokenScopeHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { DiscoveryLogic } from "../src/logic/implement/DiscoveryLogic.ts";
import { HierarchyTermLogic } from "../src/logic/implement/HierarchyTermLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { ProtectedPathLogic } from "../src/logic/implement/ProtectedPathLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { TokenScopeLogic } from "../src/logic/implement/TokenScopeLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IParentAggregationLogic } from "../src/logic/interfaces/IParentAggregationLogic.ts";
import type { IPatchVerificationLogic } from "../src/logic/interfaces/IPatchVerificationLogic.ts";
import type { ISyncLogic } from "../src/logic/interfaces/ISyncLogic.ts";
import { ActionOutputPresenter } from "../src/presenter/implement/ActionOutputPresenter.ts";
import { TokenScopeContextLoader } from "../src/router/implement/stages/TokenScopeContextLoader.ts";
import {
  createDeployAndDiscoverContext,
  createImplementContext,
  createMockActionOutputPresenter,
  createMockClaudeRepository,
  createMockClientPullRequestApi,
  createMockClientRunContext,
  createMockCrossRepoDispatchPresenter,
  createMockGitPublisher,
  createMockGitWorkspace,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPatchVerificationLogic,
  createMockPullRequestPresenter,
  createStrictMock,
} from "./helpers/mocks.ts";

const REPO = new RepositorySlug("mamepon-developers/toheros");
const BASE_SHA = CommitSha.of("a".repeat(40));
const COMMIT_SHA = CommitSha.of("b".repeat(40));

describe("Issue #1362: interface 必須化・fail-open 解消・Nullable 分岐・モック工場の単体テスト", () => {
  it("IPatchVerificationLogic の実装に isExecutionDefinitionPath または detectAddedLineSecrets が欠けると型チェックが失敗する", () => {
    // @ts-expect-error isExecutionDefinitionPath が欠落している場合はコンパイルエラーになること
    const missingExecPath: IPatchVerificationLogic = {
      extractPaths: () => [],
      detectAddedLineSecrets: () => [],
      verify: () => {
        throw new Error("not used");
      },
    };
    // @ts-expect-error detectAddedLineSecrets が欠落している場合はコンパイルエラーになること
    const missingSecretDetect: IPatchVerificationLogic = {
      extractPaths: () => [],
      isExecutionDefinitionPath: () => true,
      verify: () => {
        throw new Error("not used");
      },
    };
    assert.ok(missingExecPath && missingSecretDetect);
  });

  it("ImplementApplyHandler の最終確認に isExecutionDefinitionPath への ?. と Boolean(...) がなく、AdvanceParentProjectHandler の isSyncParentIssue も通常呼び出しである", () => {
    const repoRoot = resolve(import.meta.dirname, "..");
    const implApplySrc = readFileSync(
      join(repoRoot, "src/handler/implement/ImplementApplyHandler.ts"),
      "utf8",
    );
    assert.doesNotMatch(implApplySrc, /isExecutionDefinitionPath\?\./);
    assert.doesNotMatch(
      implApplySrc,
      /Boolean\(\s*this\.patchVerifier\.isExecutionDefinitionPath/,
    );
    assert.match(
      implApplySrc,
      /this\.patchVerifier\.isExecutionDefinitionPath\(p\)/,
    );

    const advParentSrc = readFileSync(
      join(repoRoot, "src/handler/implement/AdvanceParentProjectHandler.ts"),
      "utf8",
    );
    assert.doesNotMatch(advParentSrc, /isSyncParentIssue\?\./);
    assert.match(advParentSrc, /this\.syncLogic\.isSyncParentIssue\(\{/);
  });

  it("検証済みの保護パスで isExecutionDefinitionPath が true の場合、push 直前の最終確認で拒否され push されない", async () => {
    const kanbanLogic = new KanbanLogic();
    const riskLogic = new RiskLogic(kanbanLogic);
    const protectedPathLogic = new ProtectedPathLogic(new DiffGuardrailLogic());
    const revisionLogic = new RevisionLogic(riskLogic, kanbanLogic);
    const configLogic = new ConfigLogic(new BranchLogic());
    const config = configLogic.normalizeConfig({
      guardrails: { protectedGlobs: [".github/**"] },
    });
    const protectedPath = ".github/toheros.config.json";
    let pushCalled = false;
    const waitComments: string[] = [];

    const artifact: PatchArtifactDto = {
      baseSha: BASE_SHA,
      patch: new TextVo(
        "diff --git a/.github/toheros.config.json b/.github/toheros.config.json\n",
      ),
      changedFiles: [new TextVo(protectedPath)],
      modeChanges: [],
    };
    const thinkResult = {
      schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
      status: ThinkResultStatusVo.Success,
      qualityGates: [],
      acceptanceCriteria: [],
    };
    const thought: ImplementThinkOutputDto = {
      artifact,
      thinkResult,
      resultJson: new TextVo("{}"),
    };

    const handler = new ImplementApplyHandler(
      protectedPathLogic,
      revisionLogic,
      createMockPatchVerificationLogic({
        verify: () =>
          ok(ErrorCode.Success, {
            baseSha: BASE_SHA,
            changedFiles: [new TextVo(protectedPath)],
            totalLinesChanged: new CountVo(2),
            thinkResult,
            metaPathMatches: [
              {
                filePath: new TextVo(protectedPath),
                matchedGlobs: [new TextVo(".github/**")],
              },
            ],
            blockedExecutionPaths: [],
            secretFindings: [],
          }),
        isExecutionDefinitionPath: (filePath) => filePath === protectedPath,
      }),
      createMockIssuePresenter({
        applyVerifiedChecklist: (body) => body,
        postWaitComment: async (_repo, _num, reason) => {
          waitComments.push(reason);
        },
      }),
      createMockPullRequestPresenter({
        setAutoReleaseGateLabel: async () => {},
      }),
      createMockKanbanPresenter({
        syncIssueLabels: async () => {},
      }),
      createMockGitWorkspace({
        fetchBase: () => {},
        checkoutCommit: () => {},
        changedFiles: () => [protectedPath],
      }),
      createMockGitPublisher({
        applyVerified: () => COMMIT_SHA,
        push: () => {
          pushCalled = true;
        },
      }),
      new VersionLogic(),
      new StateTransitionLogic(),
      riskLogic,
    );

    const issue: IssueContextDto = {
      repository: REPO,
      issueNumber: new IssueNumber(1362),
      state: ItemStateVo.Open,
      title: new TextVo("test guard"),
      body: new BodyVo("spec"),
      labels: [
        new LabelName("AI"),
        new LabelName("impact:low"),
        new LabelName("severity:low"),
        new LabelName("status:ready"),
      ],
      status: KanbanStatus.Ready,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    };
    const prepared: ImplementPrepareDto = {
      outcome: ImplementPrepareOutcomeVo.Ready,
      workingBranch: new BranchName("feature/issue-1362"),
      baseBranch: new BranchName("develop"),
      isProjectBranch: new FlagVo(false),
      lockKey: new TextVo("toheros-mamepon-developers/toheros-issue-1362"),
      baseSha: BASE_SHA,
      expectedRemote: null,
      resume: null,
      resumeDiff: new TextVo(""),
      currentIssueBody: new BodyVo("spec"),
      pullRequestNumber: null,
      contextJson: new TextVo("{}"),
    };

    const res = await handler.apply(
      createImplementContext({
        issue,
        config,
        defaultBranch: new BranchName("develop"),
      }),
      prepared,
      thought,
    );

    assert.equal(res.success, false);
    assert.match(
      res.message ?? "",
      /Refusing to push changes to protected paths: \.github\/toheros\.config\.json/,
    );
    assert.equal(pushCalled, false);
    assert.equal(waitComments.length, 1);
  });

  it("検証済みの保護パスで isExecutionDefinitionPath が false の場合、従来どおり最終確認を通り Draft PR 作成へ進む", async () => {
    const kanbanLogic = new KanbanLogic();
    const riskLogic = new RiskLogic(kanbanLogic);
    const protectedPathLogic = new ProtectedPathLogic(new DiffGuardrailLogic());
    const revisionLogic = new RevisionLogic(riskLogic, kanbanLogic);
    const configLogic = new ConfigLogic(new BranchLogic());
    const config = configLogic.normalizeConfig({
      guardrails: { protectedGlobs: [".github/**"] },
    });
    const protectedMetaPath = ".github/toheros.config.json";
    let pushCalled = false;
    let draftCreated = false;

    const artifact: PatchArtifactDto = {
      baseSha: BASE_SHA,
      patch: new TextVo(
        "diff --git a/.github/toheros.config.json b/.github/toheros.config.json\n",
      ),
      changedFiles: [new TextVo(protectedMetaPath)],
      modeChanges: [],
    };
    const thinkResult = {
      schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
      status: ThinkResultStatusVo.Success,
      qualityGates: [],
      acceptanceCriteria: [],
    };
    const thought: ImplementThinkOutputDto = {
      artifact,
      thinkResult,
      resultJson: new TextVo("{}"),
    };

    const handler = new ImplementApplyHandler(
      protectedPathLogic,
      revisionLogic,
      createMockPatchVerificationLogic({
        verify: () =>
          ok(ErrorCode.Success, {
            baseSha: BASE_SHA,
            changedFiles: [new TextVo(protectedMetaPath)],
            totalLinesChanged: new CountVo(2),
            thinkResult,
            metaPathMatches: [
              {
                filePath: new TextVo(protectedMetaPath),
                matchedGlobs: [new TextVo(".github/**")],
              },
            ],
            blockedExecutionPaths: [],
            secretFindings: [],
          }),
        isExecutionDefinitionPath: () => false,
      }),
      createMockIssuePresenter({
        applyVerifiedChecklist: (body) => body,
        upsertPullRequestSection: (body, url) => `${body}\n${url}`,
        updateIssueBody: async () => {},
        addLabels: async () => {},
        postWaitComment: async () => {},
      }),
      createMockPullRequestPresenter({
        renderIssuePr: () => ({
          title: new TitleVo("feat: meta config (#1362)"),
          body: new BodyVo("Refs #1362"),
        }),
        createOrUpdatePullRequest: async (_repo, inp) => {
          draftCreated = Boolean(inp.draft);
          return {
            created: new FlagVo(true),
            pullRequest: {
              pullRequestNumber: new PullRequestNumber(1363),
              htmlUrl: new TextVo("https://github.com/o/r/pull/1363"),
            },
            conflictReason: null,
          };
        },
        setAutoReleaseGateLabel: async () => {},
        addLabels: async () => {},
        removeAiLabel: async () => {},
        syncVersionLabel: async () => {},
      }),
      createMockKanbanPresenter({
        syncIssueLabels: async () => {},
      }),
      createMockGitWorkspace({
        fetchBase: () => {},
        checkoutCommit: () => {},
        changedFiles: () => [protectedMetaPath],
      }),
      createMockGitPublisher({
        applyVerified: () => COMMIT_SHA,
        push: () => {
          pushCalled = true;
        },
      }),
      new VersionLogic(),
      new StateTransitionLogic(),
      riskLogic,
    );

    const issue: IssueContextDto = {
      repository: REPO,
      issueNumber: new IssueNumber(1362),
      state: ItemStateVo.Open,
      title: new TextVo("test meta pass"),
      body: new BodyVo("spec"),
      labels: [
        new LabelName("AI"),
        new LabelName("impact:low"),
        new LabelName("severity:low"),
        new LabelName("status:ready"),
      ],
      status: KanbanStatus.Ready,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    };
    const prepared: ImplementPrepareDto = {
      outcome: ImplementPrepareOutcomeVo.Ready,
      workingBranch: new BranchName("feature/issue-1362"),
      baseBranch: new BranchName("develop"),
      isProjectBranch: new FlagVo(false),
      lockKey: new TextVo("toheros-mamepon-developers/toheros-issue-1362"),
      baseSha: BASE_SHA,
      expectedRemote: null,
      resume: null,
      resumeDiff: new TextVo(""),
      currentIssueBody: new BodyVo("spec"),
      pullRequestNumber: null,
      contextJson: new TextVo("{}"),
    };

    const res = await handler.apply(
      createImplementContext({
        issue,
        config,
        defaultBranch: new BranchName("develop"),
      }),
      prepared,
      thought,
    );

    assert.equal(res.success, true);
    assert.equal(pushCalled, true);
    assert.equal(draftCreated, true);
  });

  it("AdvanceParentProjectHandler が isSyncParentIssue を通常呼び出しで評価する", async () => {
    const kanbanLogic = new KanbanLogic();
    const riskLogic = new RiskLogic(kanbanLogic);
    const realSyncLogic = new SyncLogic(
      kanbanLogic,
      riskLogic,
      new DecompositionLogic(kanbanLogic, riskLogic),
    );
    const realParentAggregationLogic = new ParentAggregationLogic(
      kanbanLogic,
      realSyncLogic,
    );
    let syncChecked = 0;
    const parentAggregationLogic = createStrictMock<IParentAggregationLogic>(
      "IParentAggregationLogic",
      {
        aggregateParentStatus: (inp) =>
          realParentAggregationLogic.aggregateParentStatus(inp),
      },
    );
    const syncLogic = createStrictMock<ISyncLogic>("ISyncLogic", {
      isSyncParentIssue: () => {
        syncChecked += 1;
        return true;
      },
      evaluateSyncParentCompletion: () => ({
        shouldComplete: false,
        reason: "pending",
      }),
    });
    const handler = new AdvanceParentProjectHandler(
      parentAggregationLogic,
      syncLogic,
      new BranchNamingLogic(new BranchLogic(), kanbanLogic),
      createMockPullRequestPresenter(),
      createMockIssuePresenter({
        formatProjectIntegrationPrLine: () => "",
      }),
      new VersionLogic(),
      new StateTransitionLogic(),
      createMockKanbanPresenter(),
      new HierarchyTermLogic(),
    );
    const config = new ConfigLogic(new BranchLogic()).normalizeConfig({});
    const res = await handler.handle({
      repository: REPO,
      config,
      defaultBranch: new BranchName("develop"),
      hierarchy: {
        parent: {
          repository: REPO,
          issueNumber: new IssueNumber(37),
          state: ItemStateVo.Open,
          title: new TextVo("Parent"),
          body: new BodyVo(""),
          labels: [new LabelName("status:sync")],
          status: KanbanStatus.Sync,
          impact: null,
          severity: null,
        },
        subIssues: [],
        integrationBranch: null,
      },
    });
    assert.equal(res.success, true);
    assert.equal(syncChecked, 1);
  });

  it("stepSummaryFilePath は Nullable<TextVo> を返す必須メソッドで、値がある場合と null の場合の両方で呼び出し側が正しく分岐する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "summary-nullable-1362-"));
    try {
      const summaryFile = join(dir, "step-summary.md");
      const httpStub = {
        rest: async <T>() => ({}) as T,
        graphql: async <T>() => ({}) as T,
      };
      const ctxWithSummary = new GitHubActionsRunContext(
        { GITHUB_STEP_SUMMARY: summaryFile },
        httpStub,
      );
      const ctxWithoutSummary = new GitHubActionsRunContext(
        { GITHUB_STEP_SUMMARY: "   " },
        httpStub,
      );
      assert.equal(
        ctxWithSummary.stepSummaryFilePath()?.getValue(),
        summaryFile,
      );
      assert.equal(ctxWithoutSummary.stepSummaryFilePath(), null);

      // 1) TokenScopeContextLoader + TokenScopeHandler: 値あり vs null
      const loaderWith = new TokenScopeContextLoader(ctxWithSummary, {
        CALLER_OWNER: "mamepon-developers",
        REQUESTED_REPOS: "toheros,missing-repo",
        HAS_RELATED: "true",
        INSTALLED_REPOS: "mamepon-developers/toheros",
      });
      const loaderWithout = new TokenScopeContextLoader(ctxWithoutSummary, {
        CALLER_OWNER: "mamepon-developers",
        REQUESTED_REPOS: "toheros,missing-repo",
        HAS_RELATED: "true",
        INSTALLED_REPOS: "mamepon-developers/toheros",
      });

      const realOutputPresenter = new ActionOutputPresenter("");
      const handlerWithRealOutput = new TokenScopeHandler(
        new TokenScopeLogic(),
        realOutputPresenter,
        createMockCrossRepoDispatchPresenter(),
      );
      const resWith = await handlerWithRealOutput.verifyAppRepos(
        await loaderWith.loadVerifyAppReposContext(),
      );
      assert.equal(resWith.success, false);
      assert.match(readFileSync(summaryFile, "utf8"), /missing-repo/);

      // null の場合は writeStepSummary が未上書き（呼ばれると例外）でも呼ばれずに完了すること
      const handlerWithStrictMock = new TokenScopeHandler(
        new TokenScopeLogic(),
        createMockActionOutputPresenter(),
        createMockCrossRepoDispatchPresenter(),
      );
      const resWithout = await handlerWithStrictMock.verifyAppRepos(
        await loaderWithout.loadVerifyAppReposContext(),
      );
      assert.equal(resWithout.success, false);

      // 2) DeployAndDiscoverHandler: stepSummaryFilePath が値あり vs null
      const configLogic = new ConfigLogic(new BranchLogic());
      const kanbanLogic = new KanbanLogic();
      const riskLogic = new RiskLogic(kanbanLogic);
      const discoveryLogic = new DiscoveryLogic();
      const parentAggregationLogic = new ParentAggregationLogic(
        kanbanLogic,
        new SyncLogic(
          kanbanLogic,
          riskLogic,
          new DecompositionLogic(kanbanLogic, riskLogic),
        ),
      );
      const deployConfig = configLogic.normalizeConfig({
        loop: { enabled: true, maxOpenAiBacklogIssues: 2 },
        repositories: {
          role: "child",
          parents: [{ slug: "mamepon-developers/project" }],
        },
      });
      const silentLogger = new Logger("ERROR", { writer: () => {} });
      const deploySummaryFile = join(dir, "deploy-summary.md");
      const deployWithSummary = new DeployAndDiscoverHandler(
        configLogic,
        discoveryLogic,
        createMockClaudeRepository(),
        createMockIssuePresenter(),
        createMockKanbanPresenter(),
        new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        new StateTransitionLogic(),
        parentAggregationLogic,
        silentLogger,
        realOutputPresenter,
      );
      const deployResWith = await deployWithSummary.handle(
        createDeployAndDiscoverContext({
          repository: REPO,
          config: deployConfig,
          discoverOnly: true,
          releaseTargets: [],
          openAiBacklogCount: 0,
          recentIssueTitles: [],
          stepSummaryFilePath: new TextVo(deploySummaryFile),
          loadParentConfig: async () => {
            throw new AppError(ErrorCode.Unauthorized, "403 Forbidden");
          },
        }),
      );
      assert.equal(deployResWith.success, true);
      assert.match(
        readFileSync(deploySummaryFile, "utf8"),
        /mamepon-developers\/project/,
      );

      // stepSummaryFilePath: null の場合は writeStepSummary を呼ばないこと
      const deployWithoutSummary = new DeployAndDiscoverHandler(
        configLogic,
        discoveryLogic,
        createMockClaudeRepository(),
        createMockIssuePresenter(),
        createMockKanbanPresenter(),
        new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        new StateTransitionLogic(),
        parentAggregationLogic,
        silentLogger,
        createMockActionOutputPresenter(),
      );
      const deployResWithout = await deployWithoutSummary.handle(
        createDeployAndDiscoverContext({
          repository: REPO,
          config: deployConfig,
          discoverOnly: true,
          releaseTargets: [],
          openAiBacklogCount: 0,
          recentIssueTitles: [],
          stepSummaryFilePath: null,
          loadParentConfig: async () => {
            throw new AppError(ErrorCode.Unauthorized, "403 Forbidden");
          },
        }),
      );
      assert.equal(deployResWithout.success, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("共通のモック工場は上書きしていないメソッドを呼ぶと失敗するか安全側の既定値を返し、上書きしたメソッドは指定どおり動く", async () => {
    const runCtx = createMockClientRunContext({
      repository: () => REPO,
    });
    assert.equal(runCtx.repository().getValue(), REPO.getValue());
    assert.equal(runCtx.stepSummaryFilePath(), null);
    assert.equal(runCtx.outputFilePath(), null);
    assert.throws(
      () => runCtx.runUrl(),
      /Unexpected call to unmocked method IClientRunContext\.runUrl\(\)/,
    );
    await assert.rejects(
      () => runCtx.resolveDefaultBranch(REPO),
      /Unexpected call to unmocked method IClientRunContext\.resolveDefaultBranch\(\)/,
    );

    const prApi = createMockClientPullRequestApi();
    assert.equal(prApi.getSelfAppIdentity(), null);
    await assert.rejects(
      () => prApi.convertToDraft(REPO, new PullRequestNumber(1)),
      /Unexpected call to unmocked method IClientPullRequestApi\.convertToDraft\(\)/,
    );

    const verifier = createMockPatchVerificationLogic();
    assert.throws(
      () => verifier.isExecutionDefinitionPath(".github/workflows/ci.yml"),
      /Unexpected call to unmocked method IPatchVerificationLogic\.isExecutionDefinitionPath\(\)/,
    );
    assert.throws(
      () => verifier.detectAddedLineSecrets("+token"),
      /Unexpected call to unmocked method IPatchVerificationLogic\.detectAddedLineSecrets\(\)/,
    );
  });
});
