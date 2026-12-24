import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toRiskFloorVoList } from "../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  KanbanStatus,
  PositiveIntVo,
  RiskImpact,
  RiskMatrixVo,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";

const logic: IRiskLogic = new RiskLogic(new KanbanLogic());

const guard = (passed: boolean, files: number, lines: number) => ({
  passed: new FlagVo(passed),
  changedFilesCount: new CountVo(files),
  totalLinesChanged: new CountVo(lines),
});

describe("RiskLogic.evaluateGate2: AI 判定 Impact と下限 Impact の高い方を採用する (#829)", () => {
  it("ガードレール違反がある場合、AI が Impact=Low と判定しても High に引き上げ Wait にする", () => {
    const verdict = logic.evaluateGate2({
      guardrailResult: guard(false, 2, 20),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(verdict.impact.equals(RiskImpact.High), true);
    assert.equal(verdict.severity.equals(RiskSeverity.Low), true);
    assert.equal(verdict.eligible.getValue(), false);
    assert.equal(verdict.nextStatus.equals(KanbanStatus.Wait), true);
    assert.match(verdict.verdictHeader.getValue(), /Impact: High/);
  });

  it("変更ファイル数が gate2 上限を超過した場合（passed=true でも）、Impact を High に引き上げリスク表判定で Wait にする", () => {
    const verdict = logic.evaluateGate2({
      guardrailResult: guard(true, 41, 100),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(verdict.hardPassed.getValue(), true);
    assert.equal(verdict.impact.equals(RiskImpact.High), true);
    assert.equal(verdict.severity.equals(RiskSeverity.Low), true);
    assert.equal(verdict.eligible.getValue(), false);
    assert.equal(verdict.nextStatus.equals(KanbanStatus.Wait), true);
  });

  it("変更行数が gate2 上限を超過した場合（passed=true でも）、Impact を High に引き上げリスク表判定で Wait にする", () => {
    const verdict = logic.evaluateGate2({
      guardrailResult: guard(true, 5, 801),
      aiJudgeResult: { impact: "Medium", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(verdict.hardPassed.getValue(), true);
    assert.equal(verdict.impact.equals(RiskImpact.High), true);
    assert.equal(verdict.severity.equals(RiskSeverity.Low), true);
    assert.equal(verdict.eligible.getValue(), false);
    assert.equal(verdict.nextStatus.equals(KanbanStatus.Wait), true);
  });

  it("引き上げ後の Impact がリスク表判定に用いられている（High×Low を許可した riskMatrix なら通過する）", () => {
    const allowedHighLowMatrix = RiskMatrixVo.fromPlain({
      Low: { Low: true, Medium: true, High: false },
      Medium: { Low: true, Medium: false, High: false },
      High: { Low: true, Medium: false, High: false },
    });
    const passHighLow = logic.evaluateGate2({
      guardrailResult: guard(true, 41, 100),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
          riskMatrix: allowedHighLowMatrix,
        },
      },
    });
    assert.equal(passHighLow.impact.equals(RiskImpact.High), true);
    assert.equal(passHighLow.eligible.getValue(), true);
    assert.equal(passHighLow.nextStatus.equals(KanbanStatus.InReview), true);

    const rejectHighMedium = logic.evaluateGate2({
      guardrailResult: guard(true, 41, 100),
      aiJudgeResult: { impact: "Low", severity: "Medium", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
          riskMatrix: allowedHighLowMatrix,
        },
      },
    });
    assert.equal(rejectHighMedium.impact.equals(RiskImpact.High), true);
    assert.equal(rejectHighMedium.severity.equals(RiskSeverity.Medium), true);
    assert.equal(rejectHighMedium.eligible.getValue(), false);
    assert.equal(rejectHighMedium.nextStatus.equals(KanbanStatus.Wait), true);
  });

  it("違反も規模超過もない場合（境界値ちょうど含む）は従来どおり AI 判定の Impact がそのまま使われる", () => {
    const lowOk = logic.evaluateGate2({
      guardrailResult: guard(true, 40, 800),
      aiJudgeResult: { impact: "Low", severity: "Medium", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(lowOk.impact.equals(RiskImpact.Low), true);
    assert.equal(lowOk.severity.equals(RiskSeverity.Medium), true);
    assert.equal(lowOk.eligible.getValue(), true);
    assert.equal(lowOk.nextStatus.equals(KanbanStatus.InReview), true);

    const medLowOk = logic.evaluateGate2({
      guardrailResult: guard(true, 10, 200),
      aiJudgeResult: { impact: "Medium", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(medLowOk.impact.equals(RiskImpact.Medium), true);
    assert.equal(medLowOk.severity.equals(RiskSeverity.Low), true);
    assert.equal(medLowOk.eligible.getValue(), true);
    assert.equal(medLowOk.nextStatus.equals(KanbanStatus.InReview), true);

    const medMedWait = logic.evaluateGate2({
      guardrailResult: guard(true, 10, 200),
      aiJudgeResult: {
        impact: "Medium",
        severity: "Medium",
        spec_aligned: true,
      },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(medMedWait.impact.equals(RiskImpact.Medium), true);
    assert.equal(medMedWait.severity.equals(RiskSeverity.Medium), true);
    assert.equal(medMedWait.eligible.getValue(), false);
    assert.equal(medMedWait.nextStatus.equals(KanbanStatus.Wait), true);
  });

  it("AI 判定が無い場合はフォールバック Medium が維持され下限 Low で下がらず、違反・超過時のみ High へ引き上がる", () => {
    const noViolation = logic.evaluateGate2({
      guardrailResult: guard(true, 3, 30),
      aiJudgeResult: {},
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(noViolation.impact.equals(RiskImpact.Medium), true);
    assert.equal(noViolation.severity.equals(RiskSeverity.Medium), true);
    assert.equal(noViolation.eligible.getValue(), false);
    assert.equal(noViolation.nextStatus.equals(KanbanStatus.Wait), true);

    const withViolation = logic.evaluateGate2({
      guardrailResult: guard(false, 3, 30),
      aiJudgeResult: {},
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
      },
    });
    assert.equal(withViolation.impact.equals(RiskImpact.High), true);
    assert.equal(withViolation.severity.equals(RiskSeverity.Medium), true);
    assert.equal(withViolation.eligible.getValue(), false);
    assert.equal(withViolation.nextStatus.equals(KanbanStatus.Wait), true);
  });

  it("severity の判定ロジックは下限 Impact 引き上げの影響を受けない", () => {
    for (const [rawSeverity, expected] of [
      ["Low", RiskSeverity.Low],
      ["Medium", RiskSeverity.Medium],
      ["High", RiskSeverity.High],
      [undefined, RiskSeverity.Medium],
    ] as const) {
      const verdict = logic.evaluateGate2({
        guardrailResult: guard(false, 100, 5000),
        aiJudgeResult: {
          impact: "Low",
          severity: rawSeverity,
          spec_aligned: true,
        },
        guardrails: {
          gate2: {
            maxChangedFiles: new PositiveIntVo(40),
            maxChangedLines: new PositiveIntVo(800),
          },
        },
      });
      assert.equal(verdict.impact.equals(RiskImpact.High), true);
      assert.equal(verdict.severity.equals(expected), true);
    }
  });

  it("gate2 の上限値が未設定の場合はトップレベルの maxChangedFiles / maxChangedLines にフォールバックし、設定時は gate2 を優先する", () => {
    const fallbackOverFiles = logic.evaluateGate2({
      guardrailResult: guard(true, 11, 100),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {},
        maxChangedFiles: new PositiveIntVo(10),
        maxChangedLines: new PositiveIntVo(200),
      },
    });
    assert.equal(fallbackOverFiles.impact.equals(RiskImpact.High), true);
    assert.equal(fallbackOverFiles.eligible.getValue(), false);

    const fallbackOverLines = logic.evaluateGate2({
      guardrailResult: guard(true, 5, 201),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        maxChangedFiles: new PositiveIntVo(10),
        maxChangedLines: new PositiveIntVo(200),
      },
    });
    assert.equal(fallbackOverLines.impact.equals(RiskImpact.High), true);
    assert.equal(fallbackOverLines.eligible.getValue(), false);

    const fallbackWithin = logic.evaluateGate2({
      guardrailResult: guard(true, 10, 200),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {},
        maxChangedFiles: new PositiveIntVo(10),
        maxChangedLines: new PositiveIntVo(200),
      },
    });
    assert.equal(fallbackWithin.impact.equals(RiskImpact.Low), true);
    assert.equal(fallbackWithin.eligible.getValue(), true);

    const gate2Priority = logic.evaluateGate2({
      guardrailResult: guard(true, 25, 500),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(40),
          maxChangedLines: new PositiveIntVo(800),
        },
        maxChangedFiles: new PositiveIntVo(10),
        maxChangedLines: new PositiveIntVo(200),
      },
    });
    assert.equal(gate2Priority.impact.equals(RiskImpact.Low), true);
    assert.equal(gate2Priority.eligible.getValue(), true);

    const gate2ExplicitUnlimited = logic.evaluateGate2({
      guardrailResult: guard(true, 25, 500),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: { maxChangedFiles: null, maxChangedLines: null },
        maxChangedFiles: new PositiveIntVo(10),
        maxChangedLines: new PositiveIntVo(200),
      },
    });
    assert.equal(gate2ExplicitUnlimited.impact.equals(RiskImpact.Low), true);
    assert.equal(gate2ExplicitUnlimited.eligible.getValue(), true);
  });
});

describe("RiskLogic.evaluateGate2: riskFloors のパス下限 (#1052)", () => {
  const withFiles = (files: string[]) => ({
    ...guard(true, files.length, 10),
    changedFiles: files.map((f) => new TextVo(f)),
  });
  const riskFloors = toRiskFloorVoList([
    { globs: ["src/auth/**"], impact: "High", severity: "Low" },
  ]);
  it("AI が Low×Low でも一致パスの High 下限で Wait にする", () => {
    const v = logic.evaluateGate2({
      guardrailResult: withFiles(["src/auth/login.ts"]),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: { gate2: {}, riskFloors },
    });
    assert.equal(v.impact.getValue(), "High");
    assert.equal(v.eligible.getValue(), false);
    assert.equal(v.nextStatus.equals(KanbanStatus.Wait), true);
  });
  it("一致なしは従来どおり eligible", () => {
    const v = logic.evaluateGate2({
      guardrailResult: withFiles(["README.md"]),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: { gate2: {}, riskFloors },
    });
    assert.equal(v.eligible.getValue(), true);
  });
  it("Severity 下限を採用する", () => {
    const v = logic.evaluateGate2({
      guardrailResult: withFiles(["docs/a.md"]),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: {},
        riskFloors: toRiskFloorVoList([
          { globs: ["docs/**"], impact: "Low", severity: "High" },
        ]),
      },
    });
    assert.equal(v.severity.getValue(), "High");
    assert.equal(v.eligible.getValue(), false);
  });
  it("checkRiskMatrix=false ではマトリクス判定をスキップする", () => {
    const v = logic.evaluateGate2({
      guardrailResult: withFiles(["src/auth/login.ts"]),
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: {
        gate2: { checkRiskMatrix: new FlagVo(false) },
        riskFloors,
      },
    });
    assert.equal(v.eligible.getValue(), true);
  });
});
