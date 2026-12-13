import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AuthorAssociationVo,
  BodyVo,
  ClientActorVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { PrMergeLogic } from "../src/logic/implement/PrMergeLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const kanban = new KanbanLogic(),
  diff = new DiffGuardrailLogic(),
  risk = new RiskLogic(kanban),
  pr = new PrMergeLogic(risk, kanban, diff);
const ok = { eligible: true, reason: "ok" };

describe("RiskLogic レイヤー 3 統合", () => {
  it("mergeRiskLevels は厳しい方を返す", () => {
    assert.equal(risk.mergeRiskLevels("Low", "Medium"), "Medium");
    assert.equal(risk.mergeRiskLevels("High", "Low"), "High");
    assert.equal(risk.mergeRiskLevels("Medium", "Medium"), "Medium");
  });
  it("evaluateSpecDecision は不正値を High に倒し needs_human_decision は起草不可", () => {
    const r = risk.evaluateSpecDecision({ impact: "x", severity: null });
    assert.equal(r.decision.impact.getValue(), "High");
    assert.equal(r.decision.severity.getValue(), "High");
    assert.equal(r.canDraft, true);
    const h = risk.evaluateSpecDecision({
      impact: "Low",
      severity: "Low",
      needs_human_decision: true,
    });
    assert.equal(h.canDraft, false);
    assert.equal(h.decision.impact.getValue(), "Low");
  });
  it("proceed 相当でもラベルが許可内かつ判定も許可内なら proceed", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: ["impact:low", "severity:low"],
      decision: { impact: "Low", severity: "Medium", can_implement: true },
    });
    assert.equal(r.action, "proceed");
    assert.equal(r.severity?.getValue(), "Medium");
  });
  it("Gate 1 不合格はディシジョンが proceed でも緩和されない", () => {
    const r = risk.evaluateImplementDecision({
      gate1: { eligible: false, reason: "no" },
      labels: [],
      decision: { impact: "Low", severity: "Low", can_implement: true },
    });
    assert.equal(r.action, "wait");
    assert.equal(r.waitReason, "gate_rejected");
  });
  it("ラベルが High ならディシジョンが Low でも riskMatrix 外で Wait", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: ["impact:high", "severity:low"],
      decision: { impact: "Low", severity: "Low", can_implement: true },
    });
    assert.equal(r.action, "wait");
    assert.equal(r.waitReason, "gate_rejected");
    assert.equal(r.impact?.getValue(), "High");
  });
  it("ディシジョンの推定が厳しければ統合後 riskMatrix 外で Wait", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: ["impact:low", "severity:low"],
      decision: { impact: "High", severity: "Low" },
    });
    assert.equal(r.action, "wait");
  });
  it("protected パス・should_wait・can_implement:false は Wait", () => {
    const base = { gate1: ok, labels: ["impact:low", "severity:low"] };
    for (const decision of [
      { touches_protected_paths: true },
      { should_wait: true },
      { can_implement: false },
    ]) {
      const r = risk.evaluateImplementDecision({ ...base, decision });
      assert.equal(r.action, "wait");
      assert.equal(r.waitReason, "human_decision_required");
    }
  });
});

describe("DiffGuardrailLogic.findProtectedCandidatePaths", () => {
  it("protectedGlobs に一致する candidate_paths のみ返す", () => {
    assert.deepEqual(
      diff.findProtectedCandidatePaths(
        ["src/a.ts", ".github/workflows/x.yml", "package.json"],
        [".github/**", "package.json"],
      ),
      [".github/workflows/x.yml", "package.json"],
    );
    assert.deepEqual(diff.findProtectedCandidatePaths(["src/a.ts"], []), []);
  });
});

describe("KanbanLogic.extractHumanAnswersSinceLastWait", () => {
  const bot = ClientActorVo.fromPlain({ login: "toheros[bot]", type: "Bot" });
  const human = ClientActorVo.fromPlain({ login: "alice", type: "User" });
  it("直近の Wait コメント以降の信頼済み人間コメントのみ返す", () => {
    const r = kanban.extractHumanAnswersSinceLastWait([
      {
        body: new BodyVo("古い回答"),
        user: human,
        authorAssociation: AuthorAssociationVo.Owner,
      },
      { body: new BodyVo("⏸️ **Wait**"), user: bot },
      {
        body: new BodyVo("外部"),
        user: ClientActorVo.fromPlain({ login: "eve", type: "User" }),
        authorAssociation: AuthorAssociationVo.Unknown,
      },
      {
        body: new BodyVo(" 回答です "),
        user: human,
        authorAssociation: AuthorAssociationVo.Member,
        createdAt: new TextVo("t"),
      },
    ]);
    assert.equal(r.hasWaitComment, true);
    assert.deepEqual(r.answers, [
      { author: "alice", createdAt: "t", body: "回答です" },
    ]);
  });
  it("Wait コメントが無ければ空", () => {
    const r = kanban.extractHumanAnswersSinceLastWait([
      {
        body: new BodyVo("x"),
        user: human,
        authorAssociation: AuthorAssociationVo.Owner,
      },
    ]);
    assert.deepEqual(r, { hasWaitComment: false, answers: [] });
  });
});

describe("PrMergeLogic.evaluateRevisionDecision", () => {
  const rev = (o: object) => ({
    shouldRevise: true,
    escalateToWait: false,
    iteration: 1,
    maxIterations: 3,
    feedbackMarkdown: "",
    reason: "r",
    ...o,
  });
  it("think / wait / skip を統合する", () => {
    assert.equal(
      pr.evaluateRevisionDecision({
        revision: rev({}),
        decision: { proceed: true },
      }).action,
      "think",
    );
    const lim = pr.evaluateRevisionDecision({
      revision: rev({ escalateToWait: true }),
      decision: { proceed: true },
    });
    assert.equal(lim.waitReason, "review_limit_exceeded");
    const h = pr.evaluateRevisionDecision({
      revision: rev({}),
      decision: { needs_human_decision: true },
    });
    assert.equal(h.action, "wait");
    assert.equal(
      pr.evaluateRevisionDecision({ revision: rev({ shouldRevise: false }) })
        .action,
      "skip",
    );
  });
});
