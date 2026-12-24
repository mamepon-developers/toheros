import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_HUMAN_DECISION_REQUIRED,
  WaitReasonCategory,
} from "../core/entities/constants/index.ts";
import type {
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IEvaluateGateHandler } from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
} from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { runEvaluateGate } from "./helpers/evaluateGateFlow.ts";
import {
  createDecomposeProjectContext,
  createDeployAndDiscoverContext,
  createEvaluateGateContext,
  createImplementContext,
  createPromoteReleaseContext,
  createWriteSpecContext,
} from "./helpers/mocks.ts";
import { runRevisePrFlow } from "./helpers/revisePrFlow.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros");
const strOf = (l: vo.LabelName | string): string =>
  l instanceof vo.LabelName ? l.getValue() : String(l);

function createHarness(
  initIssue: string[],
  initPr: string[] = ["AI"],
  failRemove = false,
) {
  const issueLabels = [...initIssue],
    prLabels = [...initPr],
    removedCalls: Array<{ targetNumber: number; label: string }> = [],
    comments: string[] = [],
    c = createContainer({});
  const bucketOf = (n: vo.IssueNumber | vo.PullRequestNumber) =>
    n instanceof vo.PullRequestNumber ? prLabels : issueLabels;
  c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncVersionLabel: async () => {},
    syncIssueLabels: async () => {},
    syncIssueKanban: async () => ({ projectItemId: null }),
  });
  const labelApiMock: IClientLabelApi = {
    ensureLabel: async () => {},
    setLabels: async () => {},
    addLabels: async (_r, num, labels) => {
      const b = bucketOf(num);
      for (const n of labels.map(strOf))
        if (!b.some((x) => x.toLowerCase() === n.toLowerCase())) b.push(n);
    },
    removeLabel: async (_r, num, label) => {
      const name = strOf(label);
      removedCalls.push({ targetNumber: num.getValue(), label: name });
      if (failRemove) throw new Error("HTTP 404 Not Found");
      const b = bucketOf(num),
        idx = b.findIndex((x) => x.toLowerCase() === name.toLowerCase());
      if (idx !== -1) b.splice(idx, 1);
    },
    listLabels: async (_r, num) =>
      bucketOf(num).map((n) => new vo.LabelName(n)),
  };
  c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue(
    labelApiMock,
  );
  c.rebind(DI_TYPES.ClientPullRequestLabelApi).toConstantValue(
    labelApiMock as never,
  );
  c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
    getIssue: async (_r: vo.RepositorySlug, num: vo.IssueNumber) => ({
      issueNumber: num,
      nodeId: new vo.TextVo("I_1"),
      labels: issueLabels.map((n) => new vo.LabelName(n)),
    }),
    createComment: async (_r: unknown, _n: unknown, body: string) =>
      void comments.push(body),
    updateBody: async () => {},
    close: async () => {},
  } as unknown as IClientIssueApi);
  c.rebind<IClientPullRequestApi>(
    DI_TYPES.ClientPullRequestApi,
  ).toConstantValue({
    findOpenByHead: async () => null,
    createComment: async () => {},
    requestReviewers: async () => {},
    create: async () => ({
      created: new vo.FlagVo(true),
      pullRequest: {
        pullRequestNumber: new vo.PullRequestNumber(80),
        htmlUrl: new vo.TextVo("https://example.test/pull/80"),
      },
      conflictReason: null,
    }),
  } as unknown as IClientPullRequestApi);
  return {
    c,
    issueLabels,
    prLabels,
    removedCalls,
    comments,
    issuePresenter: c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
    configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    riskLogic: c.get<IRiskLogic>(DI_TYPES.RiskLogic),
  };
}

