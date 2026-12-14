import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { serializeEvaluateGateThinkResult } from "../core/entities/dto/index.ts";
import {
  CommitSha,
  EvaluateGateVerdictVo,
  FlagVo,
  PullRequestNumber,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IEvaluateGateThinkResultLogic } from "../src/logic/interfaces/IEvaluateGateThinkResultLogic.ts";

const SHA = "a".repeat(40);
const expected = {
  prNumber: new PullRequestNumber(7),
  headSha: CommitSha.of(SHA),
};
const valid = () => ({
  schemaVersion: 1,
  prNumber: 7,
  headSha: SHA,
  qualityGate: { passed: true, failureDetail: "" },
  verdict: "approve",
});

describe("EvaluateGateThinkResultLogic", () => {
  const logic = createContainer({}).get<IEvaluateGateThinkResultLogic>(
    DI_TYPES.EvaluateGateThinkResultLogic,
  );

  it("正常な artifact は検証済み結果を返す", () => {
    const r = logic.verify(valid(), expected);
    assert.ok(r.success && r.data?.stale.getValue() === false);
    assert.equal(r.success && r.data?.result?.verdict.getValue(), "approve");
    assert.equal(r.success && r.data?.result?.prNumber.getValue(), 7);
  });

  it("シリアライズ結果をそのまま検証できる", () => {
    const json = serializeEvaluateGateThinkResult({
      prNumber: new PullRequestNumber(7),
      headSha: CommitSha.of(SHA),
      qualityGate: {
        passed: new FlagVo(false),
        failureDetail: new TextVo("lint failed"),
      },
      verdict: new EvaluateGateVerdictVo("reject"),
    });
    const r = logic.verify(JSON.parse(json), expected);
    assert.ok(r.success && r.data?.stale.getValue() === false);
  });

  it("head SHA 不一致は SkippedStaleState", () => {
    const r = logic.verify({ ...valid(), headSha: "b".repeat(40) }, expected);
    assert.ok(r.success && r.data?.stale.getValue() === true);
  });

  it("PR 番号不一致は SkippedStaleState", () => {
    const r = logic.verify({ ...valid(), prNumber: 8 }, expected);
    assert.ok(r.success && r.data?.stale.getValue() === true);
  });

  it("artifact 欠落は SkippedStaleState", () => {
    for (const a of [undefined, null]) {
      const r = logic.verify(a, expected);
      assert.ok(r.success && r.data?.stale.getValue() === true);
    }
  });

  it("不正スキーマ（型違い・未知の値・必須欠落・未知フィールド）は fail", () => {
    const { verdict: _v, ...missing } = valid();
    const cases: unknown[] = [
      "str",
      [],
      { ...valid(), prNumber: "7" },
      { ...valid(), headSha: "xyz" },
      { ...valid(), verdict: "maybe" },
      { ...valid(), schemaVersion: 2 },
      { ...valid(), qualityGate: { passed: "yes", failureDetail: "" } },
      { ...valid(), qualityGate: { passed: false, failureDetail: "" } },
      { ...valid(), extra: 1 },
      missing,
    ];
    for (const c of cases) {
      const r = logic.verify(c, expected);
      assert.equal(r.success, false, JSON.stringify(c));
    }
  });
});
