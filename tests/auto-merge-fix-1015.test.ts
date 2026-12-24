import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../core/entities/constants/index.ts";
import { serializeEvaluateGateThinkResult } from "../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  DisplayLocale,
  EvaluateGateOutcomeVo,
  FlagVo,
  HeadCiStateVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  RepositorySlug,
  type RiskImpact,
  type RiskSeverity,
  TextVo,
  TransitionEventVo,
} from "../core/entities/vo/index.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import { PromoteReleaseHandler } from "../src/handler/implement/PromoteReleaseHandler.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IAcceptanceContextLoader } from "../src/router/interfaces/IAcceptanceContextLoader.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";

const REPO = new RepositorySlug("mamepon-developers/toheros");
const SHA_A = "a".repeat(40);
const branchLogic = new BranchLogic();
const kanbanLogic = new KanbanLogic();
const riskLogic = new RiskLogic(kanbanLogic);
const diffGuardrailLogic = new DiffGuardrailLogic();
const configLogic = new ConfigLogic(branchLogic);
const releasePromotionLogic = new ReleasePromotionLogic(
  riskLogic,
  diffGuardrailLogic,
);
const defaultConfig = (locale: "ja" | "en" = "ja") =>
  configLogic.normalizeConfig({ locale });
const makeIssue = (num: number, labels: string[], status: KanbanStatus) => ({
  repository: REPO,
  issueNumber: new IssueNumber(num),
  title: new TextVo(`Issue ${num}`),
  body: new BodyVo("Spec"),
  state: ItemStateVo.Open,
  labels: labels.map((l) => new LabelName(l)),
  status,
  impact: null,
  severity: null,
});

