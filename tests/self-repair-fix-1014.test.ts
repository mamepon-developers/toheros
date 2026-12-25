import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../core/entities/constants/index.ts";
import {
  type PatchArtifactDto,
  type RepoCommandsDto,
  serializeEvaluateGateThinkResult,
} from "../core/entities/dto/index.ts";
import {
  CI_FAILURE_PER_RUN_MAX_CHARS,
  sanitizeCiFailureText,
  truncateCiFailureText,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CommitSha,
  CountVo,
  EvaluateGateOutcomeVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RevisePrOutcomeVo,
  RevisePrPrepareOutcomeVo,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ProtectedPathLogic } from "../src/logic/implement/ProtectedPathLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import {
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
  createWiredRevisePrHandler,
} from "./helpers/mocks.ts";

const REPO = new RepositorySlug("mamepon-developers/toheros");
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

const branchLogic = new BranchLogic();
const kanbanLogic = new KanbanLogic();
const riskLogic = new RiskLogic(kanbanLogic);
const diffGuardrailLogic = new DiffGuardrailLogic();
const configLogic = new ConfigLogic(branchLogic);
const revisionLogic = new RevisionLogic(riskLogic, kanbanLogic);
const protectedPathLogic = new ProtectedPathLogic(diffGuardrailLogic);

const makeConfig = () =>
  configLogic.normalizeConfig({
    locale: "ja",
    commands: {
      install: "pnpm install --frozen-lockfile",
      lint: "pnpm lint:check",
      typecheck: "pnpm typecheck",
      build: "pnpm build",
      test: "pnpm test",
    },
  });

const makeIssue = (num: number, labels: string[], status: KanbanStatus) => ({
  repository: REPO,
  issueNumber: new IssueNumber(num),
  title: new TextVo(`Issue ${num}`),
  body: new BodyVo("Spec"),
  state: ItemStateVo.Open,
  labels: labels.map((l) => new LabelName(l)),
  status,
  impact: RiskImpact.Low,
  severity: RiskSeverity.Low,
});

