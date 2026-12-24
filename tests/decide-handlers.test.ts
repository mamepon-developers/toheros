import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_NONE,
} from "../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../core/entities/constants/WaitReasonConst.ts";
import type {
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CountVo,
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
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildDecideContainer } from "../src/di.config.ts";
import { DECISION_RESULT_FILENAME } from "../src/handler/implement/ImplementDecideHandler.ts";
import type { IImplementDecideHandler } from "../src/handler/interfaces/IImplementDecideHandler.ts";
import type { IReviseDecideHandler } from "../src/handler/interfaces/IReviseDecideHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IActionOutputPresenter } from "../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";

const ROOT = resolve(import.meta.dirname, "..");

import {
  createImplementContext,
  createMockActionOutputPresenter,
} from "./helpers/mocks.ts";

describe("Layer 3 Decide prompts, handlers, and buildDecideContainer (#632)", () => {
  const repo = new RepositorySlug("mamepon-developers/toheros");
  const baseBranch = new BranchName("develop");

  const makeHarness = () => {
    const c = buildDecideContainer({});
    let nextJson: unknown = {};
    let throwErr: Error | null = null;
    const calls: Array<Parameters<IClaudeRepository["runJson"]>[0]> = [];
    const actionOutputs: Array<
      Parameters<IActionOutputPresenter["writeOutputs"]>[0]
    > = [];

    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
        calls.push(req);
        if (throwErr) throw throwErr;
        return nextJson as T;
      },
      runAgent: async () => {
        throw new Error("runAgent must never be called by Decide handlers");
      },
    });
    c.rebind<IActionOutputPresenter>(
      DI_TYPES.ActionOutputPresenter,
    ).toConstantValue(
      createMockActionOutputPresenter({
        formatOutputs: (o) => JSON.stringify(o),
        writeOutputs: (o) => {
          actionOutputs.push(o);
        },
      }),
    );

    return {
      c,
      calls,
      actionOutputs,
      configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
      implementDecider: c.get<IImplementDecideHandler>(
        DI_TYPES.ImplementDecideHandler,
      ),
      reviseDecider: c.get<IReviseDecideHandler>(DI_TYPES.ReviseDecideHandler),
      setJson: (v: unknown) => {
        throwErr = null;
        nextJson = v;
      },
      setError: (err: Error) => {
        throwErr = err;
      },
    };
  };

  const makeReadyIssue = (
    labels: string[] = ["AI", "impact:low", "severity:low", "status:ready"],
  ): IssueContextDto => ({
    repository: repo,
    issueNumber: new IssueNumber(632),
    state: ItemStateVo.Open,
    title: new TextVo("feat: add decide handler"),
    body: new BodyVo("## 1. 概要\n明確な仕様"),
    labels: labels.map((l) => new LabelName(l)),
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  });

  const makePrCtx = (): PullRequestContextDto => ({
    repository: repo,
    pullRequestNumber: new PullRequestNumber(88),
    linkedIssueNumber: new IssueNumber(632),
    headBranch: new BranchName("feature/issue-632"),
    baseBranch,
    title: new TextVo("feat: #632"),
    body: new BodyVo("Refs #632"),
    labels: [new LabelName("AI")],
  });

  it("implement-decider.md / revise-decider.md が親 Issue 第6章の JSON スキーマ・空 reason・OUTPUT_LANGUAGE ルールを持つ", () => {
    const implPrompt = readFileSync(
      join(ROOT, "prompts", "implement-decider.md"),
      "utf8",
    );
    for (const key of [
      '"can_implement"',
      '"should_wait"',
      '"touches_protected_paths"',
      '"estimated_impact"',
      '"estimated_severity"',
      '"candidate_paths"',
      '"reason": ""',
      "{{OUTPUT_LANGUAGE}}",
      "1〜2 文",
    ]) {
      assert.ok(implPrompt.includes(key), `implement-decider missing ${key}`);
    }

    const revPrompt = readFileSync(
      join(ROOT, "prompts", "revise-decider.md"),
      "utf8",
    );
    for (const key of [
      '"can_revise"',
      '"should_wait"',
      '"touches_protected_paths"',
      '"candidate_paths"',
      '"reason": ""',
      "{{OUTPUT_LANGUAGE}}",
      "1〜2 文",
    ]) {
      assert.ok(revPrompt.includes(key), `revise-decider missing ${key}`);
    }
  });

  it("ImplementDecideHandler: haiku・ツール無し・1ターンで呼び出し、Logic 統合結果と decision-result.json を出力する", async () => {
    const h = makeHarness();
    const dir = mkdtempSync(join(tmpdir(), "decide-impl-"));
    try {
      const config = h.configLogic.normalizeConfig({
        guardrails: { protectedGlobs: [".github/**", "src/repository/**"] },
      });
      h.setJson({
        can_implement: true,
        should_wait: false,
        touches_protected_paths: false,
        estimated_impact: "Low",
        estimated_severity: "Medium",
        candidate_paths: ["src/handler/implement/ImplementDecideHandler.ts"],
        reason: "",
      });

      const res = await h.implementDecider.decide(
        createImplementContext({
          issue: makeReadyIssue(),
          config,
          defaultBranch: baseBranch,
          artifactDir: dir,
          issueComments: [
            {
              body: new BodyVo("⏸️ **Wait**"),
              user: ClientActorVo.fromPlain({
                login: "toheros[bot]",
                type: "Bot",
              }),
            },
            {
              body: new BodyVo("仕様 A で進めてください"),
              user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
              authorAssociation: new AuthorAssociationVo("MEMBER"),
              createdAt: new TextVo("2026-12-14T00:00:00Z"),
            },
          ],
        }),
      );

      assert.equal(res.success, true);
      assert.equal(res.data?.outcome, "proceed");
      assert.equal(res.data?.decision.proceed.getValue(), true);
      assert.equal(res.data?.decision.reason.getValue(), "");
      assert.equal(h.calls.length, 1);
      assert.equal(
        h.calls[0]?.promptFileName?.getValue(),
        "implement-decider.md",
      );
      assert.equal(h.calls[0]?.tools?.getValue(), CLAUDE_TOOLS_NONE);
      assert.equal(h.calls[0]?.maxTurns?.getValue(), CLAUDE_MAX_TURNS_TOOLLESS);
      assert.equal(h.calls[0]?.model?.getValue(), "haiku");
      assert.match(
        String(
          h.calls[0]?.variables?.get("WAIT_RESUME_ANSWERS")?.getValue() ?? "",
        ),
        /仕様 A で進めてください/,
      );
      assert.deepEqual(h.actionOutputs.at(-1), { outcome: "proceed" });

      const written = JSON.parse(
        readFileSync(join(dir, DECISION_RESULT_FILENAME), "utf8"),
      ) as { outcome: string; estimatedSeverity: string; bypassed: boolean };
      assert.equal(written.outcome, "proceed");
      assert.equal(written.estimatedSeverity, "Medium");
      assert.equal(written.bypassed, false);

      // candidate_paths が protectedGlobs に一致する場合は touches_protected_paths:false でも安全側で wait
      h.setJson({
        can_implement: true,
        should_wait: false,
        touches_protected_paths: false,
        estimated_impact: "Low",
        estimated_severity: "Low",
        candidate_paths: ["src/repository/implement/ClaudeRepositoryImpl.ts"],
        reason: "",
      });
      const protRes = await h.implementDecider.decide({
        issue: makeReadyIssue(),
        config,
        defaultBranch: baseBranch,
      });
      assert.ok(protRes.success && protRes.data);
      assert.equal(protRes.data.outcome, "wait");
      assert.equal(
        protRes.data.evaluation.waitReason,
        WaitReasonCategory.HumanDecisionRequired,
      );
      assert.deepEqual(
        protRes.data.protectedCandidatePaths.map((p) => p.getValue()),
        ["src/repository/implement/ClaudeRepositoryImpl.ts"],
      );

      // 推定リスク引き上げで gate1.riskMatrix 外になった場合も wait
      h.setJson({
        can_implement: true,
        should_wait: false,
        touches_protected_paths: false,
        estimated_impact: "High",
        estimated_severity: "Low",
        candidate_paths: [],
        reason: "",
      });
      const highRes = await h.implementDecider.decide({
        issue: makeReadyIssue(),
        config,
        defaultBranch: baseBranch,
      });
      assert.ok(highRes.success && highRes.data);
      assert.equal(highRes.data.outcome, "wait");
      assert.equal(
        highRes.data.evaluation.waitReason,
        WaitReasonCategory.GateRejected,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ReviseDecideHandler: haiku・ツール無し・1ターン・モデル設定上書き・保護パス検出・Wait 退避を統合する", async () => {
    const h = makeHarness();
    const dir = mkdtempSync(join(tmpdir(), "decide-rev-"));
    try {
      const config = h.configLogic.normalizeConfig({
        anthropic: {
          models: { reviseDecider: "sonnet" },
          efforts: { reviseDecider: "low" },
          maxBudgetUsd: { reviseDecider: 0.25 },
        },
        guardrails: { protectedGlobs: [".github/**"] },
      });
      const baseCtx = {
        pullRequest: makePrCtx(),
        prState: ItemStateVo.Open,
        linkedIssue: makeReadyIssue(),
        config,
        artifactDir: new TextVo(dir),
        reviews: [
          {
            id: new CountVo(10),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("関数名を修正してください"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
          },
        ],
        inlineComments: [],
      };

      h.setJson({
        can_revise: true,
        should_wait: false,
        touches_protected_paths: false,
        candidate_paths: ["src/logic/implement/RiskLogic.ts"],
        reason: "",
      });
      const okRes = await h.reviseDecider.decide(baseCtx);
      assert.equal(okRes.success, true);
      assert.equal(okRes.data?.outcome, "proceed");
      assert.equal(h.calls[0]?.promptFileName?.getValue(), "revise-decider.md");
      assert.equal(h.calls[0]?.tools?.getValue(), CLAUDE_TOOLS_NONE);
      assert.equal(h.calls[0]?.maxTurns?.getValue(), CLAUDE_MAX_TURNS_TOOLLESS);
      assert.equal(h.calls[0]?.model?.getValue(), "sonnet");
      assert.equal(h.calls[0]?.effort?.getValue(), "low");
      assert.equal(h.calls[0]?.maxBudgetUsd?.getValue(), 0.25);

      h.setJson({
        can_revise: false,
        should_wait: true,
        touches_protected_paths: false,
        candidate_paths: [".github/workflows/lint.yml"],
        reason: "ワークフロー方針の確認が必要です。",
      });
      const waitRes = await h.reviseDecider.decide(baseCtx);
      assert.ok(waitRes.success && waitRes.data);
      assert.equal(waitRes.data.outcome, "wait");
      assert.equal(waitRes.data.decision.needsHumanDecision.getValue(), true);
      assert.match(waitRes.data.decision.reason.getValue(), /ワークフロー方針/);
      const written = JSON.parse(
        readFileSync(join(dir, DECISION_RESULT_FILENAME), "utf8"),
      ) as { outcome: string; protectedCandidatePaths: string[] };
      assert.equal(written.outcome, "wait");
      assert.deepEqual(written.protectedCandidatePaths, [
        ".github/workflows/lint.yml",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ImplementDecideHandler / ReviseDecideHandler: usageContext（stage / issue / parent / pr）を渡す", async () => {
    const h = makeHarness();
    const dir = mkdtempSync(join(tmpdir(), "decide-usage-"));
    try {
      const config = h.configLogic.normalizeConfig({});
      h.setJson({
        can_implement: true,
        should_wait: false,
        touches_protected_paths: false,
        estimated_impact: "Low",
        estimated_severity: "Low",
        candidate_paths: ["src/a.ts"],
        reason: "",
      });
      await h.implementDecider.decide(
        createImplementContext({
          issue: makeReadyIssue(),
          config,
          defaultBranch: baseBranch,
          artifactDir: dir,
          parentIssueNumber: new IssueNumber(600),
        }),
      );
      const iu = h.calls[0]?.usageContext;
      assert.equal(iu?.stage?.getValue(), "Implement");
      assert.equal(iu?.issueNumber?.getValue(), 632);
      assert.equal(iu?.parentIssueNumber?.getValue(), 600);
      assert.equal(iu?.pullRequestNumber, undefined);

      h.setJson({
        can_revise: true,
        should_wait: false,
        touches_protected_paths: false,
        candidate_paths: ["src/a.ts"],
        reason: "",
      });
      await h.reviseDecider.decide({
        pullRequest: makePrCtx(),
        prState: ItemStateVo.Open,
        linkedIssue: makeReadyIssue(),
        config,
        artifactDir: new TextVo(dir),
        reviews: [
          {
            id: new CountVo(10),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("修正してください"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
          },
        ],
        inlineComments: [],
      });
      const ru = h.calls[1]?.usageContext;
      assert.equal(ru?.stage?.getValue(), "Revise");
      assert.equal(ru?.issueNumber?.getValue(), 632);
      assert.equal(ru?.pullRequestNumber?.getValue(), 88);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ディシジョンモデルの例外・予算超過・スキーマ不正は安全側（outcome: wait）へフォールバックする", async () => {
    const h = makeHarness();
    const config = h.configLogic.normalizeConfig({});
    const implCtx = {
      issue: makeReadyIssue(),
      config,
      defaultBranch: baseBranch,
    };
    const revCtx = {
      pullRequest: makePrCtx(),
      prState: ItemStateVo.Open,
      linkedIssue: makeReadyIssue(),
      config,
      reviews: [
        {
          id: new CountVo(1),
          state: PullRequestReviewStateVo.ChangesRequested,
          body: new BodyVo("Fix"),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
        },
      ],
      inlineComments: [],
    };

    for (const err of [
      new Error("Claude timed out"),
      new Error("error_max_budget_usd exceeded"),
    ]) {
      h.setError(err);
      const r1 = await h.implementDecider.decide(implCtx);
      assert.ok(r1.success && r1.data);
      assert.equal(r1.data.outcome, "wait");
      assert.equal(
        r1.data.evaluation.waitReason,
        WaitReasonCategory.ExecutionError,
      );
      const r2 = await h.reviseDecider.decide(revCtx);
      assert.ok(r2.success && r2.data);
      assert.equal(r2.data.outcome, "wait");
    }

    for (const invalidJson of [
      null,
      "not-an-object",
      { can_implement: "yes" },
      {
        can_implement: true,
        should_wait: false,
        touches_protected_paths: false,
        estimated_impact: "InvalidLevel",
        estimated_severity: "Low",
        candidate_paths: [],
        reason: "",
      },
    ]) {
      h.setJson(invalidJson);
      const r1 = await h.implementDecider.decide(implCtx);
      assert.ok(r1.success && r1.data);
      assert.equal(r1.data.outcome, "wait");
      const r2 = await h.reviseDecider.decide(revCtx);
      assert.ok(r2.success && r2.data);
      assert.equal(r2.data.outcome, "wait");
    }
  });

  it("guardrails.decision.enabled: false の場合は LLM を一切呼ばずに proceed を返す（決定論 NG 時は緩和しない）", async () => {
    const h = makeHarness();
    const disabledCfg = h.configLogic.normalizeConfig({
      guardrails: { decision: { enabled: false } },
    });

    const implRes = await h.implementDecider.decide({
      issue: makeReadyIssue(),
      config: disabledCfg,
      defaultBranch: baseBranch,
    });
    assert.ok(implRes.success && implRes.data);
    assert.equal(implRes.data.outcome, "proceed");
    assert.equal(JSON.parse(implRes.data.resultJson).bypassed, true);

    const revRes = await h.reviseDecider.decide({
      pullRequest: makePrCtx(),
      prState: ItemStateVo.Open,
      linkedIssue: makeReadyIssue(),
      config: disabledCfg,
      reviews: [
        {
          id: new CountVo(2),
          state: PullRequestReviewStateVo.ChangesRequested,
          body: new BodyVo("Fix typo"),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
        },
      ],
      inlineComments: [],
    });
    assert.ok(revRes.success && revRes.data);
    assert.equal(revRes.data.outcome, "proceed");
    assert.equal(h.calls.length, 0);

    // Gate 1 不適格（High x High）は decision.enabled: false でも緩和しない
    const gate1FailRes = await h.implementDecider.decide({
      issue: makeReadyIssue(["AI", "impact:high", "severity:high"]),
      config: disabledCfg,
      defaultBranch: baseBranch,
    });
    assert.ok(gate1FailRes.success && gate1FailRes.data);
    assert.equal(gate1FailRes.data.outcome, "wait");
    assert.equal(h.calls.length, 0);
  });
});
