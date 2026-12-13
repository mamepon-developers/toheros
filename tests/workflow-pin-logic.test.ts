import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowPinLogic } from "../src/logic/implement/WorkflowPinLogic.ts";

const SHA = "b".repeat(40);
const REPO = "mamepon-developers/toheros";
const uses = (ref: string, comment = " # v1.4.0") =>
  `jobs:\n  a:\n    uses: ${REPO}/.github/workflows/r.yml@${ref}${comment}\n`;
const logic = new WorkflowPinLogic();
const tags = new Map([["v1.4.0", SHA]]);

describe("WorkflowPinLogic", () => {
  it("SHA とタグが一致すれば成功する", () => {
    const r = logic.verifyPins(uses(SHA), REPO, tags);
    assert.equal(r.success, true);
    assert.equal(r.success && r.data?.[0]?.tag.getValue(), "v1.4.0");
  });

  it("他リポジトリの uses は無視する", () => {
    const y = `${uses(SHA)}    uses: actions/checkout@v4\n`;
    assert.equal(logic.verifyPins(y, REPO, tags).success, true);
  });

  it("タグ未存在は fail", () => {
    assert.equal(logic.verifyPins(uses(SHA), REPO, new Map()).success, false);
  });

  it("SHA 不一致（注釈付きタグ dereference 後との不一致含む）は fail", () => {
    const tagObjectSha = new Map([["v1.4.0", "c".repeat(40)]]);
    assert.equal(
      logic.verifyPins(uses(SHA), REPO, tagObjectSha).success,
      false,
    );
  });

  it("# vX.Y.Z コメント欠落は fail", () => {
    assert.equal(logic.verifyPins(uses(SHA, ""), REPO, tags).success, false);
  });

  it("40 桁でない ref は fail", () => {
    assert.equal(logic.verifyPins(uses("v1.4.0"), REPO, tags).success, false);
    assert.equal(logic.verifyPins(uses("abc123"), REPO, tags).success, false);
  });

  it("対象 uses が無ければ fail", () => {
    assert.equal(logic.verifyPins("jobs: {}\n", REPO, tags).success, false);
  });
});