describe("Issue #1015 Fix 1: Gate 2 Wait 復帰と人間 APPROVED + CI green による昇格（A案）", () => {
  it("AcceptanceContextLoader: Wait でも human-decision-required が無ければ review-gate / approve-release を受理し、有れば review-gate をスキップする", async () => {
    const runAcceptance = async (
      stage: string,
      event: ConstructorParameters<typeof TransitionEventVo>[0],
      issueLabels: string[],
    ) => {
      const dir = mkdtempSync(join(tmpdir(), "toheros-1015-acc-"));
      try {
        const eventPath = join(dir, "event.json");
        writeFileSync(
          eventPath,
          JSON.stringify({
            action: event.split(".")[1],
            sender: { login: "mamepon2580", type: "User" },
            pull_request: {
              number: 1013,
              state: "open",
              title: "fix: #960",
              body: "Closes #960",
              mergeable: true,
              mergeable_state: "clean",
              head: { ref: "feature/issue-960", sha: SHA_A },
              base: { ref: "develop" },
              labels: [{ name: "AI" }, { name: LABEL_AUTO_RELEASE_BLOCKED }],
            },
            repository: { default_branch: "develop" },
          }),
        );
        const container = createContainer({
          GITHUB_REPOSITORY: REPO.getValue(),
          GITHUB_EVENT_PATH: eventPath,
          STAGE_PR_NUMBER: "1013",
        });
        container
          .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
          .toConstantValue({
            rest: async <T>(path: string): Promise<T> => {
              if (path.includes("/contents/"))
                return {
                  content: Buffer.from("{}").toString("base64"),
                  encoding: "base64",
                } as T;
              if (path.endsWith("/issues/960"))
                return {
                  number: 960,
                  state: "open",
                  title: "Issue 960",
                  body: "Spec",
                  labels: issueLabels.map((name) => ({ name })),
                } as T;
              if (path.includes("/collaborators/"))
                return { permission: "write" } as T;
              return [] as T;
            },
            graphql: async <T>(): Promise<T> => ({}) as T,
          });
        const loader = container.get<IAcceptanceContextLoader>(
          DI_TYPES.AcceptanceContextLoader,
        );
        return loader.resolveAcceptance({
          stage,
          event: new TransitionEventVo(event),
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    const gate2Reeval = await runAcceptance(
      "review-gate",
      "pull_request.synchronize",
      ["status:wait"],
    );
    assert.equal(gate2Reeval.outcome.getValue(), "accepted");

    const gate2HumanBlocked = await runAcceptance(
      "review-gate",
      "pull_request.synchronize",
      ["status:wait", LABEL_HUMAN_DECISION_REQUIRED],
    );
    assert.equal(gate2HumanBlocked.outcome.getValue(), "skipped_unmatched");

    const humanApproveFromWait = await runAcceptance(
      "approve-release",
      "pull_request_review.submitted",
      ["status:wait"],
    );
    assert.notEqual(
      humanApproveFromWait.outcome.getValue(),
      "skipped_unmatched",
    );
    assert.notEqual(
      humanApproveFromWait.outcome.getValue(),
      "skipped_untrusted",
    );
  });

  it("PrMergeLogic.evaluateReleasePromotion（A案）: auto-release:blocked でも headCiState=succeeded なら昇格許可し、failed なら明確な理由で保留する", () => {
    const logic = releasePromotionLogic;
    const blockedLabels = [
      new LabelName("AI"),
      new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
    ];

    const okWithCi = logic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(960),
      prState: ItemStateVo.Open,
      prLabels: blockedLabels,
      locale: DisplayLocale.Ja.getValue(),
      headCiState: HeadCiStateVo.Succeeded,
    });
    assert.equal(okWithCi.shouldPromote.getValue(), true);
    assert.equal(okWithCi.escalateToWait.getValue(), false);

    const holdWhenCiFailed = logic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(960),
      prState: ItemStateVo.Open,
      prLabels: blockedLabels,
      locale: DisplayLocale.Ja.getValue(),
      headCiState: HeadCiStateVo.Failed,
    });
    assert.equal(holdWhenCiFailed.shouldPromote.getValue(), false);
    assert.equal(holdWhenCiFailed.escalateToWait.getValue(), true);
    assert.match(holdWhenCiFailed.reason.getValue(), /auto-release:blocked/);
  });

  it("PromoteReleaseHandler（A案）: Wait + auto-release:blocked の PR でも人間 APPROVED かつ CI succeeded ならマージして auto-release:eligible へ更新し Release に遷移する", async () => {
    const gateLabelUpdates: boolean[] = [];
    const syncedStatuses: string[] = [];
    let mergedCount = 0;

    const handler = new PromoteReleaseHandler(
      configLogic,
      releasePromotionLogic,
      diffGuardrailLogic,
      { hasConfiguredAuth: () => false } as never,
      { runAgent: async () => {} } as never,
      {
        postWaitComment: async () => {},
        postComment: async () => {},
        closeIssue: async () => {},
      } as never,
      {
        squashMerge: async () => {
          mergedCount++;
        },
        setAutoReleaseGateLabel: async (
          _r: unknown,
          _p: unknown,
          ok: boolean,
        ) => {
          gateLabelUpdates.push(ok);
        },
        postComment: async () => {},
      } as never,
      {
        syncIssueLabels: async (input: { status: KanbanStatus }) => {
          syncedStatuses.push(input.status.getValue());
        },
      } as never,
      {
        run: () => {},
        capture: () => "",
        setupPackageManager: () => {},
        runQualityGates: () => {},
      } as never,
      {} as never,
      undefined,
      undefined,
      new VersionLogic(),
      new StateTransitionLogic(),
      branchLogic,
    );

    const ctx = {
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(1013),
        linkedIssueNumber: new IssueNumber(960),
        headBranch: new BranchName("feature/issue-960"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("fix: #960"),
        body: new BodyVo("Closes #960"),
        labels: [
          new LabelName("AI"),
          new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
        ],
        headSha: CommitSha.of(SHA_A),
      },
      prState: ItemStateVo.Open,
      linkedIssue: makeIssue(960, ["status:wait"], KanbanStatus.Wait),
      config: defaultConfig("ja"),
      defaultBranch: new BranchName("develop"),
      mergeable: true,
      mergeableState: "clean",
      headCiState: HeadCiStateVo.Succeeded,
      reloadLatestState: async () => ({
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_A),
        approvedCommitId: CommitSha.of(SHA_A),
        linkedIssue: makeIssue(960, ["status:wait"], KanbanStatus.Wait),
        prLabels: [
          new LabelName("AI"),
          new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
        ],
        prMerged: new FlagVo(false),
        headCiState: HeadCiStateVo.Succeeded,
      }),
      loadParentAdvanceContext: null,
      loadCrossRepoParentTarget: null,
      readWorkspaceFile: null,
    };

    const prep = await handler.prepare(ctx);
    assert.equal(prep.success, true);
    assert.equal(
      prep.data?.outcome.equals(PromoteReleasePrepareOutcomeVo.ReadyDirect),
      true,
    );

    assert.ok(prep.data);
    const applied = await handler.apply(
      {
        ...ctx,
        mergeable: new FlagVo(true),
        mergeableState: null,
      },
      prep.data,
      null,
    );
    assert.equal(applied.success, true);
    assert.equal(
      applied.data?.outcome.equals(PromoteReleaseOutcomeVo.Merged),
      true,
    );
    assert.equal(mergedCount, 1);
    assert.deepEqual(gateLabelUpdates, [true]);
    assert.deepEqual(syncedStatuses, ["release"]);
  });

  it("PromoteReleaseHandler（A案）: Wait + auto-release:blocked の PR で外部 CI が failed の場合、無言スキップせず保留理由をコメント投稿する", async () => {
    const waitComments: string[] = [];
    const handler = new PromoteReleaseHandler(
      configLogic,
      releasePromotionLogic,
      diffGuardrailLogic,
      { hasConfiguredAuth: () => false } as never,
      { runAgent: async () => {} } as never,
      {
        postWaitComment: async (_r: unknown, _n: unknown, reason: string) => {
          waitComments.push(reason);
        },
        postComment: async () => {},
        closeIssue: async () => {},
      } as never,
      {
        squashMerge: async () => {},
        setAutoReleaseGateLabel: async () => {},
        postComment: async () => {},
      } as never,
      {
        syncIssueLabels: async () => {},
      } as never,
      {
        run: () => {},
        capture: () => "",
        setupPackageManager: () => {},
        runQualityGates: () => {},
      } as never,
      {} as never,
      undefined,
      undefined,
      new VersionLogic(),
      new StateTransitionLogic(),
      branchLogic,
    );

    const ctx = {
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(1013),
        linkedIssueNumber: new IssueNumber(960),
        headBranch: new BranchName("feature/issue-960"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("fix: #960"),
        body: new BodyVo("Closes #960"),
        labels: [
          new LabelName("AI"),
          new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
        ],
        headSha: CommitSha.of(SHA_A),
      },
      prState: ItemStateVo.Open,
      linkedIssue: makeIssue(960, ["status:wait"], KanbanStatus.Wait),
      config: defaultConfig("ja"),
      defaultBranch: new BranchName("develop"),
      mergeable: true,
      mergeableState: "clean",
      headCiState: HeadCiStateVo.Failed,
      reloadLatestState: async () => ({
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_A),
        approvedCommitId: CommitSha.of(SHA_A),
        linkedIssue: makeIssue(960, ["status:wait"], KanbanStatus.Wait),
        prLabels: [
          new LabelName("AI"),
          new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
        ],
        prMerged: new FlagVo(false),
        headCiState: HeadCiStateVo.Failed,
      }),
      loadParentAdvanceContext: null,
      loadCrossRepoParentTarget: null,
      readWorkspaceFile: null,
    };

    const prep = await handler.prepare(ctx);
    assert.equal(prep.success, true);
    assert.ok(prep.data);
    assert.equal(
      prep.data.outcome.equals(PromoteReleasePrepareOutcomeVo.EscalatedWait),
      true,
    );

    const applied = await handler.apply(
      { ...ctx, mergeable: new FlagVo(true), mergeableState: null },
      prep.data,
      null,
    );
    assert.equal(applied.success, true);
    assert.equal(
      applied.data?.outcome.equals(PromoteReleaseOutcomeVo.EscalatedWait),
      true,
    );
    assert.equal(waitComments.length, 1);
    assert.match(waitComments[0] ?? "", /CI が成功していません/);
  });
});