describe("Issue #1014 Fix 2: CI 失敗ログ要約の改善（Post 後処理除去・warning 除外・失敗ブロック優先保持）", () => {
  it("末尾 3,200 文字が Post Checkout Repository で埋まり warning アノテーションが付いた 16,000 文字相当の実ログから、失敗テスト名と AssertionError を保持し warning を除外する", async () => {
    const passingSuites = Array.from(
      { length: 180 },
      (_, i) =>
        `2026-12-14T15:30:10.0000000Z ✔ suite-${i + 1} passes all checks (2.1ms)`,
    ).join("\n");

    const warningInLog = [
      "2026-12-14T15:30:20.0000000Z ::warning::[quality-gates] Restored tampered git config/hooks after untrusted execution: /tmp/toheros-guard-abc/post-commit",
      "2026-12-14T15:30:21.0000000Z ##[warning]DEPLOY_SSH_KNOWN_HOSTS is not set; host key is not verified.",
    ].join("\n");

    const failingSection = [
      "2026-12-14T15:30:45.0000000Z ℹ tests 1699",
      "2026-12-14T15:30:45.0000000Z ℹ pass 1698",
      "2026-12-14T15:30:45.0000000Z ℹ fail 1",
      "2026-12-14T15:30:45.0000000Z",
      "2026-12-14T15:30:45.0000000Z ✖ failing tests:",
      "2026-12-14T15:30:45.0000000Z",
      "2026-12-14T15:30:45.0000000Z test at tests/i18n-handler-execution.test.ts:143:5",
      "2026-12-14T15:30:45.0000000Z ✖ localizes Gate 2 comment in English (3.42ms)",
      "2026-12-14T15:30:45.0000000Z   AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
      "2026-12-14T15:30:45.0000000Z   + actual - expected",
      "2026-12-14T15:30:45.0000000Z   + 'received-value'",
      "2026-12-14T15:30:45.0000000Z   - 'expected-value'",
      "2026-12-14T15:30:46.0000000Z  ELIFECYCLE  Command failed with exit code 1.",
      "2026-12-14T15:30:46.0000000Z ##[error]Process completed with exit code 1.",
    ].join("\n");

    const postCheckoutCleanup = [
      "2026-12-14T15:30:47.0000000Z ##[group]Post Checkout Repository",
      "2026-12-14T15:30:47.1000000Z Post job cleanup.",
      "2026-12-14T15:30:47.2000000Z [command]/usr/bin/git version",
      "2026-12-14T15:30:47.3000000Z git version 2.47.1",
      ...Array.from(
        { length: 45 },
        (_, i) =>
          `2026-12-14T15:30:48.0000000Z [command]/usr/bin/git config --local --unset-all http.https://github.com/.extraheader.${i}`,
      ),
      "2026-12-14T15:30:49.0000000Z Cleaning up orphan processes",
    ].join("\n");

    const fullJobLog = [
      passingSuites,
      warningInLog,
      failingSection,
      postCheckoutCleanup,
    ].join("\n");
    assert.ok(
      postCheckoutCleanup.length >= 3_000,
      "fixture post-checkout cleanup should be >= 3,000 chars",
    );
    assert.ok(
      fullJobLog.length >= 15_000,
      "fixture total job log should be ~16,000 chars",
    );

    const api = new GitHubPullRequestApi(
      {
        rest: async <T>(path: string): Promise<T> => {
          if (path.includes("/check-runs?per_page=")) {
            return {
              check_runs: [
                {
                  id: 701,
                  name: "test",
                  status: "completed",
                  conclusion: "failure",
                  details_url:
                    "https://github.com/mamepon-developers/toheros/actions/runs/49318000000/job/801",
                  output: {
                    title: null,
                    summary: null,
                    annotations_count: 3,
                  },
                },
              ],
            } as T;
          }
          if (path.includes("/check-runs/701/annotations")) {
            return [
              {
                annotation_level: "warning",
                path: ".github",
                start_line: 1,
                title: "git hooks",
                message:
                  "[quality-gates] Restored tampered git config/hooks after untrusted execution: /tmp/toheros-guard-abc/post-commit",
              },
              {
                annotation_level: "notice",
                path: ".github",
                start_line: 1,
                title: "info",
                message: "Informational notice from test run",
              },
              {
                annotation_level: "failure",
                path: ".github",
                start_line: 1,
                title: "Unit Tests",
                message: "Process completed with exit code 1.",
              },
            ] as T;
          }
          if (path.endsWith("/actions/runs/49318000000")) {
            return {
              name: "Unit Tests",
              path: ".github/workflows/test.yml",
            } as T;
          }
          if (path.endsWith("/actions/jobs/801")) {
            return {
              steps: [{ name: "Run unit tests", conclusion: "failure" }],
            } as T;
          }
          return {} as T;
        },
        restText: async () => fullJobLog,
        graphql: async <T>() => ({}) as T,
      },
      { GITHUB_RUN_ID: "99999" },
    );

    const runs = await api.listFailedCheckRuns(
      REPO,
      new PullRequestNumber(1013),
      CommitSha.of(SHA_A),
    );
    assert.equal(runs.length, 1);
    const summary = runs[0]?.summary.getValue() ?? "";
    assert.ok(summary.length <= CI_FAILURE_PER_RUN_MAX_CHARS);
    assert.equal(summary.includes("Restored tampered git config/hooks"), false);
    assert.equal(summary.includes("DEPLOY_SSH_KNOWN_HOSTS"), false);
    assert.equal(summary.includes("Informational notice"), false);
    assert.equal(summary.includes("Post Checkout Repository"), false);
    assert.equal(summary.includes("Cleaning up orphan processes"), false);
    assert.match(summary, /✖ failing tests:/);
    assert.match(summary, /tests\/i18n-handler-execution\.test\.ts:143:5/);
    assert.match(summary, /localizes Gate 2 comment in English/);
    assert.match(summary, /AssertionError \[ERR_ASSERTION\]/);
  });

  it("失敗ブロック（not ok / FAIL / AssertionError）が中間に位置し末尾が通過テスト出力で埋まる長大ログでも、切り詰め後に失敗詳細が確実に残る", () => {
    const head = Array.from(
      { length: 60 },
      (_, i) => `✔ early-suite-${i + 1} ok`,
    ).join("\n");
    const middleFailure = [
      "not ok 42 - src/logic/FooLogic.test.ts",
      "  ---",
      "  AssertionError: expected 42 to equal 99",
      "      at TestContext.<anonymous> (tests/foo-logic.test.ts:88:12)",
      "  ...",
    ].join("\n");
    const trailingPassing = Array.from(
      { length: 200 },
      (_, i) => `✔ late-suite-${i + 1} passed without errors (1.5ms)`,
    ).join("\n");
    const raw = [head, middleFailure, trailingPassing].join("\n");
    assert.ok(raw.length > 10_000);

    const truncated = truncateCiFailureText(raw, CI_FAILURE_PER_RUN_MAX_CHARS);
    assert.equal(truncated.truncated, true);
    assert.ok(truncated.text.length <= CI_FAILURE_PER_RUN_MAX_CHARS);
    assert.match(truncated.text, /not ok 42 - src\/logic\/FooLogic\.test\.ts/);
    assert.match(truncated.text, /AssertionError: expected 42 to equal 99/);
    assert.match(truncated.text, /tests\/foo-logic\.test\.ts:88:12/);

    const sanitized = sanitizeCiFailureText(
      `::warning::Restored tampered git config/hooks\n${raw}`,
      CI_FAILURE_PER_RUN_MAX_CHARS,
    );
    assert.ok(sanitized.text.length <= CI_FAILURE_PER_RUN_MAX_CHARS);
    assert.equal(sanitized.text.includes("Restored tampered"), false);
    assert.match(sanitized.text, /not ok 42 - src\/logic\/FooLogic\.test\.ts/);

    const shortLog = "✔ all 5 tests passed";
    assert.deepEqual(
      sanitizeCiFailureText(shortLog, CI_FAILURE_PER_RUN_MAX_CHARS),
      { text: shortLog, truncated: false },
    );
  });
});

