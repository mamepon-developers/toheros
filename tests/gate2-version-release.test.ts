import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BranchName,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import { PromoteReleaseHandler } from "../src/handler/implement/PromoteReleaseHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import { runEvaluateGate } from "./helpers/evaluateGateFlow.ts";
import {
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

const repo = new RepositorySlug("o/r"),
  kanban = new KanbanLogic(),
  configLogic = new ConfigLogic(new BranchLogic());

const buildGate = (opts: { judge: unknown; failBase?: boolean }) => {
  const log = {
    versionPr: [] as string[],
    versionIssue: [] as string[],
    created: [] as string[],
    bases: [] as string[],
    statuses: [] as string[],
    gateLabels: [] as boolean[],
  };
  const prPresenter = createMockPullRequestPresenter({
    setAutoReleaseGateLabel: async (_r: unknown, _p: unknown, e: boolean) => {
      log.gateLabels.push(e);
    },
    syncVersionLabel: async (
      _r: unknown,
      _p: unknown,
      b: { toLabel(): string },
    ) => {
      log.versionPr.push(b.toLabel());
    },
    listTags: async () => ["v1.0.0"],
    remoteBranchExists: async () => false,
    createRemoteBranchFromBase: async (_r: unknown, b: BranchName) => {
      log.created.push(b.getValue());
      return { created: true };
    },
    updatePullRequestBase: async (_r: unknown, _p: unknown, b: BranchName) => {
      if (opts.failBase) throw new Error("base 切替が競合しました");
      log.bases.push(b.getValue());
    },
  });
  const handler = new EvaluateGateHandler(
    new RiskLogic(kanban),
    new DiffGuardrailLogic(),
    kanban,
    { runJson: async () => opts.judge } as never,
    createMockIssuePresenter({
      postComment: async () => {},
      postWaitComment: async () => {},
      renderReviewGateComment: () => "c",
    }),
    prPresenter,
    createMockKanbanPresenter({
      syncIssueLabels: async (r) => {
        log.statuses.push(r.status?.getValue() ?? "-");
      },
      syncVersionLabel: async (
        _r: unknown,
        _i: unknown,
        b: { toLabel(): string },
      ) => {
        log.versionIssue.push(b.toLabel());
      },
    }),
    { setupPackageManager() {}, runQualityGates() {} } as never,
    {} as never,
    new VersionLogic(),
    new StateTransitionLogic(),
    new EvaluateGateThinkResultLogic(),
  );
  const ctx = (labels: string[]) =>
    ({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(5),
        linkedIssueNumber: new IssueNumber(1),
        headBranch: new BranchName("feature/issue-1"),
        baseBranch: new BranchName("feature/tag-1.0.1"),
        title: new (class {
          getValue = () => "t";
        })(),
        body: { getValue: () => "" },
        labels: labels.map((l) => new LabelName(l)),
      },
      linkedIssue: {
        repository: repo,
        issueNumber: new IssueNumber(1),
        state: ItemStateVo.Open,
        title: { getValue: () => "t" },
        body: { getValue: () => "" },
        labels: ["AI", ...labels].map((l) => new LabelName(l)),
        status: KanbanStatus.InReview,
        impact: null,
        severity: null,
      },
      config: configLogic.normalizeConfig({}),
      numstatOutput: new TextVo("1\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
      defaultBranch: new BranchName("develop"),
    }) as never;
  return { handler, ctx, log };
};
const judge = (bump: string) => ({
  impact: "Low",
  severity: "Low",
  spec_aligned: true,
  version_bump: bump,
  reason: "ok",
});

describe("EvaluateGateHandler: version 影響度の検証 (#626)", () => {
  it("patch → minor の昇格相当の判定でも think / apply はラベル・base を変更しない", async () => {
    const { handler, ctx, log } = buildGate({ judge: judge("minor") });
    const res = await runEvaluateGate(handler, ctx(["AI", "version:patch"]));
    assert.equal(res.success, true);
    assert.deepEqual(log.versionPr, []);
    assert.deepEqual(log.versionIssue, []);
    assert.deepEqual(log.created, []);
    assert.deepEqual(log.bases, []);
  });
  it("降格（minor → patch）は行わない", async () => {
    const { handler, ctx, log } = buildGate({ judge: judge("patch") });
    const res = await runEvaluateGate(handler, ctx(["AI", "version:minor"]));
    assert.equal(
      (res.success ? res.data : undefined)?.promotedVersionBump,
      undefined,
    );
    assert.deepEqual(log.versionPr, []);
    assert.deepEqual(log.bases, []);
  });
  it("base 切替の失敗設定でも think / apply は base 切替を試みず InReview へ進める", async () => {
    const { handler, ctx, log } = buildGate({
      judge: judge("major"),
      failBase: true,
    });
    await runEvaluateGate(handler, ctx(["AI", "version:patch"]));
    assert.ok(log.statuses.includes(KanbanStatus.InReview.getValue()));
    assert.equal(log.gateLabels.at(-1), true);
  });
});

describe("PromoteReleaseHandler: リリース候補 PR 作成 (#626)", () => {
  const run = async (head: string, base: string) => {
    const calls: {
      headBranch: string;
      baseBranch: string;
      version: string;
      reviewers?: readonly string[];
      bump: string;
    }[] = [];
    const handler = new PromoteReleaseHandler(
      configLogic as never,
      new ReleasePromotionLogic(
        new RiskLogic(kanban),
        new DiffGuardrailLogic(),
      ),
      {} as never,
      { hasConfiguredAuth: () => true } as never,
      {} as never,
      { postWaitComment: async () => {}, closeIssue: async () => {} } as never,
      {
        squashMerge: async () => {},
        setAutoReleaseGateLabel: async () => {},
        createOrUpdateReleaseCandidatePr: async (
          _r: unknown,
          i: {
            headBranch: BranchName;
            baseBranch: BranchName;
            version: string;
            reviewers?: readonly string[];
            bump: { getValue(): string };
          },
        ) => {
          calls.push({
            headBranch: i.headBranch.getValue(),
            baseBranch: i.baseBranch.getValue(),
            version: i.version,
            reviewers: i.reviewers,
            bump: i.bump.getValue(),
          });
          return { pullRequestNumber: new PullRequestNumber(9), htmlUrl: "" };
        },
      } as never,
      { syncIssueLabels: async () => {} } as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      new VersionLogic(),
      new StateTransitionLogic(),
      new BranchLogic(),
    );
    const ctx = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(5),
        linkedIssueNumber: new IssueNumber(1),
        headBranch: new BranchName(head),
        baseBranch: new BranchName(base),
        title: { getValue: () => "feat" },
        body: { getValue: () => "" },
        labels: ["AI", "auto-release:eligible", "version:minor"].map(
          (l) => new LabelName(l),
        ),
      },
      prState: ItemStateVo.Open,
      linkedIssue: null,
      config: configLogic.normalizeConfig({ reviewers: ["alice"] }),
      defaultBranch: new BranchName("develop"),
      mergeable: true,
      mergeableState: "clean",
    };
    await runPromoteFlow(handler, ctx as never);
    return calls;
  };
  it("feature/issue-* が feature/tag-* にマージされるとリリース候補 PR を作成/更新する", async () => {
    const calls = await run("feature/issue-1", "feature/tag-1.1.0");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.headBranch, "feature/tag-1.1.0");
    assert.equal(calls[0]?.baseBranch, "develop");
    assert.equal(calls[0]?.version, "1.1.0");
    assert.equal(calls[0]?.bump, "minor");
    assert.deepEqual(calls[0]?.reviewers, ["alice"]);
  });
  it("develop 向けのマージではリリース候補 PR を作らない", async () => {
    assert.equal((await run("feature/issue-1", "develop")).length, 0);
  });
});
