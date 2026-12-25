import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { CLAUDE_MAX_TURNS_LIGHT_AGENT } from "../core/entities/constants/index.ts";
import type {
  ClaudeInvocationRequestDto,
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import {
  type IGitHubHttpClient,
  resolveImplementArtifactPaths,
  resolveRevisePrArtifactPaths,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  ClientActorVo,
  CommitSha,
  CountVo,
  EXECUTION_PROFILE_TIER_VALUES,
  ExecutionProfileTierVo,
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
  TASK_CATEGORY_VALUES,
  TaskCategoryVo,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildDecideContainer,
  buildThinkContainer,
  createContainer,
} from "../src/di.config.ts";
import type { IImplementDecideHandler } from "../src/handler/interfaces/IImplementDecideHandler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IReviseDecideHandler } from "../src/handler/interfaces/IReviseDecideHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { ITranslateReadmeHandler } from "../src/handler/interfaces/ITranslateReadmeHandler.ts";
import { ExecutionProfileLogic } from "../src/logic/implement/ExecutionProfileLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import {
  createImplementContext,
  createMockIssuePresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";
import { parseWorkflowYaml } from "./helpers/workflow-yaml-parser.ts";

const ROOT = resolve(import.meta.dirname, "..");
const SHA = "a".repeat(40);
const SAMPLE_PATCH =
  "diff --git a/README.md b/README.md\nindex 1111111..2222222 100644\n--- a/README.md\n+++ b/README.md\n@@ -1 +1,2 @@\n # Title\n+line\n";

describe("TaskCategoryVo & ExecutionProfileTierVo (#981)", () => {
  it("許容値のバリデーション・大文字小文字無視の parse()・等価性・不正値拒否を満たす", () => {
    assert.deepEqual(TASK_CATEGORY_VALUES, [
      "docs",
      "test-only",
      "refactor",
      "feature",
    ]);
    for (const raw of ["docs", " DOCS ", "Test-Only", "REFACTOR", "Feature"]) {
      const parsed = TaskCategoryVo.parse(raw);
      assert.ok(parsed?.isValid(), raw);
    }
    assert.equal(
      TaskCategoryVo.parse("docs")?.equals(TaskCategoryVo.Docs),
      true,
    );
    assert.equal(
      TaskCategoryVo.parse("test-only")?.equals(TaskCategoryVo.TestOnly),
      true,
    );
    assert.equal(
      TaskCategoryVo.parse("refactor")?.equals(TaskCategoryVo.Refactor),
      true,
    );
    assert.equal(
      TaskCategoryVo.parse("feature")?.equals(TaskCategoryVo.Feature),
      true,
    );
    for (const bad of ["", "chore", "test_only", null, undefined, 123, {}]) {
      assert.equal(TaskCategoryVo.parse(bad), null);
    }
    assert.equal(new TaskCategoryVo("invalid" as never).isValid(), false);

    assert.deepEqual(EXECUTION_PROFILE_TIER_VALUES, [
      "light",
      "middle",
      "high",
    ]);
    assert.equal(
      ExecutionProfileTierVo.parse(" LIGHT ")?.equals(
        ExecutionProfileTierVo.Light,
      ),
      true,
    );
    assert.equal(
      ExecutionProfileTierVo.parse("middle")?.equals(
        ExecutionProfileTierVo.Middle,
      ),
      true,
    );
    assert.equal(
      ExecutionProfileTierVo.parse("High")?.equals(ExecutionProfileTierVo.High),
      true,
    );
    assert.equal(ExecutionProfileTierVo.parse("ultra"), null);
    assert.equal(
      new ExecutionProfileTierVo("unknown" as never).isValid(),
      false,
    );
  });
});

describe("ExecutionProfileLogic deterministic routing (#981)", () => {
  const logic = new ExecutionProfileLogic();
  const paths = (...xs: string[]) => xs.map((x) => new TextVo(x));

  it("resolveImplementProfile: docs / 低リスク少数ファイルの test-only を light（sonnet + effort:low + maxTurns:15）へ振り分ける", () => {
    const docsLow = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.Docs,
      candidatePaths: paths("README.md"),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Medium,
    });
    assert.equal(docsLow.tier.equals(ExecutionProfileTierVo.Light), true);
    assert.equal(docsLow.model.getValue(), "sonnet");
    assert.equal(docsLow.effort.getValue(), "low");
    assert.equal(docsLow.maxTurns.getValue(), CLAUDE_MAX_TURNS_LIGHT_AGENT);
    assert.equal(docsLow.maxTurns.getValue(), 15);

    const testOnlyLight = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.TestOnly,
      candidatePaths: paths("tests/a.test.ts", "tests/b.test.ts"),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    });
    assert.equal(testOnlyLight.tier.equals(ExecutionProfileTierVo.Light), true);
    assert.equal(testOnlyLight.effort.getValue(), "low");
    assert.equal(testOnlyLight.maxTurns.getValue(), 15);

    // ファイル数 > 3 または Medium リスクの test-only は middle（maxTurns: 50）へ維持
    const testOnlyManyFiles = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.TestOnly,
      candidatePaths: paths(
        "tests/1.test.ts",
        "tests/2.test.ts",
        "tests/3.test.ts",
        "tests/4.test.ts",
      ),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    });
    assert.equal(
      testOnlyManyFiles.tier.equals(ExecutionProfileTierVo.Middle),
      true,
    );
    assert.equal(testOnlyManyFiles.effort.getValue(), "");
    assert.equal(testOnlyManyFiles.maxTurns.getValue(), 50);

    const testOnlyMedium = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.TestOnly,
      candidatePaths: paths("tests/1.test.ts"),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Medium,
    });
    assert.equal(
      testOnlyMedium.tier.equals(ExecutionProfileTierVo.Middle),
      true,
    );
  });

  it("resolveImplementProfile: 通常 feature / refactor は middle、複雑変更（Medium×Medium / High）またはリトライ時は high（effort:high）へ振り分ける", () => {
    for (const [cat, imp, sev] of [
      [TaskCategoryVo.Feature, RiskImpact.Low, RiskSeverity.Low],
      [TaskCategoryVo.Feature, RiskImpact.Medium, RiskSeverity.Low],
      [TaskCategoryVo.Refactor, RiskImpact.Low, RiskSeverity.Medium],
    ] as const) {
      const mid = logic.resolveImplementProfile({
        taskCategory: cat,
        impact: imp,
        severity: sev,
      });
      assert.equal(mid.tier.equals(ExecutionProfileTierVo.Middle), true);
      assert.equal(mid.model.getValue(), "sonnet");
      assert.equal(mid.effort.getValue(), "");
      assert.equal(mid.maxTurns.getValue(), 50);
    }

    const complexFeature = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.Feature,
      impact: RiskImpact.Medium,
      severity: RiskSeverity.Medium,
    });
    assert.equal(complexFeature.tier.equals(ExecutionProfileTierVo.High), true);
    assert.equal(complexFeature.effort.getValue(), "high");
    assert.equal(complexFeature.maxTurns.getValue(), 50);

    const complexRefactor = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.Refactor,
      impact: RiskImpact.High,
      severity: RiskSeverity.Low,
    });
    assert.equal(
      complexRefactor.tier.equals(ExecutionProfileTierVo.High),
      true,
    );
    assert.equal(complexRefactor.effort.getValue(), "high");

    // 1 回目失敗後のリトライ（Wait 再開時など isRetry=true）は docs でも high を許可
    const retryDocs = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.Docs,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
      isRetry: new FlagVo(true),
    });
    assert.equal(retryDocs.tier.equals(ExecutionProfileTierVo.High), true);
    assert.equal(retryDocs.effort.getValue(), "high");
    assert.equal(retryDocs.maxTurns.getValue(), 50);
  });

  it("resolveReviseProfile: 初回の軽微指摘修正（docs / test-only / 2ファイル以下の Low×Low refactor）は light、2回目以降（iteration>=2）や複雑修正は high になる", () => {
    const minorRefactor = logic.resolveReviseProfile({
      taskCategory: TaskCategoryVo.Refactor,
      candidatePaths: paths("src/logic/implement/RiskLogic.ts"),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
      iteration: new CountVo(1),
    });
    assert.equal(minorRefactor.tier.equals(ExecutionProfileTierVo.Light), true);
    assert.equal(minorRefactor.effort.getValue(), "low");
    assert.equal(minorRefactor.maxTurns.getValue(), 15);

    const multiFileRefactor = logic.resolveReviseProfile({
      taskCategory: TaskCategoryVo.Refactor,
      candidatePaths: paths("src/a.ts", "src/b.ts", "src/c.ts"),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
      iteration: new CountVo(1),
    });
    assert.equal(
      multiFileRefactor.tier.equals(ExecutionProfileTierVo.Middle),
      true,
    );
    assert.equal(multiFileRefactor.effort.getValue(), "");
    assert.equal(multiFileRefactor.maxTurns.getValue(), 50);

    const round1Feature = logic.resolveReviseProfile({
      taskCategory: TaskCategoryVo.Feature,
      candidatePaths: paths("src/a.ts"),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
      iteration: new CountVo(1),
    });
    assert.equal(
      round1Feature.tier.equals(ExecutionProfileTierVo.Middle),
      true,
    );

    const round2Retry = logic.resolveReviseProfile({
      taskCategory: TaskCategoryVo.Docs,
      candidatePaths: paths("README.md"),
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
      iteration: new CountVo(2),
    });
    assert.equal(round2Retry.tier.equals(ExecutionProfileTierVo.High), true);
    assert.equal(round2Retry.effort.getValue(), "high");
    assert.equal(round2Retry.maxTurns.getValue(), 50);
  });

  it("resolveTranslateReadmeProfile & 明示設定（anthropic.models / anthropic.efforts）優先ルール", () => {
    const diffTr = logic.resolveTranslateReadmeProfile({
      fullTranslation: new FlagVo(false),
    });
    assert.equal(diffTr.tier.equals(ExecutionProfileTierVo.Light), true);
    assert.equal(diffTr.model.getValue(), "sonnet");
    assert.equal(diffTr.effort.getValue(), "low");
    assert.equal(diffTr.maxTurns.getValue(), 15);

    const fullTr = logic.resolveTranslateReadmeProfile({
      fullTranslation: new FlagVo(true),
    });
    assert.equal(fullTr.tier.equals(ExecutionProfileTierVo.Middle), true);
    assert.equal(fullTr.model.getValue(), "sonnet");
    assert.equal(fullTr.effort.getValue(), "");
    assert.equal(fullTr.maxTurns.getValue(), 50);

    const overridden = logic.resolveImplementProfile({
      taskCategory: TaskCategoryVo.Docs,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
      configuredModel: new TitleVo("opus"),
      configuredEffort: new TextVo("medium"),
    });
    assert.equal(overridden.model.getValue(), "opus");
    assert.equal(overridden.effort.getValue(), "medium");
    assert.equal(overridden.maxTurns.getValue(), 15);
  });
});