describe("Issue #1014 Fix 1: 関門②（EvaluateGateHandler）と RevisePr 自己修復の競合解消および Prepare/Apply 判定整合", () => {
  const samplePatch: PatchArtifactDto = {
    baseSha: CommitSha.of(SHA_A),
    patch: new TextVo("diff --git a/src/a.ts b/src/a.ts\n+export const a = 1;"),
    changedFiles: [new TextVo("src/a.ts")],
    modeChanges: [],
  };

  const buildReviseHandler = (opts: {
    pushed: string[];
    syncedStatuses: string[];
    addedIssueLabels: string[];
  }) =>
    createWiredRevisePrHandler(
      configLogic,
      revisionLogic,
      protectedPathLogic,
      kanbanLogic,
      {
        runAgent: async () => {},
        runJson: async () => ({ summary: "テスト失敗を修正", replies: [] }),
      } as never,
      createMockIssuePresenter({
        extractUncheckedChecklist: () => [],
        postComment: async () => {},
        postWaitComment: async () => {},
        addLabels: async (
          _r: unknown,
          _n: unknown,
          labels: readonly (LabelName | string)[],
        ) => {
          for (const l of labels)
            opts.addedIssueLabels.push(
              typeof l === "string" ? l : l.getValue(),
            );
        },
      }),
      createMockPullRequestPresenter({
        clearAutoReleaseGateLabels: async () => {},
        setAutoReleaseGateLabel: async () => {},
        postComment: async () => {},
        requestReviewers: async () => {},
      }),
      createMockKanbanPresenter({
        syncIssueLabels: async (input) => {
          opts.syncedStatuses.push(input.status?.getValue() ?? "");
        },
      }),
      {
        setupPackageManager: () => {},
        runQualityGates: () => {},
      } as never,
      {
        checkoutBranch: () => {},
        checkoutCommit: () => {},
        remoteBranchSha: () => CommitSha.of(SHA_A),
        headSha: () => CommitSha.of(SHA_A),
        diffAgainst: () => "",
        diffWorkingTreeAgainst: () => "",
        diffLastCommit: () => "",
        changedFilesInLastCommit: () => ["src/a.ts"],
        hasUncommittedChanges: () => true,
      } as never,
      {
        applyVerified: () => CommitSha.of(SHA_B),
        push: (_b: unknown, expected: CommitSha | null) => {
          opts.pushed.push(expected?.getValue() ?? "");
        },
      } as never,
      undefined,
      new StateTransitionLogic(),
      branchLogic,
      riskLogic,
    );

  it("PR で単体テストが失敗している状態でも、関門②は withoutTestCommand で test をスキップして Wait 退避せず、後続の revise-pr がパッチを push まで完遂できる", async () => {
    const executedGateCommands: Array<Partial<RepoCommandsDto>> = [];
    const issueStatuses: string[] = [];
    let aiRemoved = false;

    const gateHandler = new EvaluateGateHandler(
      riskLogic,
      diffGuardrailLogic,
      kanbanLogic,
      {
        runJson: async () => ({
          impact: "Low",
          severity: "Low",
          spec_aligned: true,
          reason: "差分は仕様通りです。",
          version_bump: "patch",
        }),
      } as never,
      createMockIssuePresenter({
        renderReviewGateComment: () => "ok",
        postComment: async () => {},
        postWaitComment: async () => {},
        addLabels: async () => {},
        removeAiLabel: async () => {
          aiRemoved = true;
        },
      }),
      createMockPullRequestPresenter({
        setAutoReleaseGateLabel: async () => {},
        recordCheckRun: async () => true,
      }),
      createMockKanbanPresenter({
        syncIssueLabels: async (input) => {
          issueStatuses.push(input.status?.getValue() ?? "");
        },
      }),
      {
        setupPackageManager: () => {},
        runQualityGates: (cmds: Partial<RepoCommandsDto>) => {
          executedGateCommands.push(cmds);
          if (String(cmds.test ?? "").trim() !== "") {
            throw new Error("pnpm test failed in CI");
          }
        },
      } as never,
      {} as never,
      new VersionLogic(),
      new StateTransitionLogic(),
      new EvaluateGateThinkResultLogic(),
    );

    const config = makeConfig();
    const prDto = {
      repository: REPO,
      pullRequestNumber: new PullRequestNumber(1017),
      linkedIssueNumber: new IssueNumber(962),
      headBranch: new BranchName("feature/issue-962"),
      baseBranch: new BranchName("develop"),
      title: new TextVo("feat: #962"),
      body: new BodyVo("Closes #962"),
      labels: [new LabelName("AI")],
      headSha: CommitSha.of(SHA_A),
    };
    const inReviewIssue = makeIssue(
      962,
      ["AI", "status:in-review", "impact:low", "severity:low"],
      KanbanStatus.InReview,
    );

    const gateCtx = {
      pullRequest: prDto,
      linkedIssue: inReviewIssue,
      config,
      numstatOutput: new TextVo("4\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(
        "diff --git a/src/a.ts b/src/a.ts\n+const a = 0;",
      ),
      reloadLatestState: async () => ({
        pullRequestState: ItemStateVo.Open,
        pullRequestLabels: [new LabelName("AI")],
        linkedIssue: inReviewIssue,
      }),
    };

    const thinkRes = await gateHandler.think(gateCtx);
    assert.equal(thinkRes.success, true);
    assert.ok(thinkRes.data);
    assert.equal(thinkRes.data.qualityGate.passed.getValue(), true);
    assert.equal(executedGateCommands.length, 1);
    assert.equal(
      String(executedGateCommands[0]?.lint ?? ""),
      "pnpm lint:check",
    );
    assert.equal(String(executedGateCommands[0]?.test ?? ""), "");

    const applyGateRes = await gateHandler.apply(
      gateCtx,
      JSON.parse(serializeEvaluateGateThinkResult(thinkRes.data)),
    );
    assert.equal(applyGateRes.success, true);
    assert.equal(
      applyGateRes.data?.outcome.equals(EvaluateGateOutcomeVo.Evaluated),
      true,
    );
    assert.equal(aiRemoved, false);
    assert.deepEqual(issueStatuses, ["inreview"]);

    // 続いて test.yml の失敗 workflow_run で revise-pr が Prepare -> Apply を実行し、SkippedStaleState にならず push まで到達する
    const pushed: string[] = [],
      reviseStatuses: string[] = [],
      addedIssueLabels: string[] = [],
      reviseHandler = buildReviseHandler({
        pushed,
        syncedStatuses: reviseStatuses,
        addedIssueLabels,
      });

    const reviseCtx = {
      pullRequest: prDto,
      prState: ItemStateVo.Open,
      linkedIssue: inReviewIssue,
      config,
      reviews: [],
      inlineComments: [],
      isCiFailureTrigger: new FlagVo(true),
      failedCheckRuns: [
        {
          name: new TextVo("test"),
          conclusion: new TextVo("failure"),
          detailsUrl: new TextVo(
            "https://github.com/mamepon-developers/toheros/actions/runs/1/job/2",
          ),
          summary: new TextVo(
            "✖ failing tests:\ntest at tests/i18n-handler-execution.test.ts:143:5",
          ),
        },
      ],
      reloadLatestState: async () => ({
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_A),
        linkedIssue: inReviewIssue,
      }),
    };

    const prepRes = await reviseHandler.prepare(reviseCtx);
    assert.equal(prepRes.success, true);
    assert.ok(prepRes.data);
    assert.equal(
      prepRes.data.outcome.equals(RevisePrPrepareOutcomeVo.Ready),
      true,
    );

    const applyReviseRes = await reviseHandler.apply(
      reviseCtx,
      prepRes.data,
      samplePatch,
    );
    assert.equal(applyReviseRes.success, true);
    assert.equal(
      applyReviseRes.data?.outcome.equals(RevisePrOutcomeVo.Revised),
      true,
    );
    assert.deepEqual(pushed, [SHA_A]);
    assert.deepEqual(reviseStatuses, ["inprogress", "inreview"]);
  });

  it("Gate 2 起因の status:wait（human-decision-required 無し）の PR に人間が CHANGES_REQUESTED レビューを出した場合、Prepare と Apply が整合して push・AI ラベル復元・InReview 復帰まで進む", async () => {
    const pushed: string[] = [],
      syncedStatuses: string[] = [],
      addedIssueLabels: string[] = [],
      reviseHandler = buildReviseHandler({
        pushed,
        syncedStatuses,
        addedIssueLabels,
      });

    const waitIssue = makeIssue(959, ["status:wait"], KanbanStatus.Wait);
    const reviewCtx = {
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(1012),
        linkedIssueNumber: new IssueNumber(959),
        headBranch: new BranchName("feature/issue-959"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("feat: #959"),
        body: new BodyVo("Closes #959"),
        labels: [
          new LabelName("AI"),
          new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
        ],
        headSha: CommitSha.of(SHA_A),
      },
      prState: ItemStateVo.Open,
      linkedIssue: waitIssue,
      config: makeConfig(),
      reviews: [
        {
          id: new CountVo(9001),
          state: PullRequestReviewStateVo.ChangesRequested,
          body: new BodyVo("失敗しているテストを修正してください"),
          commitId: CommitSha.of(SHA_A),
          htmlUrl: new TextVo(
            "https://github.com/o/r/pull/1012#pullrequestreview-9001",
          ),
          submittedAt: new TextVo("2026-12-14T15:40:00Z"),
          authorAssociation: AuthorAssociationVo.Member,
          user: ClientActorVo.fromPlain({ login: "mamepone", type: "User" }),
        },
      ],
      inlineComments: [],
      targetReviewId: new CountVo(9001),
      isCiFailureTrigger: new FlagVo(false),
      reloadLatestState: async () => ({
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_A),
        linkedIssue: waitIssue,
      }),
    };

    const prep = await reviseHandler.prepare(reviewCtx);
    assert.equal(prep.success, true);
    assert.ok(prep.data);
    assert.equal(
      prep.data.outcome.equals(RevisePrPrepareOutcomeVo.Ready),
      true,
    );

    const applied = await reviseHandler.apply(
      reviewCtx,
      prep.data,
      samplePatch,
    );
    assert.equal(applied.success, true);
    assert.equal(applied.data?.outcome.equals(RevisePrOutcomeVo.Revised), true);
    assert.deepEqual(pushed, [SHA_A]);
    assert.deepEqual(syncedStatuses, ["inprogress", "inreview"]);
    assert.deepEqual(addedIssueLabels, ["AI"]);
  });

  it("human-decision-required 付き Wait や Done は Prepare 時点で Skipped し、実行途中の PR Closed・Issue Closed・SHA 変化・並行 Wait 退避は Apply で SkippedStaleState にする", async () => {
    const pushed: string[] = [],
      syncedStatuses: string[] = [],
      addedIssueLabels: string[] = [],
      reviseHandler = buildReviseHandler({
        pushed,
        syncedStatuses,
        addedIssueLabels,
      });

    const baseReview = [
      {
        id: new CountVo(9002),
        state: PullRequestReviewStateVo.ChangesRequested,
        body: new BodyVo("修正お願いします"),
        commitId: CommitSha.of(SHA_A),
        htmlUrl: null,
        submittedAt: new TextVo("2026-12-14T15:45:00Z"),
        authorAssociation: AuthorAssociationVo.Member,
        user: ClientActorVo.fromPlain({ login: "mamepone", type: "User" }),
      },
    ];
    const prDto = {
      repository: REPO,
      pullRequestNumber: new PullRequestNumber(1018),
      linkedIssueNumber: new IssueNumber(963),
      headBranch: new BranchName("feature/issue-963"),
      baseBranch: new BranchName("develop"),
      title: new TextVo("feat: #963"),
      body: new BodyVo("Closes #963"),
      labels: [new LabelName("AI")],
      headSha: CommitSha.of(SHA_A),
    };

    // 1. human-decision-required 付き Wait は Prepare で Skipped（無駄な Think を走らせない）
    const humanBlockedPrep = await reviseHandler.prepare({
      pullRequest: prDto,
      prState: ItemStateVo.Open,
      linkedIssue: makeIssue(
        963,
        ["status:wait", LABEL_HUMAN_DECISION_REQUIRED],
        KanbanStatus.Wait,
      ),
      config: makeConfig(),
      reviews: baseReview,
      inlineComments: [],
    });
    assert.ok(humanBlockedPrep.success && humanBlockedPrep.data);
    assert.equal(
      humanBlockedPrep.data.outcome.equals(RevisePrPrepareOutcomeVo.Skipped),
      true,
    );

    // 2. Done ステータスも Prepare で Skipped
    const donePrep = await reviseHandler.prepare({
      pullRequest: prDto,
      prState: ItemStateVo.Open,
      linkedIssue: makeIssue(963, ["status:done"], KanbanStatus.Done),
      config: makeConfig(),
      reviews: baseReview,
      inlineComments: [],
    });
    assert.ok(donePrep.success && donePrep.data);
    assert.equal(
      donePrep.data.outcome.equals(RevisePrPrepareOutcomeVo.Skipped),
      true,
    );

    // 3. InReview から開始した正常 Prepare に対し、Apply 時点で PR Closed / Issue Closed / SHA 変化 / 並行 Wait 退避が起きた場合は SkippedStaleState
    const inReviewIssue = makeIssue(
      963,
      ["AI", "status:in-review"],
      KanbanStatus.InReview,
    );
    const validPrep = await reviseHandler.prepare({
      pullRequest: prDto,
      prState: ItemStateVo.Open,
      linkedIssue: inReviewIssue,
      config: makeConfig(),
      reviews: baseReview,
      inlineComments: [],
    });
    assert.ok(validPrep.success && validPrep.data);
    assert.equal(
      validPrep.data.outcome.equals(RevisePrPrepareOutcomeVo.Ready),
      true,
    );

    for (const staleLatest of [
      {
        prState: ItemStateVo.Closed,
        headSha: CommitSha.of(SHA_A),
        linkedIssue: inReviewIssue,
      },
      {
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_B),
        linkedIssue: inReviewIssue,
      },
      {
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_A),
        linkedIssue: { ...inReviewIssue, state: ItemStateVo.Closed },
      },
      {
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_A),
        linkedIssue: makeIssue(963, ["status:wait"], KanbanStatus.Wait),
      },
    ]) {
      const staleCtx = {
        pullRequest: prDto,
        prState: ItemStateVo.Open,
        linkedIssue: inReviewIssue,
        config: makeConfig(),
        reviews: baseReview,
        inlineComments: [],
        reloadLatestState: async () => staleLatest,
      };
      const res = await reviseHandler.apply(
        staleCtx,
        validPrep.data,
        samplePatch,
      );
      assert.ok(res.success && res.data);
      assert.equal(
        res.data.outcome.equals(RevisePrOutcomeVo.SkippedStaleState),
        true,
      );
    }
    assert.deepEqual(pushed, []);
  });
});