const mkIssue = (
  num: number,
  labels: readonly string[],
  status: vo.KanbanStatus | null = vo.KanbanStatus.Ready,
): IssueContextDto => ({
  repository: REPO,
  issueNumber: new vo.IssueNumber(num),
  state: vo.ItemStateVo.Open,
  title: new vo.TextVo("Task"),
  body: new vo.BodyVo("## 1. 概要\nSpec"),
  labels: labels.map((l) => new vo.LabelName(l)),
  status,
  impact: vo.RiskImpact.Low,
  severity: vo.RiskSeverity.Medium,
});

const mkPr = (
  prNum: number,
  issueNum: number,
  labels = ["ai-task"],
): PullRequestContextDto => ({
  repository: REPO,
  pullRequestNumber: new vo.PullRequestNumber(prNum),
  linkedIssueNumber: new vo.IssueNumber(issueNum),
  headBranch: new vo.BranchName(`feature/issue-${issueNum}`),
  baseBranch: new vo.BranchName("develop"),
  title: new vo.TextVo("feat: task"),
  body: new vo.BodyVo(`Refs #${issueNum}`),
  labels: labels.map((l) => new vo.LabelName(l)),
});

describe("AI label automatic removal on Wait / human-decision-required (#510)", () => {
  it("removes default AI label once when Issue carries ['AI', 'status:backlog'] on postWaitComment", async () => {
    const h = createHarness(["AI", "status:backlog"]);
    await h.issuePresenter.postWaitComment(
      REPO,
      new vo.IssueNumber(510),
      "Needs human review",
      "ja",
      WaitReasonCategory.GateRejected,
    );
    assert.deepEqual(h.removedCalls, [{ targetNumber: 510, label: "AI" }]);
    assert.equal(h.issueLabels.includes("AI"), false);
    assert.equal(h.issueLabels.includes(LABEL_HUMAN_DECISION_REQUIRED), true);
    assert.equal(h.comments.length, 1);
  });

  it("removes custom config.aiLabel case-insensitively", async () => {
    const h = createHarness(["AI-Task", "status:ready"]);
    await h.issuePresenter.postWaitComment(
      REPO,
      new vo.IssueNumber(511),
      "Custom label",
      "ja",
      WaitReasonCategory.HumanDecisionRequired,
      new vo.LabelName("ai-task"),
    );
    assert.deepEqual(h.removedCalls, [{ targetNumber: 511, label: "AI-Task" }]);
  });

  it("does not call removeLabel when Issue does not carry AI label", async () => {
    const h = createHarness(["status:ready", "impact:low"]);
    await h.issuePresenter.postWaitComment(
      REPO,
      new vo.IssueNumber(512),
      "No AI",
    );
    assert.deepEqual(h.removedCalls, []);
    assert.equal(h.comments.length, 1);
  });

  it("continues posting the Wait comment even if removeLabel fails (404)", async () => {
    const h = createHarness(["AI", "status:inprogress"], ["AI"], true);
    await h.issuePresenter.postWaitComment(
      REPO,
      new vo.IssueNumber(513),
      "Resilient escalation",
    );
    assert.equal(h.removedCalls.length, 1);
    assert.match(h.comments[0] ?? "", /Resilient escalation/);
  });

  it("causes subsequent evaluateGate1 to skipWithoutEscalation once AI label is removed", async () => {
    const h = createHarness([
      "AI",
      "status:ready",
      "impact:low",
      "severity:medium",
    ]);
    const config = h.configLogic.normalizeConfig({});
    await h.issuePresenter.postWaitComment(
      REPO,
      new vo.IssueNumber(514),
      "Escalated",
      "ja",
      WaitReasonCategory.GateRejected,
      config.aiLabel,
    );
    const gate1 = h.riskLogic.evaluateGate1({
      labels: h.issueLabels.map((l) => new vo.LabelName(l)),
      aiLabel: config.aiLabel,
      guardrails: config.guardrails,
      locale: "ja",
    });
    assert.equal(gate1.eligible, false);
    assert.equal(gate1.skipWithoutEscalation, true);
  });

  it("removes custom aiLabel across all Handler Wait/error paths while keeping normal flows and PR labels intact", async () => {
    const bindClaude = (
      h: ReturnType<typeof createHarness>,
      fn: (req: Parameters<IClaudeRepository["runJson"]>[0]) => unknown,
    ) =>
      h.c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
        extractJson: <T>(s: string) => JSON.parse(s) as T,
        runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) =>
          fn(req) as T,
        runAgent: async () => {},
      });

    // 1. Gate1 rejection & ImplementApply failThink
    const h1 = createHarness([
      "ai-task",
      "status:ready",
      "impact:high",
      "severity:high",
    ]);
    const cfg1 = h1.configLogic.normalizeConfig({ aiLabel: "ai-task" });
    const ctx1 = createImplementContext({
      issue: mkIssue(10, h1.issueLabels),
      config: cfg1,
      defaultBranch: new vo.BranchName("develop"),
    });
    const prep1 = await h1.c
      .get<IImplementHandler>(DI_TYPES.ImplementHandler)
      .prepare(ctx1);
    // prepare は書き込まず、apply 側の escalateWait が Wait 遷移（-AI）を行う。
    assert.deepEqual(h1.removedCalls, []);
    assert.ok(prep1.success && prep1.data);
    await h1.c
      .get<IImplementApplyHandler>(DI_TYPES.ImplementApplyHandler)
      .escalateWait(ctx1, prep1.data);
    assert.deepEqual(h1.removedCalls, [{ targetNumber: 10, label: "ai-task" }]);

    const h2 = createHarness(["ai-task", "status:inprogress"], ["ai-task"]),
      sha = new vo.CommitSha("b".repeat(40));
    await h2.c
      .get<IImplementApplyHandler>(DI_TYPES.ImplementApplyHandler)
      .failThink(
        {
          issue: mkIssue(11, h2.issueLabels, vo.KanbanStatus.InProgress),
          config: cfg1,
          defaultBranch: new vo.BranchName("develop"),
        },
        {
          outcome: vo.ImplementPrepareOutcomeVo.Ready,
          workingBranch: new vo.BranchName("feature/issue-11"),
          baseBranch: new vo.BranchName("develop"),
          isProjectBranch: new vo.FlagVo(false),
          lockKey: new vo.TextVo("k"),
          baseSha: sha,
          expectedRemote: null,
          resume: null,
          resumeDiff: new vo.TextVo(""),
          currentIssueBody: new vo.BodyVo("Spec"),
          pullRequestNumber: new vo.PullRequestNumber(80),
          contextJson: new vo.TextVo("{}"),
        },
        "err",
      );
    assert.deepEqual(h2.removedCalls, [{ targetNumber: 11, label: "ai-task" }]);
    assert.deepEqual(h2.prLabels, ["ai-task"]);

    // 2. Gate2: normal pass keeps AI label; hard violation & CI failure remove Issue AI label only
    const h3 = createHarness(["ai-task", "status:inreview"], ["ai-task"]);
    h3.c
      .rebind(DI_TYPES.ShellExecutor)
      .toConstantValue(
        new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
      );
    bindClaude(h3, () => ({
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "OK",
    }));
    const gate = h3.c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
      pr12 = mkPr(81, 12),
      iss12 = mkIssue(12, h3.issueLabels, vo.KanbanStatus.InReview);
    await runEvaluateGate(
      gate,
      createEvaluateGateContext({
        pullRequest: pr12,
        linkedIssue: iss12,
        config: cfg1,
        numstatOutput: new vo.TextVo("2\t1\tsrc/a.ts"),
        rawDiffOutput: new vo.TextVo(""),
      }),
    );
    assert.deepEqual(h3.removedCalls, []);
    await runEvaluateGate(
      gate,
      createEvaluateGateContext({
        pullRequest: pr12,
        linkedIssue: iss12,
        config: cfg1,
        numstatOutput: new vo.TextVo("1\t1\tpackage.json"),
        rawDiffOutput: new vo.TextVo(""),
      }),
    );
    assert.deepEqual(h3.removedCalls, [{ targetNumber: 12, label: "ai-task" }]);
    assert.deepEqual(h3.prLabels, ["ai-task"]);

    const h3Ci = createHarness(["ai-task", "status:inreview"], ["ai-task"]);
    h3Ci.c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: (cmd) => {
          if (cmd.includes("test")) throw new Error("fail");
        },
        captureFn: () => "",
      }),
    );
    await runEvaluateGate(
      h3Ci.c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
      createEvaluateGateContext({
        pullRequest: pr12,
        linkedIssue: iss12,
        config: cfg1,
      }),
    );
    assert.deepEqual(h3Ci.removedCalls, [
      { targetNumber: 12, label: "ai-task" },
    ]);
    assert.deepEqual(h3Ci.prLabels, ["ai-task"]);

    // 3. WriteSpec (#586 normal keeps AI label; catch error removes AI label) & DecomposeProject
    const h4 = createHarness(["ai-task"]);
    let failSpec = false;
    bindClaude(h4, (req) => {
      if (failSpec) throw new Error("timeout");
      if (req.promptFileName?.getValue() === "spec-decider.md") {
        return {
          impact: "Low",
          severity: "Medium",
          needs_human_decision: false,
          reason: "",
        };
      }
      return {
        impact: "Low",
        severity: "Medium",
        needs_human_decision: false,
        overview: "Draft",
      };
    });
    const writer = h4.c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler),
      blank = { ...mkIssue(13, ["ai-task"], null), body: new vo.BodyVo("") };
    await writer.handle(
      createWriteSpecContext({
        issue: blank,
        config: cfg1,
        eventAction: "labeled",
      }),
    );
    assert.deepEqual(h4.removedCalls, []);
    failSpec = true;
    await writer.handle(
      createWriteSpecContext({
        issue: blank,
        config: cfg1,
        eventAction: "labeled",
      }),
    );
    assert.deepEqual(h4.removedCalls, [{ targetNumber: 13, label: "ai-task" }]);

    const h5 = createHarness(["ai-task", "status:taskgroup"]);
    bindClaude(h5, () => ({
      needs_human_decision: true,
      decision_reason: "Split?",
    }));
    await h5.c
      .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
      .handle(
        createDecomposeProjectContext({
          issue: mkIssue(14, h5.issueLabels, vo.KanbanStatus.TaskGroup),
          config: cfg1,
          defaultBranch: new vo.BranchName("develop"),
        }),
      );
    assert.deepEqual(h5.removedCalls, [{ targetNumber: 14, label: "ai-task" }]);

    // 4. RevisePr, PromoteRelease, DeployAndDiscover Wait escalations
    const h6 = createHarness(["ai-task", "status:inreview"], ["ai-task"]);
    await runRevisePrFlow(
      h6.c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler),
      {
        pullRequest: mkPr(82, 15),
        prState: vo.ItemStateVo.Open,
        linkedIssue: mkIssue(15, h6.issueLabels, vo.KanbanStatus.InReview),
        config: h6.configLogic.normalizeConfig({
          aiLabel: "ai-task",
          guardrails: { maxReviewIterations: 1 },
        }),
        reviews: [1, 2].map((id) => ({
          id: new vo.CountVo(id),
          state: vo.PullRequestReviewStateVo.ChangesRequested,
          body: new vo.BodyVo("fix"),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: vo.ClientActorVo.fromPlain({ login: "alice", type: "User" }),
        })),
        inlineComments: [],
      },
    );
    assert.deepEqual(h6.removedCalls, [{ targetNumber: 15, label: "ai-task" }]);
    assert.deepEqual(h6.prLabels, ["ai-task"]);

    const h7 = createHarness(["ai-task", "status:inreview"], ["ai-task"]);
    await runPromoteFlow(
      h7.c.get<IPromoteReleaseHandler>(DI_TYPES.PromoteReleaseHandler),
      createPromoteReleaseContext({
        pullRequest: mkPr(83, 16, ["ai-task", LABEL_AUTO_RELEASE_BLOCKED]),
        prState: vo.ItemStateVo.Open,
        linkedIssue: mkIssue(16, h7.issueLabels, vo.KanbanStatus.InReview),
        config: cfg1,
        defaultBranch: new vo.BranchName("develop"),
      }),
    );
    assert.deepEqual(h7.removedCalls, [{ targetNumber: 16, label: "ai-task" }]);
    assert.deepEqual(h7.prLabels, ["ai-task"]);

    const h8 = createHarness(["ai-task", "status:inreview"]);
    h8.c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: () => {
          throw new Error("smoke failed");
        },
        captureFn: () => "",
      }),
    );
    await h8.c
      .get<IDeployAndDiscoverHandler>(DI_TYPES.DeployAndDiscoverHandler)
      .handle(
        createDeployAndDiscoverContext({
          repository: REPO,
          config: h8.configLogic.normalizeConfig({
            aiLabel: "ai-task",
            commands: { smokeTest: "bash smoke.sh" },
          }),
          releaseTargets: [{ issueNumber: new vo.IssueNumber(17) }],
          openAiBacklogCount: 0,
          recentIssueTitles: [],
        }),
      );
    assert.deepEqual(h8.removedCalls, [{ targetNumber: 17, label: "ai-task" }]);

    // 5. Normal ImplementApply success preserves Issue AI label and attaches PR AI label
    const h9 = createHarness(["ai-task", "status:inprogress"], []);
    h9.c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
      fetchBase: () => {},
      checkoutBranch: () => {},
      checkoutCommit: () => {},
      headSha: () => sha,
      changedFiles: () => ["src/a.ts"],
    } as unknown as IGitWorkspace);
    h9.c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
      applyVerified: () => new vo.CommitSha("c".repeat(40)),
      push: () => {},
    } as unknown as IGitPublisher);
    const applied = await h9.c
      .get<IImplementApplyHandler>(DI_TYPES.ImplementApplyHandler)
      .apply(
        {
          issue: mkIssue(18, h9.issueLabels, vo.KanbanStatus.InProgress),
          config: cfg1,
          defaultBranch: new vo.BranchName("develop"),
        },
        {
          outcome: vo.ImplementPrepareOutcomeVo.Ready,
          workingBranch: new vo.BranchName("feature/issue-18"),
          baseBranch: new vo.BranchName("develop"),
          isProjectBranch: new vo.FlagVo(false),
          lockKey: new vo.TextVo("k"),
          baseSha: sha,
          expectedRemote: null,
          resume: null,
          resumeDiff: new vo.TextVo(""),
          currentIssueBody: new vo.BodyVo("## 1. 概要\nSpec"),
          pullRequestNumber: null,
          contextJson: new vo.TextVo("{}"),
        },
        {
          artifact: {
            baseSha: sha,
            patch: new vo.TextVo(
              "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1,2 @@\n export const a = 1;\n+export const b = 2;\n",
            ),
            changedFiles: [new vo.TextVo("src/a.ts")],
            modeChanges: [],
          },
          thinkResult: {
            schemaVersion: new vo.PositiveIntVo(1),
            status: vo.ThinkResultStatusVo.Success,
            qualityGates: [
              {
                name: new vo.TextVo("quality-gates"),
                passed: new vo.FlagVo(true),
              },
            ],
            acceptanceCriteria: [],
          },
          resultJson: new vo.TextVo("{}"),
          verifiedChecklistIndices: [],
          unmetRequiredIndices: [],
          qualityGateErrorMessage: null,
          revisionSummary: null,
        },
      );
    assert.equal(
      applied.success && applied.data?.outcome.getValue(),
      "implemented",
    );
    assert.deepEqual(h9.removedCalls, []);
    assert.deepEqual(h9.prLabels, ["ai-task"]);
  });
});
