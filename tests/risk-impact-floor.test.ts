import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  toPositiveIntVoOrNull,
  toRiskFloorVoList,
  toTrimmedTextVoList,
} from "../core/entities/utility/index.ts";
import type { RiskFloorVo } from "../core/entities/vo/index.ts";
import {
  CountVo,
  FlagVo,
  RiskImpact,
  TextVo,
} from "../core/entities/vo/index.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const logic = new RiskLogic({} as never);
const guard = (passed: boolean, files: number, lines: number) => ({
  passed: new FlagVo(passed),
  changedFilesCount: new CountVo(files),
  totalLinesChanged: new CountVo(lines),
});
const floor = (
  g: ReturnType<typeof guard>,
  maxChangedFiles?: number | null,
  maxChangedLines?: number | null,
) =>
  logic
    .deriveMinimumImpact({
      guardrailResult: g,
      maxChangedFiles:
        maxChangedFiles === undefined
          ? undefined
          : toPositiveIntVoOrNull(maxChangedFiles),
      maxChangedLines:
        maxChangedLines === undefined
          ? undefined
          : toPositiveIntVoOrNull(maxChangedLines),
    })
    .getValue();

describe("deriveMinimumImpact", () => {
  it("違反なし・上限内は Low", () => {
    assert.equal(floor(guard(true, 5, 100), 40, 800), "Low");
  });
  it("ちょうど上限は Low", () => {
    assert.equal(floor(guard(true, 40, 800), 40, 800), "Low");
  });
  it("ファイル数が上限+1 で High", () => {
    assert.equal(floor(guard(true, 41, 800), 40, 800), "High");
  });
  it("行数が上限+1 で High", () => {
    assert.equal(floor(guard(true, 40, 801), 40, 800), "High");
  });
  it("違反ありは High", () => {
    assert.equal(floor(guard(false, 1, 1), 40, 800), "High");
  });
  it("上限未設定・不正値は規模判定をスキップする", () => {
    assert.equal(floor(guard(true, 9999, 99999)), "Low");
    assert.equal(floor(guard(true, 9999, 99999), null, null), "Low");
    assert.equal(floor(guard(true, 9999, 99999), 0, -1), "Low");
    assert.equal(floor(guard(true, 9999, 99999), Number.NaN, 1.5), "Low");
  });
  it("未設定でも違反ありは High", () => {
    assert.equal(floor(guard(false, 1, 1)), "High");
  });
});

describe("maxImpact", () => {
  const levels = ["Low", "Medium", "High"] as const;
  it("Low < Medium < High の順で高い方を返す", () => {
    for (const [i, a] of levels.entries())
      for (const [j, b] of levels.entries()) {
        const r = logic.maxImpact(new RiskImpact(a), new RiskImpact(b));
        assert.equal(r.getValue(), levels[Math.max(i, j)]);
      }
  });
});

describe("deriveMinimumImpact / deriveMinimumSeverity: riskFloors (#1052)", () => {
  const floors = toRiskFloorVoList([
    { globs: ["src/auth/**"], impact: "High", severity: "Low" },
    { globs: ["src/**"], impact: "Medium", severity: "Medium" },
  ]);
  const impactOf = (paths: string[], riskFloors?: readonly RiskFloorVo[]) =>
    logic
      .deriveMinimumImpact({
        guardrailResult: guard(true, 1, 1),
        changedPaths: toTrimmedTextVoList(paths),
        riskFloors,
      })
      .getValue();
  it("一致パスの High を採用する", () => {
    assert.equal(impactOf(["src/auth/login.ts"], floors), "High");
  });
  it("一致なしは Low", () => {
    assert.equal(impactOf(["README.md"], floors), "Low");
  });
  it("riskFloors 未指定・空配列は現行どおり", () => {
    assert.equal(impactOf(["src/auth/login.ts"]), "Low");
    assert.equal(impactOf(["src/auth/login.ts"], []), "Low");
  });
  it("既存下限（違反）と最大値合成する", () => {
    const r = logic.deriveMinimumImpact({
      guardrailResult: guard(false, 1, 1),
      changedPaths: [new TextVo("README.md")],
      riskFloors: floors,
    });
    assert.equal(r.getValue(), "High");
  });
  it("複数ルール一致時は Severity も各軸の最大値", () => {
    const s = logic.deriveMinimumSeverity({
      changedPaths: [new TextVo("src/auth/login.ts")],
      riskFloors: floors,
    });
    assert.equal(s.getValue(), "Medium");
    assert.equal(
      logic
        .deriveMinimumSeverity({
          changedPaths: [new TextVo("a.md")],
          riskFloors: floors,
        })
        .getValue(),
      "Low",
    );
  });
  it("maxSeverity は高い方を返す", () => {
    const m = logic.maxSeverity(
      logic.normalizeSeverity("Medium"),
      logic.normalizeSeverity("Low"),
    );
    assert.equal(m.getValue(), "Medium");
  });
});
