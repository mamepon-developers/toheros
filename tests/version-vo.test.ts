import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
  LABEL_PREFIX_VERSION,
  LABEL_VERSION_MAJOR,
  LABEL_VERSION_MINOR,
  LABEL_VERSION_PATCH,
} from "../core/entities/constants/LabelsConst.ts";
import {
  SemVerVo,
  TagBranchPatternVo,
  VersionBumpVo,
} from "../core/entities/vo/index.ts";

describe("version:* ラベル定数", () => {
  it("プレフィックスと色・説明が定義されている", () => {
    assert.equal(LABEL_PREFIX_VERSION, "version:");
    for (const l of [
      LABEL_VERSION_MAJOR,
      LABEL_VERSION_MINOR,
      LABEL_VERSION_PATCH,
    ]) {
      assert.ok(l.startsWith("version:"));
      assert.ok(LABEL_COLORS[l]);
      assert.ok(LABEL_DESCRIPTIONS[l]);
    }
  });
});

describe("VersionBumpVo", () => {
  it("ラベルから変換し逆変換できる", () => {
    assert.equal(VersionBumpVo.fromLabel("version:major").getValue(), "major");
    assert.equal(
      VersionBumpVo.fromLabel("version:patch").toLabel(),
      "version:patch",
    );
    assert.equal(new VersionBumpVo("minor").toLabel(), LABEL_VERSION_MINOR);
  });
  it("未指定・不正値は minor にフォールバックする", () => {
    assert.equal(VersionBumpVo.fromValue(undefined).getValue(), "minor");
    assert.equal(VersionBumpVo.fromValue("huge").getValue(), "minor");
    assert.equal(VersionBumpVo.fromLabel("impact:low").getValue(), "minor");
    assert.equal(VersionBumpVo.fromLabel(null).getValue(), "minor");
    assert.equal(VersionBumpVo.fromValue(" MAJOR ").getValue(), "major");
  });
  it("大小比較と max", () => {
    const p = new VersionBumpVo("patch");
    const m = new VersionBumpVo("minor");
    const M = new VersionBumpVo("major");
    assert.ok(p.compareTo(m) < 0);
    assert.ok(M.compareTo(m) > 0);
    assert.equal(m.compareTo(new VersionBumpVo("minor")), 0);
    assert.equal(p.max(m).getValue(), "minor");
    assert.equal(M.max(p).getValue(), "major");
    assert.equal(m.max(M).getValue(), "major");
  });
});

describe("SemVerVo", () => {
  it("v 有無・0.0.0 をパースできる", () => {
    for (const s of ["0.0.0", "v1.3.1", "1.3.1", "10.20.30"]) {
      assert.ok(new SemVerVo(s).isValid(), s);
    }
    assert.equal(new SemVerVo("v1.3.1").minor, 3);
    assert.equal(new SemVerVo("v1.3.1").toPlainString(), "1.3.1");
  });
  it("プレリリースや非 SemVer は不正", () => {
    for (const s of ["1.0.0-rc.1", "1.0", "a.b.c", "", "01.0.0", "1.0.0+b"]) {
      assert.equal(new SemVerVo(s).isValid(), false, s);
    }
  });
  it("比較は数値で決定論的", () => {
    assert.ok(new SemVerVo("1.10.0").compareTo(new SemVerVo("1.9.9")) > 0);
    assert.ok(new SemVerVo("v1.3.1").compareTo(new SemVerVo("2.0.0")) < 0);
    assert.equal(new SemVerVo("v1.3.1").compareTo(new SemVerVo("1.3.1")), 0);
  });
  it("影響度別 bump", () => {
    const v = new SemVerVo("v1.3.1");
    assert.equal(v.bump(new VersionBumpVo("patch")).toString(), "1.3.2");
    assert.equal(v.bump(new VersionBumpVo("minor")).toString(), "1.4.0");
    assert.equal(v.bump(new VersionBumpVo("major")).toString(), "2.0.0");
    assert.equal(
      new SemVerVo("0.0.0").bump(new VersionBumpVo("patch")).toString(),
      "0.0.1",
    );
  });
});

describe("TagBranchPatternVo", () => {
  it("{{VERSION}} 必須でバリデーションする", () => {
    assert.ok(TagBranchPatternVo.default().isValid());
    assert.equal(
      TagBranchPatternVo.default().getValue(),
      "feature/tag-{{VERSION}}",
    );
    assert.equal(new TagBranchPatternVo("feature/tag").isValid(), false);
    assert.equal(
      new TagBranchPatternVo("a/{{VERSION}}/{{VERSION}}").isValid(),
      false,
    );
    assert.equal(
      new TagBranchPatternVo("a/{{VERSION}}-{{OTHER}}").isValid(),
      false,
    );
  });
  it("展開とバージョン逆抽出", () => {
    const p = TagBranchPatternVo.default();
    assert.equal(p.expand("1.3.1"), "feature/tag-1.3.1");
    assert.equal(p.extractVersion("feature/tag-1.3.1"), "1.3.1");
    assert.equal(p.extractVersion("feature/tag-v1.3.1"), "v1.3.1");
    assert.equal(p.extractVersion("feature/issue-1"), null);
    assert.equal(p.extractVersion("feature/tag-1.3.1-rc.1"), null);
  });
});
