import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  STATE_TRANSITIONS,
  TRANSITION_STAGE_NAMES,
} from "../core/entities/constants/index.ts";
import {
  KanbanStatus,
  TransitionEventVo,
  TransitionGuardIdVo,
} from "../core/entities/vo/index.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";

const logic = new StateTransitionLogic();
const ev = (v: ConstructorParameters<typeof TransitionEventVo>[0]) =>
  new TransitionEventVo(v);

describe("STATE_TRANSITIONS", () => {
  it("全 9 ワークフローと advance-parent を網羅する", () => {
    const stages = new Set(STATE_TRANSITIONS.map((r) => r.stage.getValue()));
    assert.deepEqual([...stages].sort(), [...TRANSITION_STAGE_NAMES].sort());
    assert.equal(stages.size, 10);
  });
  it("全 VO が妥当で onFailure は Wait", () => {
    for (const r of STATE_TRANSITIONS) {
      assert.ok(r.on.isValid() && r.actor.isValid() && r.guard.isValid());
      assert.ok(r.onFailure.equals(KanbanStatus.Wait));
    }
  });
});

describe("StateTransitionLogic.evaluateTransition", () => {
  it("正常系は accepted で遷移先と遷移元集合を返す", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: true,
      satisfiedGuards: [new TransitionGuardIdVo("risk_matrix_allowed")],
    });
    assert.equal(r.outcome.getValue(), "accepted");
    assert.equal(r.stage?.getValue(), "implementer");
    assert.ok(r.to?.equals(KanbanStatus.InReview));
    assert.ok(r.expectedFrom[0]?.equals(KanbanStatus.Ready));
  });
  it("イベント不一致は skipped_unmatched", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("push"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: true,
    });
    assert.equal(r.outcome.getValue(), "skipped_unmatched");
  });
  it("遷移元ステータス不一致・null は skipped_unmatched", () => {
    for (const currentStatus of [KanbanStatus.Done, null]) {
      const r = logic.evaluateTransition({
        stage: "implementer",
        event: ev("issues.labeled"),
        currentStatus,
        actorTrusted: true,
      });
      assert.equal(r.outcome.getValue(), "skipped_unmatched");
      assert.equal(r.to, null);
    }
  });
  it("信頼されない実行者は skipped_untrusted", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: false,
    });
    assert.equal(r.outcome.getValue(), "skipped_untrusted");
  });
  it("ガード未充足は escalate_wait で Wait へ", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: true,
    });
    assert.equal(r.outcome.getValue(), "escalate_wait");
    assert.ok(r.to?.equals(KanbanStatus.Wait));
  });
});

describe("StateTransitionLogic.assertValidTransition", () => {
  it("表にある遷移と onFailure の Wait は通る", () => {
    logic.assertValidTransition(
      "auto-merge-gate3",
      KanbanStatus.InReview,
      KanbanStatus.Release,
    );
    logic.assertValidTransition(
      "auto-merge-gate3",
      KanbanStatus.InReview,
      KanbanStatus.Wait,
    );
  });
  it("表にない遷移は例外", () => {
    assert.throws(() =>
      logic.assertValidTransition(
        "auto-merge-gate3",
        KanbanStatus.Backlog,
        KanbanStatus.Done,
      ),
    );
    assert.throws(() =>
      logic.assertValidTransition(
        "unknown-stage",
        KanbanStatus.Backlog,
        KanbanStatus.Wait,
      ),
    );
  });
});
