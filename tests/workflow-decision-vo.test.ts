import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_GATE3_RISK_MATRIX_DTO,
  DEFAULT_RISK_MATRIX_DTO,
  GATE3_REASON_CODE_VALUES,
  Gate3ReasonCodeVo,
  GitAuthorVo,
  LabelPrefixVo,
  MergeConflictActionVo,
  ProjectIntegrationActionVo,
  RiskImpact,
  RiskPairVo,
  RiskSeverity,
} from "../core/entities/vo/index.ts";

describe("Gate3ReasonCodeVo", () => {
  it("全 17 種を受理し、未知値を拒否する", () => {
    assert.equal(GATE3_REASON_CODE_VALUES.length, 17);
    for (const v of GATE3_REASON_CODE_VALUES)
      assert.equal(new Gate3ReasonCodeVo(v).isValid(), true, v);
    assert.equal(
      new Gate3ReasonCodeVo("nope" as unknown as "ok").isValid(),
      false,
    );
    assert.equal(
      Gate3ReasonCodeVo.Ok.equals(new Gate3ReasonCodeVo("ok")),
      true,
    );
    assert.equal(Gate3ReasonCodeVo.Ok.equals(Gate3ReasonCodeVo.Dirty), false);
  });
});

describe("区分値 VO（MergeConflictAction / ProjectIntegrationAction / LabelPrefix）", () => {
  it("定義済みの値のみ有効で、等価性を判定できる", () => {
    assert.equal(
      MergeConflictActionVo.EscalateWait.getValue(),
      "escalate_wait",
    );
    assert.equal(
      new MergeConflictActionVo("x" as unknown as "merge_direct").isValid(),
      false,
    );
    assert.equal(
      ProjectIntegrationActionVo.AlreadyOpen.equals(
        new ProjectIntegrationActionVo("already_open"),
      ),
      true,
    );
    assert.equal(LabelPrefixVo.Status.getValue(), "status:");
    assert.equal(LabelPrefixVo.Impact.isValid(), true);
    assert.equal(
      new LabelPrefixVo("foo:" as unknown as "status:").isValid(),
      false,
    );
  });
});

describe("GitAuthorVo / RiskPairVo", () => {
  it("GitAuthorVo は名前とメールが非空のときのみ有効", () => {
    const a = GitAuthorVo.of("bot", "bot@example.com");
    assert.equal(a.isValid(), true);
    assert.equal(a.name.getValue(), "bot");
    assert.equal(a.equals(GitAuthorVo.of("bot", "bot@example.com")), true);
    assert.equal(GitAuthorVo.of("", "bot@example.com").isValid(), false);
    assert.equal(GitAuthorVo.of("bot", " ").isValid(), false);
  });

  it("RiskPairVo は Impact / Severity の組の等価性を判定する", () => {
    const p = RiskPairVo.of(RiskImpact.Low, RiskSeverity.Medium);
    assert.equal(p.isValid(), true);
    assert.equal(p.impact.getValue(), "Low");
    assert.equal(
      p.equals(RiskPairVo.of(RiskImpact.Low, RiskSeverity.Medium)),
      true,
    );
    assert.equal(
      p.equals(RiskPairVo.of(RiskImpact.Low, RiskSeverity.Low)),
      false,
    );
  });
});

describe("既定リスクマトリクス定数", () => {
  it("Gate1/2 用は Low×Medium を許可し、Gate3 用は Low×Low のみ許可する", () => {
    assert.equal(DEFAULT_RISK_MATRIX_DTO.isAllowed("Low", "Medium"), true);
    assert.equal(
      DEFAULT_GATE3_RISK_MATRIX_DTO.isAllowed("Low", "Medium"),
      false,
    );
    assert.equal(DEFAULT_GATE3_RISK_MATRIX_DTO.isAllowed("Low", "Low"), true);
  });
});