describe("Issue #1015 Fix 2: Head CI 判定での Toheros 自身ワークフロー除外と review-gate.yml 重複起動防止", () => {
  it("GitHubPullRequestApi: call-review-gate / Apply の cancelled・in_progress や reusable-*.yml 実行を無視し、外部 CI の成否のみで判定する", async () => {
    const makeApi = (
      checkRuns: Array<Record<string, unknown>>,
      runPayloads: Record<string, Record<string, unknown>> = {},
    ) => {
      const api = new GitHubPullRequestApi(
        {
          rest: async <T>(path: string): Promise<T> => {
            if (path.endsWith("/pulls/1013"))
              return { head: { sha: SHA_A } } as T;
            if (path.includes("/check-runs"))
              return {
                total_count: checkRuns.length,
                check_runs: checkRuns,
              } as T;
            if (path.includes("/actions/runs/")) {
              const id = path.split("/actions/runs/")[1] ?? "";
              return (runPayloads[id] ?? {}) as T;
            }
            return { state: "pending", total_count: 0 } as T;
          },
          graphql: async <T>() => ({}) as T,
        },
        { GITHUB_RUN_ID: "900", GITHUB_APP_SLUG: "toheros-app" },
      );
      api.sleep = async () => {};
      return api;
    };

    // 1. call-review-gate / Apply が cancelled・in_progress、reusable-approve-release 経由ジョブが in_progress でも外部 CI が success なら Succeeded
    const apiOk = makeApi(
      [
        {
          name: "call-review-gate / Apply",
          status: "completed",
          conclusion: "cancelled",
          details_url: "https://github.com/a/b/actions/runs/501/job/1",
        },
        {
          name: "call-review-gate / Think",
          status: "in_progress",
          conclusion: null,
          details_url: "https://github.com/a/b/actions/runs/502/job/2",
        },
        {
          name: "custom-gate-job",
          status: "in_progress",
          conclusion: null,
          details_url: "https://github.com/a/b/actions/runs/503/job/3",
        },
        {
          name: "toheros/gate2",
          status: "completed",
          conclusion: "neutral",
          app: { slug: "toheros-app" },
        },
        {
          name: "Unit Tests",
          status: "completed",
          conclusion: "success",
          details_url: "https://github.com/a/b/actions/runs/600/job/1",
        },
      ],
      {
        "503": {
          name: "2. AI Review Gate",
          path: ".github/workflows/review-gate.yml",
        },
        "600": {
          name: "CI",
          path: ".github/workflows/ci.yml",
        },
      },
    );

    assert.equal(
      await apiOk.isHeadCiSucceeded(REPO, new PullRequestNumber(1013)),
      true,
    );
    const stateOk = await apiOk.waitForHeadCiState(
      REPO,
      new PullRequestNumber(1013),
    );
    assert.equal(stateOk.equals(HeadCiStateVo.Succeeded), true);

    // 2. 外部 CI (Unit Tests) が cancelled / failure の場合は Failed として正しくブロックする
    const apiExternalFailed = makeApi(
      [
        {
          name: "call-review-gate / Apply",
          status: "completed",
          conclusion: "cancelled",
          details_url: "https://github.com/a/b/actions/runs/501/job/1",
        },
        {
          name: "Unit Tests",
          status: "completed",
          conclusion: "cancelled",
          details_url: "https://github.com/a/b/actions/runs/601/job/1",
        },
      ],
      {
        "601": {
          name: "CI",
          path: ".github/workflows/ci.yml",
        },
      },
    );
    assert.equal(
      await apiExternalFailed.isHeadCiSucceeded(
        REPO,
        new PullRequestNumber(1013),
      ),
      false,
    );
    const stateFailed = await apiExternalFailed.waitForHeadCiState(
      REPO,
      new PullRequestNumber(1013),
    );
    assert.equal(stateFailed.equals(HeadCiStateVo.Failed), true);
  });

  it("review-gate.yml（本体および caller-repo テンプレート）: opened は ai/issue-* のみに限定し、カスタムブランチでの opened + labeled 二重起動を防ぐ", () => {
    for (const rel of [
      ".github/workflows/review-gate.yml",
      "templates/caller-repo/child/.github/workflows/review-gate.yml",
    ]) {
      const content = readFileSync(
        join(import.meta.dirname, "..", rel),
        "utf8",
      );
      assert.match(
        content,
        /github\.event\.action == 'opened'\s*&&\s*startsWith\(github\.head_ref,\s*'ai\/issue-'\)/,
        `${rel} must restrict pull_request.opened to ai/issue-* branches`,
      );
      assert.match(
        content,
        /github\.event\.action == 'synchronize'/,
        `${rel} must handle pull_request.synchronize`,
      );
    }
  });
});

