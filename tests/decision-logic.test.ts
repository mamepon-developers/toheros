import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toLabelNameList } from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  ClientActorVo,
  RiskMatrixVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const kanban = new KanbanLogic(),
  diff = new DiffGuardrailLogic(),
  risk = new RiskLogic(kanban),
  pr = new RevisionLogic(risk, kanban);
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
      labels: toLabelNameList(["impact:low", "severity:low"]),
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
      labels: toLabelNameList(["impact:high", "severity:low"]),
      decision: { impact: "Low", severity: "Low", can_implement: true },
    });
    assert.equal(r.action, "wait");
    assert.equal(r.waitReason, "gate_rejected");
    assert.equal(r.impact?.getValue(), "High");
  });
  it("ディシジョンの推定が厳しければ統合後 riskMatrix 外で Wait", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: toLabelNameList(["impact:low", "severity:low"]),
      decision: { impact: "High", severity: "Low" },
    });
    assert.equal(r.action, "wait");
  });
  it("mergeRiskLevels の境界値（Medium と High、順序非依存、同値）", () => {
    assert.equal(risk.mergeRiskLevels("Medium", "High"), "High");
    assert.equal(risk.mergeRiskLevels("High", "Medium"), "High");
    assert.equal(risk.mergeRiskLevels("Medium", "Low"), "Medium");
    assert.equal(risk.mergeRiskLevels("Low", "Low"), "Low");
    assert.equal(risk.mergeRiskLevels("High", "High"), "High");
  });
  it("ラベル Low とディシジョン Medium は Medium、Medium と High は High、同値は同値", () => {
    const run = (labels: string[], impact: string, severity: string) =>
      risk.evaluateImplementDecision({
        gate1: ok,
        labels: toLabelNameList(labels),
        decision: { impact, severity },
      });
    const a = run(["impact:low", "severity:low"], "Medium", "Medium");
    assert.equal(a.impact?.getValue(), "Medium");
    assert.equal(a.severity?.getValue(), "Medium");
    // 既定 matrix では Medium×Medium は不許可
    assert.equal(a.action, "wait");
    const b = run(["impact:medium", "severity:medium"], "High", "High");
    assert.equal(b.impact?.getValue(), "High");
    assert.equal(b.severity?.getValue(), "High");
    assert.equal(b.action, "wait");
    const c = run(["impact:medium", "severity:low"], "Medium", "Low");
    assert.equal(c.impact?.getValue(), "Medium");
    assert.equal(c.severity?.getValue(), "Low");
    assert.equal(c.action, "proceed");
  });
  it("ディシジョンの方が緩くてもラベルが厳しければラベル側が採用される", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: toLabelNameList(["impact:medium", "severity:medium"]),
      decision: { impact: "Low", severity: "Low" },
    });
    assert.equal(r.impact?.getValue(), "Medium");
    assert.equal(r.severity?.getValue(), "Medium");
    // 既定 matrix では Medium×Medium は不許可
    assert.equal(r.action, "wait");
  });
  it("ラベルのみの場合はラベルがそのまま採用される", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: toLabelNameList(["impact:medium", "severity:low"]),
      decision: null,
    });
    assert.equal(r.impact?.getValue(), "Medium");
    assert.equal(r.severity?.getValue(), "Low");
    assert.equal(r.action, "proceed");
  });
  it("ディシジョンのみの場合はディシジョンがそのまま採用される", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: [],
      decision: { impact: "Medium", severity: "Low" },
    });
    assert.equal(r.impact?.getValue(), "Medium");
    assert.equal(r.severity?.getValue(), "Low");
    assert.equal(r.action, "proceed");
  });
  it("ラベルもディシジョンもない場合は null のまま matrix 判定されず proceed", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: [],
      decision: null,
    });
    assert.equal(r.impact, null);
    assert.equal(r.severity, null);
    assert.equal(r.action, "proceed");
  });
  it("ディシジョンの impact / severity が不正値なら High として統合され Wait", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: toLabelNameList(["impact:low", "severity:low"]),
      decision: { impact: "bogus", severity: "???" },
    });
    assert.equal(r.impact?.getValue(), "High");
    assert.equal(r.severity?.getValue(), "High");
    assert.equal(r.action, "wait");
    assert.equal(r.waitReason, "gate_rejected");
  });
  it("ディシジョンの片側のみ不正値・欠落でもその側は High になる", () => {
    const r = risk.evaluateImplementDecision({
      gate1: ok,
      labels: toLabelNameList(["impact:low", "severity:low"]),
      decision: { impact: "Low", severity: "bogus" },
    });
    assert.equal(r.impact?.getValue(), "Low");
    assert.equal(r.severity?.getValue(), "High");
    assert.equal(r.action, "wait");
    const m = risk.evaluateImplementDecision({
      gate1: ok,
      labels: [],
      decision: { impact: "Low" },
    });
    assert.equal(m.severity?.getValue(), "High");
    assert.equal(m.action, "wait");
  });
  it("統合結果が gate1.riskMatrix に反映される（カスタム matrix）", () => {
    const strict = {
      gate1: {
        riskMatrix: RiskMatrixVo.fromPlain({
          Low: { Low: true, Medium: false, High: false },
          Medium: { Low: false, Medium: false, High: false },
          High: { Low: false, Medium: false, High: false },
        }),
      },
    };
    const base = {
      gate1: ok,
      labels: toLabelNameList(["impact:low", "severity:low"]),
      decision: { impact: "Low", severity: "Medium" },
    };
    const def = risk.evaluateImplementDecision(base);
    assert.equal(def.action, "proceed");
    const r = risk.evaluateImplementDecision({
      ...base,
      guardrails: strict,
    });
    assert.equal(r.action, "wait");
    assert.equal(r.waitReason, "gate_rejected");
    assert.equal(r.severity?.getValue(), "Medium");
  });
  it("protected パス・should_wait・can_implement:false は Wait", () => {
    const base = {
      gate1: ok,
      labels: toLabelNameList(["impact:low", "severity:low"]),
    };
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
        [new TextVo(".github/**"), new TextVo("package.json")],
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

describe("RiskLogic.resolveRiskElevation (#935)", () => {
  it("ラベルより高い推定のみ引き上げ、同値・低い推定は変更しない", () => {
    const up = risk.resolveRiskElevation({
      currentLabels: toLabelNameList(["AI", "impact:low", "severity:low"]),
      decidedImpact: risk.normalizeImpact("Medium"),
      decidedSeverity: risk.normalizeSeverity("Medium"),
      reason: new TextVo("変更影響が複数層に跨るため"),
      candidatePaths: [
        new TextVo("src/handler/implement/ImplementApplyHandler.ts"),
      ],
      locale: "ja",
    });
    assert.equal(up.elevated, true);
    assert.equal(up.impact?.getValue(), "Medium");
    assert.equal(up.severity?.getValue(), "Medium");
    assert.match(up.comment ?? "", /Impact: `Low` → `Medium`/);
    assert.match(up.comment ?? "", /Severity: `Low` → `Medium`/);
    assert.match(up.comment ?? "", /変更影響が複数層に跨るため/);
    assert.match(
      up.comment ?? "",
      /`src\/handler\/implement\/ImplementApplyHandler\.ts`/,
    );

    const noDown = risk.resolveRiskElevation({
      currentLabels: toLabelNameList([
        "AI",
        "impact:medium",
        "severity:medium",
      ]),
      decidedImpact: risk.normalizeImpact("Low"),
      decidedSeverity: risk.normalizeImpact("Low") as never,
      locale: "ja",
    });
    assert.equal(noDown.elevated, false);
    assert.equal(noDown.impact, null);
    assert.equal(noDown.severity, null);
    assert.equal(noDown.comment, null);

    const partial = risk.resolveRiskElevation({
      currentLabels: toLabelNameList(["AI", "impact:low", "severity:medium"]),
      decidedImpact: risk.normalizeImpact("Medium"),
      decidedSeverity: risk.normalizeSeverity("Low"),
      locale: "en",
    });
    assert.equal(partial.elevated, true);
    assert.equal(partial.impact?.getValue(), "Medium");
    assert.equal(partial.severity, null);
    assert.match(partial.comment ?? "", /Impact: `Low` → `Medium`/);
    assert.doesNotMatch(partial.comment ?? "", /Severity:/);
  });
});
