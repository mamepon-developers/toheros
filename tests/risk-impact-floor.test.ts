import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CountVo, FlagVo, RiskImpact } from "../core/entities/vo/index.ts";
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
      maxChangedFiles,
      maxChangedLines,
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
