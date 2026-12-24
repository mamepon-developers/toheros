import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type { RiskLevelValue } from "../core/entities/vo/index.ts";
import {
  LabelName,
  RISK_LEVEL_VALUES,
  RiskImpact,
  RiskSeverity,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";

function resolveRiskLogic(): IRiskLogic {
  const c = new Container();
  c.bind<IKanbanLogic>(DI_TYPES.KanbanLogic).to(KanbanLogic).inSingletonScope();
  c.bind<IRiskLogic>(DI_TYPES.RiskLogic).to(RiskLogic).inSingletonScope();
  return c.get<IRiskLogic>(DI_TYPES.RiskLogic);
}

const logic = resolveRiskLogic();

const extract = (labels: readonly (LabelName | string)[]) => {
  const r = logic.extractRiskFromLabels(
    labels.map((l) => (l instanceof LabelName ? l : new LabelName(l))),
  );
  return {
    impact: r.impact ? r.impact.getValue() : null,
    severity: r.severity ? r.severity.getValue() : null,
  };
};

describe("extractRiskFromLabels boundaries", () => {
  it("正規の表記: impact:low / severity:medium → Low / Medium", () => {
    assert.deepEqual(extract(["impact:low", "severity:medium"]), {
      impact: "Low",
      severity: "Medium",
    });
  });

  it("全レベルの組み合わせ 9 通りが期待どおりに変換される", () => {
    let count = 0;
    for (const i of RISK_LEVEL_VALUES) {
      for (const s of RISK_LEVEL_VALUES) {
        const expected: { impact: RiskLevelValue; severity: RiskLevelValue } = {
          impact: i,
          severity: s,
        };
        assert.deepEqual(
          extract([`impact:${i.toLowerCase()}`, `severity:${s.toLowerCase()}`]),
          expected,
          `impact:${i} × severity:${s}`,
        );
        count++;
      }
    }
    assert.equal(count, 9);
  });

  it("大文字小文字を区別しない", () => {
    assert.deepEqual(extract(["Impact:HIGH", "SEVERITY:Low"]), {
      impact: "High",
      severity: "Low",
    });
    assert.deepEqual(extract(["IMPACT:Medium", "severity:MEDIUM"]), {
      impact: "Medium",
      severity: "Medium",
    });
  });

  it("前後の空白・タブ・改行は無視される", () => {
    assert.deepEqual(extract(["  impact:low  ", "\tseverity:high\n"]), {
      impact: "Low",
      severity: "High",
    });
  });

  it("競合ラベル: low と high → High", () => {
    assert.equal(extract(["impact:low", "impact:high"]).impact, "High");
  });

  it("競合ラベル: low と medium → Medium", () => {
    assert.equal(extract(["impact:low", "impact:medium"]).impact, "Medium");
  });

  it("競合ラベル: severity の high / medium / low → High", () => {
    assert.equal(
      extract(["severity:high", "severity:medium", "severity:low"]).severity,
      "High",
    );
  });

  it("競合ラベルは並び順に依存しない", () => {
    assert.equal(extract(["impact:high", "impact:low"]).impact, "High");
    assert.equal(extract(["impact:low", "impact:high"]).impact, "High");
  });

  it("競合ラベルと大文字小文字の組み合わせ: Impact:Low + impact:HIGH → High", () => {
    assert.equal(extract(["Impact:Low", "impact:HIGH"]).impact, "High");
  });

  it("未付与: [] → 両方 null", () => {
    const r = logic.extractRiskFromLabels([]);
    assert.equal(r.impact, null);
    assert.equal(r.severity, null);
  });

  it("片方だけ付与された場合はもう片方が null", () => {
    assert.deepEqual(extract(["AI", "impact:low"]), {
      impact: "Low",
      severity: null,
    });
    assert.deepEqual(extract(["severity:medium"]), {
      impact: null,
      severity: "Medium",
    });
  });

  it("関係ないラベルだけ → 両方 null", () => {
    assert.deepEqual(extract(["AI", "status:ready", "bug"]), {
      impact: null,
      severity: null,
    });
  });

  it("完全一致しない紛らわしい表記 → 両方 null", () => {
    assert.deepEqual(
      extract([
        "impact: high",
        "impact-high",
        "impact:critical",
        "impacts:high",
        "impact:",
        "severity:highest",
      ]),
      { impact: null, severity: null },
    );
  });

  it("LabelName VO と文字列の混在入力を受け付ける", () => {
    assert.deepEqual(
      extract([new LabelName("Impact:Medium"), "severity:low"]),
      {
        impact: "Medium",
        severity: "Low",
      },
    );
  });

  it("戻り値は RiskImpact / RiskSeverity のインスタンスで静的インスタンスと等価", () => {
    const r = logic.extractRiskFromLabels([
      new LabelName("impact:high"),
      new LabelName("severity:low"),
    ]);
    assert.ok(r.impact instanceof RiskImpact);
    assert.ok(r.severity instanceof RiskSeverity);
    assert.ok(r.impact.equals(RiskImpact.High));
    assert.ok(r.severity.equals(RiskSeverity.Low));
    assert.ok(!r.impact.equals(RiskImpact.Low));
  });
});
