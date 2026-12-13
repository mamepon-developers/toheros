import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EngineOriginLogic } from "../src/logic/implement/EngineOriginLogic.ts";

const SHA = "a".repeat(40);
const base = {
  aud: "toheros-engine-ref",
  job_workflow_sha: SHA,
  job_workflow_ref:
    "mamepon-developers/toheros/.github/workflows/reusable-x.yml@refs/tags/v1.4.0",
};
const logic = new EngineOriginLogic();

describe("EngineOriginLogic", () => {
  it("正常なペイロードから engine_repo/ref/sha を返す", () => {
    const r = logic.verifyPayload(base);
    assert.equal(r.success, true);
    if (r.success) {
      assert.equal(r.data?.engineRepo.getValue(), "mamepon-developers/toheros");
      assert.equal(r.data?.engineRef.getValue(), "refs/tags/v1.4.0");
      assert.equal(r.data?.engineSha.getValue(), SHA);
      assert.equal(r.data?.isMutableRef.getValue(), false);
    }
  });

  it("単一要素配列の aud を許容する", () => {
    assert.equal(
      logic.verifyPayload({ ...base, aud: ["toheros-engine-ref"] }).success,
      true,
    );
  });

  it("aud が不一致・複数要素・欠落なら fail", () => {
    assert.equal(logic.verifyPayload({ ...base, aud: "x" }).success, false);
    assert.equal(
      logic.verifyPayload({ ...base, aud: ["toheros-engine-ref", "y"] })
        .success,
      false,
    );
    const { aud: _aud, ...noAud } = base;
    assert.equal(logic.verifyPayload(noAud).success, false);
  });

  it("job_workflow_sha が不正なら fail", () => {
    for (const sha of ["A".repeat(40), "a".repeat(39), 1, undefined]) {
      assert.equal(
        logic.verifyPayload({ ...base, job_workflow_sha: sha }).success,
        false,
      );
    }
  });

  it("job_workflow_ref が不正なら fail", () => {
    for (const ref of [
      "foo",
      "o/r/.github/workflows/x.yml@main",
      "o/r/other/x.yml@refs/heads/main",
      undefined,
    ]) {
      assert.equal(
        logic.verifyPayload({ ...base, job_workflow_ref: ref }).success,
        false,
      );
    }
  });

  it("refs/heads/* は成功し可変フラグが立つ", () => {
    const r = logic.verifyPayload({
      ...base,
      job_workflow_ref: "o/r/.github/workflows/x.yml@refs/heads/main",
    });
    assert.equal(r.success, true);
    if (r.success) assert.equal(r.data?.isMutableRef.getValue(), true);
  });

  it("JWT 文字列をデコードして検証する", () => {
    const enc = (o: unknown) =>
      Buffer.from(JSON.stringify(o)).toString("base64url");
    assert.equal(
      logic.parseToken(`${enc({ alg: "RS256" })}.${enc(base)}.sig`).success,
      true,
    );
    assert.equal(logic.parseToken("a.b").success, false);
    assert.equal(logic.parseToken("a.!!.c").success, false);
    assert.equal(logic.parseToken("a.bm90anNvbg.c").success, false);
  });
});