describe("Issue #1015 Fix 3: 早期 Approve 時の InReview 維持とマージ済み PR への遅延 Gate 3 誤投稿防止", () => {
  it("PromoteReleaseHandler: CI pending 中の早期 Approve（blocked 無し・eligible 未付与）では保留コメントのみ投稿し、InReview を Wait へ落とさない", async () => {
    const syncedStatuses: string[] = [];
    const gateLabelUpdates: boolean[] = [];
    const postedComments: string[] = [];
    const waitComments: string[] = [];

    const handler = new PromoteReleaseHandler(
      configLogic,
      releasePromotionLogic,
      diffGuardrailLogic,
      { hasConfiguredAuth: () => false } as never,
      { runAgent: async () => {} } as never,
      {
        postWaitComment: async (_r: unknown, _n: unknown, body: string) => {
          waitComments.push(body);
        },
        postComment: async (_r: unknown, _n: unknown, body: string) => {
          postedComments.push(body);
        },
        closeIssue: async () => {},
      } as never,
      {
        mergePullRequest: async () => {},
        setAutoReleaseGateLabel: async (
          _r: unknown,
          _p: unknown,
          ok: boolean,
        ) => {
          gateLabelUpdates.push(ok);
        },
        postComment: async () => {},
      } as never,
      {
        syncIssueLabels: async (input: { status: KanbanStatus }) => {
          syncedStatuses.push(input.status.getValue());
        },
      } as never,
      {
        run: () => {},
        capture: () => "",
        setupPackageManager: () => {},
        runQualityGates: () => {},
      } as never,
      {} as never,
      undefined,
      undefined,
      new VersionLogic(),
      new StateTransitionLogic(),
      branchLogic,
    );

    const ctx = {
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(987),
        linkedIssueNumber: new IssueNumber(950),
        headBranch: new BranchName("feature/issue-950"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("feat: #950"),
        body: new BodyVo("Closes #950"),
        labels: [new LabelName("AI")],
        headSha: CommitSha.of(SHA_A),
      },
      prState: ItemStateVo.Open,
      linkedIssue: makeIssue(
        950,
        ["AI", "status:in-review"],
        KanbanStatus.InReview,
      ),
      config: defaultConfig("ja"),
      defaultBranch: new BranchName("develop"),
      mergeable: true,
      mergeableState: "clean",
      headCiState: HeadCiStateVo.Pending,
      reloadLatestState: async () => ({
        prState: ItemStateVo.Open,
        headSha: CommitSha.of(SHA_A),
        approvedCommitId: CommitSha.of(SHA_A),
        linkedIssue: makeIssue(
          950,
          ["AI", "status:in-review"],
          KanbanStatus.InReview,
        ),
        prLabels: [new LabelName("AI")],
        prMerged: new FlagVo(false),
        headCiState: HeadCiStateVo.Pending,
      }),
      loadParentAdvanceContext: null,
      loadCrossRepoParentTarget: null,
      readWorkspaceFile: null,
    };

    const prep = await handler.prepare(ctx);
    assert.equal(prep.success, true);
    assert.equal(
      prep.data?.outcome.equals(PromoteReleasePrepareOutcomeVo.EscalatedWait),
      true,
    );

    assert.ok(prep.data);
    const applied = await handler.apply(
      {
        ...ctx,
        mergeable: new FlagVo(true),
        mergeableState: null,
      },
      prep.data,
      null,
    );
    assert.equal(applied.success, true);
    assert.equal(
      applied.data?.outcome.equals(PromoteReleaseOutcomeVo.Skipped),
      true,
    );
    assert.deepEqual(syncedStatuses, []);
    assert.deepEqual(gateLabelUpdates, []);
    assert.deepEqual(waitComments, []);
    assert.equal(postedComments.length, 1);
    assert.match(postedComments[0] ?? "", /自動マージを保留しました/);
  });

  it("AutoMergeGate3ContextLoader: イベント発火時は open でも実行時に既に closed/merged なら最新状態を優先し、CI ポーリングや誤コメント投稿を行わず Skipped 終了する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-1015-g3-"));
    try {
      const eventPath = join(dir, "event.json");
      writeFileSync(
        eventPath,
        JSON.stringify({
          action: "labeled",
          label: { name: LABEL_AUTO_RELEASE_ELIGIBLE },
          pull_request: {
            number: 991,
            state: "open",
            title: "feat: #951",
            body: "Closes #951",
            mergeable: true,
            mergeable_state: "clean",
            head: { ref: "feature/issue-951", sha: SHA_A },
            base: { ref: "develop" },
            labels: [
              { name: "AI" },
              { name: LABEL_AUTO_RELEASE_ELIGIBLE },
              { name: "impact:low" },
              { name: "severity:low" },
            ],
          },
          repository: { default_branch: "develop" },
        }),
      );

      let ciPolled = false;
      const postedComments: string[] = [];
      const container = createContainer({
        GITHUB_REPOSITORY: REPO.getValue(),
        GITHUB_EVENT_PATH: eventPath,
        STAGE_PR_NUMBER: "991",
      });
      const basePrApi = container.get<IClientPullRequestApi>(
        DI_TYPES.ClientPullRequestApi,
      );
      container
        .rebind<IClientPullRequestApi>(DI_TYPES.ClientPullRequestApi)
        .toConstantValue({
          ...basePrApi,
          get: async () => ({
            pullRequestNumber: new PullRequestNumber(991),
            state: ItemStateVo.Closed,
            title: new TextVo("feat: #951"),
            body: new BodyVo("Closes #951"),
            headBranch: new BranchName("feature/issue-951"),
            headSha: CommitSha.of(SHA_A),
            baseBranch: new BranchName("develop"),
            labels: [
              new LabelName("AI"),
              new LabelName(LABEL_AUTO_RELEASE_ELIGIBLE),
            ],
            mergeable: new FlagVo(false),
            mergeableState: null,
            merged: new FlagVo(true),
          }),
          waitForHeadCiState: async () => {
            ciPolled = true;
            return HeadCiStateVo.Failed;
          },
          listChangedFiles: async () => {
            throw new Error("should not list files on closed PR");
          },
          countUnresolvedReviewThreads: async () => {
            throw new Error("should not query threads on closed PR");
          },
        });
      container
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          rest: async <T>(path: string): Promise<T> => {
            if (path.endsWith("/issues/951"))
              return {
                number: 951,
                state: "open",
                title: "Issue 951",
                body: "Spec",
                labels: [{ name: "status:release" }],
              } as T;
            if (path.endsWith("/comments")) {
              postedComments.push(path);
            }
            return [] as T;
          },
          graphql: async <T>() => ({}) as T,
        });

      const ctxLoader = container.get<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      );
      const g3Ctx = await ctxLoader.loadAutoMergeGate3Context();
      assert.equal(g3Ctx.prState.equals(ItemStateVo.Closed), true);
      assert.equal(ciPolled, false);

      const g3Handler = container.get<IAutoMergeGate3Handler>(
        DI_TYPES.AutoMergeGate3Handler,
      );
      const res = await g3Handler.handle(g3Ctx);
      assert.equal(res.success, true);
      assert.equal(res.data?.outcome.getValue(), "skipped");
      assert.deepEqual(postedComments, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Issue #1015 Fix 4: Think / Apply 分離構成での Gate 2 監査コメント・リスクラベル・Wait 復帰同期", () => {
  const buildGate2Handler = (opts: {
    judgeJson: Record<string, unknown>;
    comments: string[];
    addedLabels: string[];
    syncedInputs: Array<{
      status: string;
      impact?: string | null;
      severity?: string | null;
    }>;
    gateLabels: boolean[];
  }) =>
    new EvaluateGateHandler(
      riskLogic,
      diffGuardrailLogic,
      kanbanLogic,
      {
        runJson: async () => opts.judgeJson,
      } as never,
      createMockIssuePresenter({
        postComment: async (_r: unknown, _n: unknown, body: string) => {
          opts.comments.push(body);
        },
        postWaitComment: async (_r: unknown, _n: unknown, reason: string) => {
          opts.comments.push(reason);
        },
        removeAiLabel: async () => {},
        addLabels: async (
          _r: unknown,
          _n: unknown,
          labels: readonly (LabelName | string)[],
        ) => {
          for (const l of labels)
            opts.addedLabels.push(typeof l === "string" ? l : l.getValue());
        },
        renderReviewGateComment: (input) =>
          [
            input.verdict.verdictHeader.getValue(),
            input.aiReason.getValue(),
            input.verdict.nextStepGuide.getValue(),
          ].join("\n\n"),
      }),
      createMockPullRequestPresenter({
        setAutoReleaseGateLabel: async (
          _r: unknown,
          _p: unknown,
          ok: boolean,
        ) => {
          opts.gateLabels.push(ok);
        },
        recordCheckRun: async () => true,
      }),
      createMockKanbanPresenter({
        syncIssueLabels: async (input) => {
          opts.syncedInputs.push({
            status: input.status?.getValue() ?? "",
            impact: input.impact?.getValue() ?? null,
            severity: input.severity?.getValue() ?? null,
          });
        },
      }),
      {
        setupPackageManager: () => {},
        runQualityGates: () => {},
      } as never,
      {} as never,
      new VersionLogic(),
      new StateTransitionLogic(),
      new EvaluateGateThinkResultLogic(),
    );

  it("Medium × Medium で Wait 判定になった場合、Think → Serialize → Apply を通じて不許可理由を含む監査コメントとリスクラベルを投稿・同期する", async () => {
    const comments: string[] = [],
      addedLabels: string[] = [],
      syncedInputs: Array<{
        status: string;
        impact?: string | null;
        severity?: string | null;
      }> = [],
      gateLabels: boolean[] = [];

    const handler = buildGate2Handler({
      judgeJson: {
        impact: "Medium",
        severity: "Medium",
        spec_aligned: true,
        reason: "複数コンポーネントに跨る変更のため中リスクと判定しました。",
        version_bump: "patch",
      },
      comments,
      addedLabels,
      syncedInputs,
      gateLabels,
    });

    const ctx = {
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(1013),
        linkedIssueNumber: new IssueNumber(960),
        headBranch: new BranchName("feature/issue-960"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("fix: #960"),
        body: new BodyVo("Closes #960"),
        labels: [new LabelName("AI")],
        headSha: CommitSha.of(SHA_A),
      },
      linkedIssue: makeIssue(
        960,
        ["AI", "status:in-review"],
        KanbanStatus.InReview,
      ),
      config: defaultConfig("ja"),
      numstatOutput: new TextVo("10\t2\tsrc/a.ts"),
      rawDiffOutput: new TextVo(
        "diff --git a/src/a.ts b/src/a.ts\n+const x = 1;",
      ),
      reloadLatestState: async () => ({
        pullRequestState: ItemStateVo.Open,
        pullRequestLabels: [new LabelName("AI")],
        linkedIssue: makeIssue(
          960,
          ["AI", "status:in-review"],
          KanbanStatus.InReview,
        ),
      }),
    };

    const thinkRes = await handler.think(ctx);
    assert.equal(thinkRes.success, true);
    assert.ok(thinkRes.data);
    assert.equal(thinkRes.data.verdict.getValue(), "wait");

    const serialized = JSON.parse(
      serializeEvaluateGateThinkResult(thinkRes.data),
    );
    const applyRes = await handler.apply(ctx, serialized);
    assert.equal(applyRes.success, true);
    assert.equal(
      applyRes.data?.outcome.equals(EvaluateGateOutcomeVo.Evaluated),
      true,
    );
    assert.deepEqual(gateLabels, [false]);
    assert.deepEqual(syncedInputs, [
      { status: "wait", impact: "Medium", severity: "Medium" },
    ]);
    assert.equal(comments.length, 1);
    assert.match(comments[0] ?? "", /複数コンポーネントに跨る変更のため/);
    assert.match(
      comments[0] ?? "",
      /gate2\.riskMatrix で `Medium × Medium` は不許可です/,
    );
  });

  it("Gate 2 起因の Wait（AI ラベル剥奪済み）から新コミット再評価で Low × Low 合格した場合、InReview・AI ラベル・auto-release:eligible をすべて復元する", async () => {
    const comments: string[] = [],
      addedLabels: string[] = [],
      syncedInputs: Array<{
        status: string;
        impact?: string | null;
        severity?: string | null;
      }> = [],
      gateLabels: boolean[] = [];

    const handler = buildGate2Handler({
      judgeJson: {
        impact: "Low",
        severity: "Low",
        spec_aligned: true,
        reason: "軽微な修正のみで仕様に完全整合しています。",
        version_bump: "patch",
      },
      comments,
      addedLabels,
      syncedInputs,
      gateLabels,
    });

    const waitCtx = {
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(1013),
        linkedIssueNumber: new IssueNumber(960),
        headBranch: new BranchName("feature/issue-960"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("fix: #960"),
        body: new BodyVo("Closes #960"),
        labels: [
          new LabelName("AI"),
          new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
        ],
        headSha: CommitSha.of(SHA_A),
      },
      linkedIssue: makeIssue(960, ["status:wait"], KanbanStatus.Wait),
      config: defaultConfig("ja"),
      numstatOutput: new TextVo("3\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(
        "diff --git a/src/a.ts b/src/a.ts\n+const x = 2;",
      ),
      reloadLatestState: async () => ({
        pullRequestState: ItemStateVo.Open,
        pullRequestLabels: [
          new LabelName("AI"),
          new LabelName(LABEL_AUTO_RELEASE_BLOCKED),
        ],
        linkedIssue: makeIssue(960, ["status:wait"], KanbanStatus.Wait),
      }),
    };

    const thinkRes = await handler.think(waitCtx);
    assert.equal(thinkRes.success, true);
    assert.ok(thinkRes.data);
    assert.equal(thinkRes.data.verdict.getValue(), "approve");

    const serialized = JSON.parse(
      serializeEvaluateGateThinkResult(thinkRes.data),
    );
    const applyRes = await handler.apply(waitCtx, serialized);
    assert.equal(applyRes.success, true);
    assert.equal(
      applyRes.data?.outcome.equals(EvaluateGateOutcomeVo.Evaluated),
      true,
    );
    assert.deepEqual(gateLabels, [true]);
    assert.deepEqual(syncedInputs, [
      { status: "inreview", impact: "Low", severity: "Low" },
    ]);
    assert.deepEqual(addedLabels, ["AI"]);
    assert.equal(comments.length, 1);
  });
});
