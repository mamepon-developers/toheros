import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import {
  type IssueContextDto,
  type KanbanLabelSyncRequestDto,
  serializeEvaluateGateThinkResult,
} from "../core/entities/dto/index.ts";
import type { IShellExecutor } from "../core/entities/utility/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  EvaluateGateVerdictVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import type { IEvaluateGateHandler } from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import {
  createEvaluateGateContext,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";

const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);

const harness = (opts: { failGate?: boolean } = {}) => {
  const calls = {
    shell: 0,
    claude: 0,
    writes: [] as string[],
    synced: [] as KanbanLabelSyncRequestDto[],
    comments: [] as string[],
    gateLabels: [] as boolean[],
  };
  const shell = new ShellExecutor({
    runFn: () => {
      calls.shell++;
      if (opts.failGate) throw new Error("lint failed");
    },
    captureFn: () => {
      calls.shell++;
      return "";
    },
  }) as IShellExecutor;
  const claude: IClaudeRepository = {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>() => {
      calls.claude++;
      return {
        impact: "Low",
        severity: "Low",
        spec_aligned: true,
        reason: "ok",
      } as T;
    },
    runAgent: async () => {},
  };
  const kanban = createMockKanbanPresenter({
    async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
      calls.writes.push("kanban");
      calls.synced.push(req);
    },
  });
  const issue = createMockIssuePresenter({
    renderReviewGateComment: () => "ok",
    postComment: async (_r: unknown, _n: unknown, body: string) => {
      calls.writes.push("comment");
      calls.comments.push(body);
    },
    postWaitComment: async (_r: unknown, _n: unknown, body: string) => {
      calls.writes.push("removeAi", "comment");
      calls.comments.push(body);
    },
    removeAiLabel: async () => {
      calls.writes.push("removeAi");
    },
  });
  const pr = createMockPullRequestPresenter({
    setAutoReleaseGateLabel: async (_r: unknown, _p: unknown, e: boolean) => {
      calls.writes.push("gateLabel");
      calls.gateLabels.push(e);
    },
  });
  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
    [DI_TYPES.VersionLogic, VersionLogic],
    [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
    [DI_TYPES.EvaluateGateHandler, EvaluateGateHandler],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  c.bind(DI_TYPES.ClaudeRepository).toConstantValue(claude);
  c.bind(DI_TYPES.KanbanPresenter).toConstantValue(kanban);
  c.bind(DI_TYPES.IssuePresenter).toConstantValue(issue);
  c.bind(DI_TYPES.PullRequestPresenter).toConstantValue(pr);
  c.bind(DI_TYPES.ShellExecutor).toConstantValue(shell);
  c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).to(GitWorkspace);
  const repo = new RepositorySlug("mamepon-developers/toheros");
  const linkedIssue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(891),
    state: ItemStateVo.Open,
    title: new TextVo("Task"),
    body: new BodyVo("Spec"),
    labels: [new LabelName("AI")],
    status: KanbanStatus.InReview,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
  const pullRequest = {
    repository: repo,
    pullRequestNumber: new PullRequestNumber(900),
    linkedIssueNumber: new IssueNumber(891),
    headBranch: new BranchName("feature/issue-891"),
    baseBranch: new BranchName("main"),
    title: new TextVo("feat"),
    body: new BodyVo("Closes #891"),
    labels: [new LabelName("AI")],
    headSha: CommitSha.of(SHA),
  };
  const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({});
  const ctx = createEvaluateGateContext({
    pullRequest,
    linkedIssue,
    config,
    numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
    rawDiffOutput: new TextVo(""),
  });
  return {
    calls,
    ctx,
    gate: c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
  };
};

const artifact = (
  over: {
    sha?: string;
    pr?: number;
    passed?: boolean;
    verdict?: "approve" | "reject" | "wait";
  } = {},
) =>
  JSON.parse(
    serializeEvaluateGateThinkResult({
      prNumber: new PullRequestNumber(over.pr ?? 900),
      headSha: CommitSha.of(over.sha ?? SHA),
      qualityGate: {
        passed: new FlagVo(over.passed ?? true),
        failureDetail: new TextVo(over.passed === false ? "lint failed" : ""),
      },
      verdict: new EvaluateGateVerdictVo(over.verdict ?? "approve"),
    }),
  );

describe("EvaluateGateHandler think / apply", () => {
  it("think は DTO を返し、書き込み系 Presenter を呼ばない", async () => {
    const h = harness();
    const res = await h.gate.think(h.ctx);
    assert.equal(res.success, true);
    assert.equal(res.data?.verdict.getValue(), "approve");
    assert.equal(res.data?.headSha.getValue(), SHA);
    assert.equal(res.data?.qualityGate.passed.getValue(), true);
    assert.equal(h.calls.claude, 1);
    assert.deepEqual(h.calls.writes, []);
  });

  it("think は品質ゲート NG を reject として返し、書き込みしない", async () => {
    const h = harness({ failGate: true });
    const res = await h.gate.think(h.ctx);
    assert.equal(res.success && res.data?.qualityGate.passed.getValue(), false);
    assert.equal(res.success && res.data?.verdict.getValue(), "reject");
    assert.deepEqual(h.calls.writes, []);
  });

  it("apply は品質ゲート NG の結果で失敗処理（Wait 化・ラベル除去・コメント）を行う", async () => {
    const h = harness();
    const res = await h.gate.apply(h.ctx, artifact({ passed: false }));
    assert.equal(res.success, false);
    assert.equal(
      h.calls.synced.at(-1)?.status?.equals(KanbanStatus.Wait),
      true,
    );
    assert.ok(h.calls.writes.includes("removeAi"));
    assert.equal(h.calls.comments.length, 1);
    assert.deepEqual(h.calls.gateLabels, [false]);
  });

  it("apply は approve で InReview 維持・自動リリースラベルを付与する", async () => {
    const h = harness();
    const res = await h.gate.apply(h.ctx, artifact());
    assert.equal(res.success && res.data?.outcome.getValue(), "evaluated");
    assert.deepEqual(h.calls.gateLabels, [true]);
    assert.equal(
      h.calls.synced.at(-1)?.status?.equals(KanbanStatus.InReview),
      true,
    );
  });

  for (const [name, art] of [
    ["head SHA 不一致", artifact({ sha: OTHER_SHA })],
    ["PR 番号不一致", artifact({ pr: 1 })],
    ["artifact 欠落", undefined],
    ["不正スキーマ", { foo: "bar" }],
  ] as const)
    it(`apply は ${name} で書き込まず SkippedStaleState を返す`, async () => {
      const h = harness();
      const res = await h.gate.apply(h.ctx, art);
      assert.equal(res.success, true);
      assert.equal(res.data?.outcome.getValue(), "skipped_stale_state");
      assert.deepEqual(h.calls.writes, []);
    });

  it("apply はシェルを一切実行せず Claude も呼ばない", async () => {
    const h = harness();
    await h.gate.apply(h.ctx, artifact());
    await h.gate.apply(h.ctx, artifact({ passed: false }));
    assert.equal(h.calls.shell, 0);
    assert.equal(h.calls.claude, 0);
  });
});