describe("Decide -> BundleLoader -> Think / TranslateReadme E2E routing (#981)", () => {
  const repo = new RepositorySlug("mamepon-developers/toheros");
  const baseBranch = new BranchName("develop");

  const makeIssue = (
    labels: string[] = ["AI", "impact:low", "severity:low", "status:ready"],
    impact = RiskImpact.Low,
    severity = RiskSeverity.Low,
  ): IssueContextDto => ({
    repository: repo,
    issueNumber: new IssueNumber(981),
    state: ItemStateVo.Open,
    title: new TextVo("docs: update README"),
    body: new BodyVo("## 1. 概要\nREADME 1行修正"),
    labels: labels.map((l) => new LabelName(l)),
    status: KanbanStatus.Ready,
    impact,
    severity,
  });

  const makePr = (): PullRequestContextDto => ({
    repository: repo,
    pullRequestNumber: new PullRequestNumber(990),
    linkedIssueNumber: new IssueNumber(981),
    headBranch: new BranchName("feature/issue-981"),
    baseBranch,
    title: new TextVo("feat: #981"),
    body: new BodyVo("Refs #981"),
    labels: [new LabelName("AI")],
  });

  it("implement: Decide が task_category=docs を出力したとき loadImplementThinkInput 経由で Think が sonnet + effort:low + maxTurns:15 で実行される", async () => {
    const dir = mkdtempSync(join(tmpdir(), "route-impl-"));
    try {
      const decideContainer = buildDecideContainer({ STAGE_ARTIFACT_DIR: dir });
      const config = decideContainer
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      decideContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runJson: async <T>() =>
            ({
              can_implement: true,
              should_wait: false,
              touches_protected_paths: false,
              estimated_impact: "Low",
              estimated_severity: "Low",
              task_category: "docs",
              candidate_paths: ["README.md"],
              reason: "",
            }) as T,
          runAgent: async () => {},
        });

      const thinkContainer = buildThinkContainer({
        GITHUB_REPOSITORY: repo.getValue(),
        STAGE_ARTIFACT_DIR: dir,
      });
      const agentCalls: ClaudeInvocationRequestDto[] = [];
      thinkContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runJson: async <T>() =>
            ({ verified_indices: [], unmet_required_indices: [] }) as T,
          runAgent: async (req) => {
            agentCalls.push(req);
          },
        });
      thinkContainer
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          rest: async <T>() => [] as T,
          graphql: async <T>() => ({}) as T,
        });
      thinkContainer
        .rebind(DI_TYPES.ShellExecutor)
        .toConstantValue(
          new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        );
      thinkContainer
        .rebind<IGitWorkspace>(DI_TYPES.GitWorkspace)
        .toConstantValue({
          checkoutBranch: () => {},
          checkoutCommit: () => {},
          remoteBranchSha: () => null,
          diffAgainst: () => SAMPLE_PATCH,
          diffWorkingTreeAgainst: () => SAMPLE_PATCH,
          changedFiles: () => ["README.md"],
          listChangedAndWorkingTreeFiles: () => ["README.md"],
          fetchBase: () => {},
          diffLastCommit: () => SAMPLE_PATCH,
          changedFilesInLastCommit: () => ["README.md"],
          numstatAgainst: () => "1\t0\tREADME.md",
          conflictedFiles: () => [],
          hasUncommittedChanges: () => true,
          headSha: () => CommitSha.of(SHA),
          exportPatch: () => ({
            baseSha: CommitSha.of(SHA),
            patch: new TextVo(SAMPLE_PATCH),
            changedFiles: [new TextVo("README.md")],
            modeChanges: [],
          }),
        });
      thinkContainer
        .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
        .toConstantValue(
          createMockIssuePresenter({
            extractUncheckedChecklist: () => [],
          }),
        );
      thinkContainer
        .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
        .toConstantValue(
          createMockPullRequestPresenter({
            listTags: async () => [],
            remoteBranchExists: async () => true,
            createRemoteBranchFromBase: async () => ({ created: false }),
          }),
        );

      const implHandler = thinkContainer.get<IImplementHandler>(
        DI_TYPES.ImplementHandler,
      );
      const prep = await implHandler.prepare(
        createImplementContext({
          issue: makeIssue(),
          config,
          defaultBranch: baseBranch,
          artifactDir: dir,
        }),
      );
      assert.ok(prep.success && prep.data);

      const decideRes = await decideContainer
        .get<IImplementDecideHandler>(DI_TYPES.ImplementDecideHandler)
        .decide(
          createImplementContext({
            issue: makeIssue(),
            config,
            defaultBranch: baseBranch,
            artifactDir: dir,
          }),
          prep.data,
        );
      assert.ok(decideRes.success && decideRes.data);
      assert.equal(decideRes.data.outcome, "proceed");
      assert.equal(decideRes.data.taskCategory?.getValue(), "docs");

      const paths = resolveImplementArtifactPaths(dir);
      const rawDecision = JSON.parse(
        readFileSync(paths.decisionResultPath, "utf8"),
      ) as { taskCategory?: string };
      assert.equal(rawDecision.taskCategory, "docs");

      const thinkInput = await thinkContainer
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .loadImplementThinkInput();
      assert.equal(thinkInput.prepared.decidedTaskCategory?.getValue(), "docs");
      assert.equal(thinkInput.prepared.decidedFromGate?.getValue(), true);

      const thought = await implHandler.think(
        thinkInput.context,
        thinkInput.prepared,
      );
      assert.equal(thought.success, true);
      assert.equal(agentCalls.length, 1);
      assert.equal(agentCalls[0]?.model?.getValue(), "sonnet");
      assert.equal(agentCalls[0]?.effort?.getValue(), "low");
      assert.equal(agentCalls[0]?.maxTurns?.getValue(), 15);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("revise-pr: Decide が task_category=refactor（1ファイル・Low×Low）の初回修正は light、2回目（iteration=2）は high（effort:high + maxTurns:50）で実行される", async () => {
    const dir = mkdtempSync(join(tmpdir(), "route-rev-"));
    try {
      const decideContainer = buildDecideContainer({ STAGE_ARTIFACT_DIR: dir });
      const config = decideContainer
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      decideContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runJson: async <T>() =>
            ({
              can_revise: true,
              should_wait: false,
              touches_protected_paths: false,
              task_category: "refactor",
              candidate_paths: ["src/logic/implement/RiskLogic.ts"],
              reason: "",
            }) as T,
          runAgent: async () => {},
        });

      const thinkContainer = buildThinkContainer({
        GITHUB_REPOSITORY: repo.getValue(),
        STAGE_ARTIFACT_DIR: dir,
      });
      const agentCalls: ClaudeInvocationRequestDto[] = [];
      thinkContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runJson: async <T>() => ({ summary: "ok", replies: [] }) as T,
          runAgent: async (req) => {
            agentCalls.push(req);
          },
        });
      thinkContainer
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          rest: async <T>() => [] as T,
          graphql: async <T>() => ({}) as T,
        });
      thinkContainer
        .rebind(DI_TYPES.ShellExecutor)
        .toConstantValue(
          new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        );
      thinkContainer
        .rebind<IGitWorkspace>(DI_TYPES.GitWorkspace)
        .toConstantValue({
          checkoutBranch: () => {},
          checkoutCommit: () => {},
          remoteBranchSha: () => CommitSha.of(SHA),
          diffAgainst: () => SAMPLE_PATCH,
          diffWorkingTreeAgainst: () => SAMPLE_PATCH,
          changedFiles: () => ["src/logic/implement/RiskLogic.ts"],
          listChangedAndWorkingTreeFiles: () => [
            "src/logic/implement/RiskLogic.ts",
          ],
          fetchBase: () => {},
          diffLastCommit: () => SAMPLE_PATCH,
          changedFilesInLastCommit: () => ["src/logic/implement/RiskLogic.ts"],
          numstatAgainst: () => "1\t1\tsrc/logic/implement/RiskLogic.ts",
          conflictedFiles: () => [],
          hasUncommittedChanges: () => true,
          headSha: () => CommitSha.of(SHA),
          exportPatch: () => ({
            baseSha: CommitSha.of(SHA),
            patch: new TextVo(SAMPLE_PATCH),
            changedFiles: [new TextVo("src/logic/implement/RiskLogic.ts")],
            modeChanges: [],
          }),
        });

      const makeReviews = (count: number) =>
        Array.from({ length: count }, (_, idx) => ({
          id: new CountVo(idx + 1),
          state: PullRequestReviewStateVo.ChangesRequested,
          body: new BodyVo("変数名を整理してください"),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
        }));

      const revHandler = thinkContainer.get<IRevisePrHandler>(
        DI_TYPES.RevisePrHandler,
      );
      const loader = thinkContainer.get<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      );
      const revDecider = decideContainer.get<IReviseDecideHandler>(
        DI_TYPES.ReviseDecideHandler,
      );

      // Round 1: 初回の軽微 refactor -> light (effort: low, maxTurns: 15)
      const round1Ctx = {
        pullRequest: makePr(),
        prState: ItemStateVo.Open,
        linkedIssue: {
          ...makeIssue(["AI", "impact:low", "severity:low", "status:inreview"]),
          status: KanbanStatus.InReview,
        },
        config,
        reviews: makeReviews(1),
        inlineComments: [],
        artifactDir: new TextVo(dir),
      };
      const prep1 = await revHandler.prepare(round1Ctx);
      assert.ok(prep1.success && prep1.data);
      const dec1 = await revDecider.decide(round1Ctx, prep1.data);
      assert.equal(dec1.success && dec1.data?.outcome, "proceed");

      const thinkIn1 = await loader.loadRevisePrThinkInput();
      assert.equal(
        thinkIn1.prepared.decidedTaskCategory?.getValue(),
        "refactor",
      );
      const t1 = await revHandler.think(thinkIn1.context, thinkIn1.prepared);
      assert.equal(t1.success, true);
      assert.equal(agentCalls[0]?.model?.getValue(), "sonnet");
      assert.equal(agentCalls[0]?.effort?.getValue(), "low");
      assert.equal(agentCalls[0]?.maxTurns?.getValue(), 15);

      // Round 2: 1回目失敗後のリトライ -> high (effort: high, maxTurns: 50)
      const round2Ctx = {
        ...round1Ctx,
        reviews: makeReviews(2),
        priorRevisionCount: new CountVo(1),
      };
      const prep2 = await revHandler.prepare(round2Ctx);
      assert.ok(prep2.success && prep2.data);
      assert.equal(prep2.data.iteration.getValue(), 2);
      await revDecider.decide(round2Ctx, prep2.data);

      const thinkIn2 = await loader.loadRevisePrThinkInput();
      const t2 = await revHandler.think(thinkIn2.context, thinkIn2.prepared);
      assert.equal(t2.success, true);
      assert.equal(agentCalls[1]?.model?.getValue(), "sonnet");
      assert.equal(agentCalls[1]?.effort?.getValue(), "high");
      assert.equal(agentCalls[1]?.maxTurns?.getValue(), 50);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("不正な task_category 出力は Decide で安全側（wait）へ倒し、壊れた decision-result.json の taskCategory も Apply で失敗検出する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "route-invalid-"));
    try {
      const c = buildDecideContainer({
        GITHUB_REPOSITORY: repo.getValue(),
        STAGE_ARTIFACT_DIR: dir,
      });
      const config = c
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
        extractJson: <T>(s: string) => JSON.parse(s) as T,
        runJson: async <T>() =>
          ({
            can_implement: true,
            should_wait: false,
            touches_protected_paths: false,
            estimated_impact: "Low",
            estimated_severity: "Low",
            task_category: "invalid-category",
            candidate_paths: [],
            reason: "",
          }) as T,
        runAgent: async () => {},
      });
      const decRes = await c
        .get<IImplementDecideHandler>(DI_TYPES.ImplementDecideHandler)
        .decide(
          createImplementContext({
            issue: makeIssue(),
            config,
            defaultBranch: baseBranch,
            artifactDir: dir,
          }),
        );
      assert.ok(decRes.success && decRes.data);
      assert.equal(decRes.data.outcome, "wait");

      // decision-result.json に不正な taskCategory が書き込まれた場合は Apply ローダが拒否する
      const p = resolveRevisePrArtifactPaths(dir);
      writeFileSync(
        p.contextPath,
        JSON.stringify({
          outcome: "ready",
          repository: repo.getValue(),
          prNumber: 990,
          prState: "open",
          headRef: "feature/issue-981",
          baseRef: "develop",
        }),
      );
      writeFileSync(
        p.decisionResultPath,
        JSON.stringify({
          outcome: "proceed",
          decision: { proceed: true, needsHumanDecision: false, reason: "" },
          waitReason: null,
          taskCategory: "bogus",
          candidatePaths: [],
          protectedCandidatePaths: [],
          bypassed: false,
        }),
      );
      const applyIn = await c
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .loadRevisePrApplyInput();
      assert.equal(applyIn.patch, null);
      assert.match(
        applyIn.thinkFailedReason?.getValue() ?? "",
        /Invalid taskCategory in artifact/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("TranslateReadmeHandler: DI コンテナ解決時に差分翻訳は light（sonnet + effort:low + maxTurns:15）、初回全文翻訳は middle（maxTurns:50）で実行される", async () => {
    const dir = mkdtempSync(join(tmpdir(), "route-tr-"));
    try {
      const jaPath = join(dir, "README.md");
      const enPath = join(dir, "README.en.md");
      const jaBody = "[English](README.en.md)\n\n# 見出し\n\n新本文\n";
      const enBody = "[日本語](README.md)\n\n# Heading\n\nUpdated body\n";
      writeFileSync(jaPath, jaBody, "utf8");

      const c = createContainer({});
      const config = c
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      const agentCalls: ClaudeInvocationRequestDto[] = [];
      c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
        extractJson: <T>(s: string) => JSON.parse(s) as T,
        runJson: async <T>() => ({}) as T,
        runAgent: async (req) => {
          agentCalls.push(req);
          writeFileSync(
            String(req.variables?.get("OUTPUT_PATH")?.getValue()),
            enBody,
            "utf8",
          );
        },
      });
      c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
        new ShellExecutor({
          runFn: () => {},
          captureFn: (cmd) =>
            cmd.startsWith("git diff") ? "@@ -5 +5 @@\n-旧\n+新本文\n" : "",
        }),
      );

      const handler = c.get<ITranslateReadmeHandler>(
        DI_TYPES.TranslateReadmeHandler,
      );

      // 1. README.en.md 未存在 -> 初回全文翻訳 -> middle (effort: "", maxTurns: 50)
      const rFull = await handler.handle({
        config,
        beforeSha: CommitSha.of(SHA),
        headSha: CommitSha.of("b".repeat(40)),
        readmePath: new TextVo(jaPath),
        englishReadmePath: new TextVo(enPath),
      });
      assert.equal(rFull.success, true);
      assert.equal(agentCalls[0]?.model?.getValue(), "sonnet");
      assert.equal(agentCalls[0]?.effort?.getValue(), "");
      assert.equal(agentCalls[0]?.maxTurns?.getValue(), 50);

      // 2. README.en.md 存在 -> 差分翻訳 -> light (effort: "low", maxTurns: 15)
      const rDiff = await handler.handle({
        config,
        beforeSha: CommitSha.of(SHA),
        headSha: CommitSha.of("b".repeat(40)),
        readmePath: new TextVo(jaPath),
        englishReadmePath: new TextVo(enPath),
      });
      assert.equal(rDiff.success, true);
      assert.equal(agentCalls[1]?.model?.getValue(), "sonnet");
      assert.equal(agentCalls[1]?.effort?.getValue(), "low");
      assert.equal(agentCalls[1]?.maxTurns?.getValue(), 15);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reusable-issue-implement.yml / reusable-pr-revise.yml の think ジョブが Decide 成果物をダウンロードしてから Think ステージを起動する", () => {
    const gha = (inner: string) => `${"$"}{{ ${inner} }}`;
    for (const [file, prefix, stageName] of [
      ["reusable-issue-implement.yml", "implement", "implement-think"],
      ["reusable-pr-revise.yml", "revise-pr", "revise-pr-think"],
    ] as const) {
      const wf = parseWorkflowYaml(
        readFileSync(join(ROOT, ".github", "workflows", file), "utf8"),
      );
      const steps = wf.jobs?.think?.steps ?? [];
      const dlIdx = steps.findIndex(
        (s) =>
          (s.uses ?? "").startsWith("actions/download-artifact@") &&
          s.with?.name ===
            `${prefix}-decide-${gha("github.run_id")}-${gha("github.run_attempt")}`,
      );
      const runIdx = steps.findIndex(
        (s) =>
          s.uses === "./.toheros/.github/actions/run-stage" &&
          s.with?.stage === stageName,
      );
      assert.ok(dlIdx >= 0, `${file} think must download ${prefix}-decide`);
      assert.ok(
        runIdx > dlIdx,
        `${file} think must download decide artifact before ${stageName}`,
      );
    }
  });
});
