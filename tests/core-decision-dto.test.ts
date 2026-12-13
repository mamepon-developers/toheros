import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ImplementDecisionDto,
  ReviseDecisionDto,
  SpecDecisionDto,
} from "../core/entities/dto/index.ts";
import {
  FlagVo,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";

describe("Decision DTO", () => {
  it("3 種の DTO を VO で生成できる", () => {
    const spec: SpecDecisionDto = {
      impact: new RiskImpact("Low"),
      severity: new RiskSeverity("Low"),
      needsHumanDecision: new FlagVo(false),
      reason: new TextVo("ok"),
    };
    const impl: ImplementDecisionDto = {
      proceed: new FlagVo(true),
      needsHumanDecision: new FlagVo(false),
      reason: new TextVo("ok"),
    };
    const rev: ReviseDecisionDto = { ...impl };
    assert.equal(spec.impact.getValue(), "Low");
    assert.equal(impl.proceed.getValue(), true);
    assert.equal(rev.reason.getValue(), "ok");
  });
});
