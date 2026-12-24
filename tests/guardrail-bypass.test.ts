import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TextVo } from "../core/entities/vo/index.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";

const logic = new DiffGuardrailLogic();
const guardrails = {
  protectedGlobs: [new TextVo(".github/**"), new TextVo("package.json")],
};
const run = (numstatOutput: string, rawDiffOutput = "") =>
  logic.evaluate({ numstatOutput, rawDiffOutput, guardrails });

describe("DiffGuardrailLogic protectedGlobs 迂回対策", () => {
  it("保護パスからのリネーム（移動元）が違反として検出される", () => {
    const res = run("1\t0\t.github/x.yml => docs/x.yml");
    assert.equal(res.passed.getValue(), false);
    assert.ok(
      res.violations.some((v) => v.getValue().includes(".github/x.yml")),
    );
  });

  it("保護パスへのリネーム（移動先）が違反として検出される", () => {
    const res = run("1\t0\tdocs/x.yml => .github/x.yml");
    assert.equal(res.passed.getValue(), false);
    assert.ok(
      res.violations.some((v) => v.getValue().includes(".github/x.yml")),
    );
  });

  it("波括弧形式のリネーム（移動元・移動先）も検出される", () => {
    assert.equal(run("0\t0\t{.github => docs}/x.yml").passed.getValue(), false);
    assert.equal(run("0\t0\t{docs => .github}/x.yml").passed.getValue(), false);
  });

  // 大文字小文字非依存の FS（macOS / Windows）では .GitHub は .github と同一視されるため、
  // 厳格側に倒して保護パスとして判定する（誤検知より迂回防止を優先）。
  it(".GitHub/workflows/a.yml は大文字小文字を無視して保護パスと判定される", () => {
    assert.equal(run("1\t0\t.GitHub/workflows/a.yml").passed.getValue(), false);
  });

  // git の出力は通常正規化済みだが、./ や .. を含む表記も防御的に正規化して判定する。
  it("./.github/a.yml は保護パスと判定される", () => {
    assert.equal(run("1\t0\t./.github/a.yml").passed.getValue(), false);
  });

  it("docs/../.github/a.yml は保護パスと判定される", () => {
    assert.equal(run("1\t0\tdocs/../.github/a.yml").passed.getValue(), false);
  });

  it("保護対象外の類似パスは誤検知しない", () => {
    assert.equal(run("1\t0\tdocs/github/a.yml").passed.getValue(), true);
    assert.equal(run("1\t0\tdocs/.github-notes.md").passed.getValue(), true);
  });

  // numstat にはファイルモードが含まれないため、シンボリックリンク（mode 120000）も
  // パスのみで判定する。保護パス配下なら違反、保護対象外パスのリンクは（リンク先に
  // 関わらず）許容範囲として通過することをここで固定する。
  it("シンボリックリンク(120000)が保護パスに追加された場合は違反になる", () => {
    const raw =
      "diff --git a/.github/link b/.github/link\nnew file mode 120000\n";
    assert.equal(run("1\t0\t.github/link", raw).passed.getValue(), false);
  });

  it("保護対象外パスのシンボリックリンク(120000)は通過する（許容範囲）", () => {
    const raw = "diff --git a/docs/link b/docs/link\nnew file mode 120000\n";
    assert.equal(run("1\t0\tdocs/link", raw).passed.getValue(), true);
  });
});
