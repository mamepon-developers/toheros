import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ReadmeLineRangeVo } from "../core/entities/vo/index.ts";
import { ReadmeTranslationLogic } from "../src/logic/implement/ReadmeTranslationLogic.ts";

const logic = new ReadmeTranslationLogic();

const rangesOf = (diff: string, exists = true) => {
  const r = logic.extractChangedRanges(diff, exists);
  return {
    ranges: r.ranges.map((x) => ({ start: x.start, end: x.end })),
    deletedAt: r.deletedAt.map((n) => n.getValue()),
    fullTranslation: r.fullTranslation.getValue(),
  };
};
const verdictOf = (src: string, dst: string) => {
  const r = logic.validateTranslation(src, dst);
  return { ok: r.ok.getValue(), errors: r.errors.map((e) => e.getValue()) };
};

describe("ReadmeTranslationLogic", () => {
  it("複数ハンクの変更行範囲を昇順で返す", () => {
    const diff = "@@ -10,2 +12,3 @@ x\n-a\n+b\n@@ -1 +1 @@\n-a\n+b\n";
    const r = rangesOf(diff);
    assert.deepEqual(r.ranges, [
      { start: 1, end: 1 },
      { start: 12, end: 14 },
    ]);
    assert.equal(r.fullTranslation, false);
  });
  it("空 diff は空の範囲を返す", () => {
    assert.deepEqual(rangesOf(""), {
      ranges: [],
      deletedAt: [],
      fullTranslation: false,
    });
  });
  it("追加のみのハンクで追加行範囲を返す", () => {
    const r = rangesOf("@@ -5,0 +6,2 @@\n+a\n+b\n");
    assert.deepEqual(r.ranges, [{ start: 6, end: 7 }]);
    assert.deepEqual(r.deletedAt, []);
  });
  it("削除のみのハンクは範囲と区別して返す", () => {
    const r = rangesOf("@@ -5,2 +4,0 @@\n-a\n-b\n");
    assert.deepEqual(r.ranges, []);
    assert.deepEqual(r.deletedAt, [4]);
  });
  it("README.en.md が存在しない場合は fullTranslation: true", () => {
    const r = rangesOf("@@ -1 +1 @@\n", false);
    assert.equal(r.fullTranslation, true);
    assert.deepEqual(r.ranges, []);
  });

  describe("validateTranslation", () => {
    const fence = "```";
    const src = `[English](README.en.md) | [日本語](README.md)\n\n${fence}bash\npnpm test\n${fence}\n\nhttps://example.com/a\n`;
    it("正常な翻訳結果は成功する", () => {
      const dst = `[English](README.en.md) | [日本語](README.md)\n\n${fence}bash\npnpm test\n${fence}\n\nSee https://example.com/a\n`;
      assert.deepEqual(verdictOf(src, dst), {
        ok: true,
        errors: [],
      });
    });
    it("切り替えリンク行の欠落を検出する", () => {
      const dst = `${fence}bash\npnpm test\n${fence}\nhttps://example.com/a\n`;
      const r = verdictOf(src, dst);
      assert.equal(r.ok, false);
      assert.equal(r.errors.length, 1);
      assert.match(r.errors[0] ?? "", /\[日本語\]\(README\.md\)/);
    });
    it("原文が English リンクのみで翻訳結果が 日本語 リンクのみなら成功する", () => {
      const s = `[English](README.en.md)\n`;
      const d = `[日本語](README.md)\n`;
      assert.deepEqual(verdictOf(s, d), {
        ok: true,
        errors: [],
      });
    });
    it("翻訳結果に 日本語 リンクが無い場合は該当エラーのみ返す", () => {
      const s = `[English](README.en.md)\n`;
      const d = `[English](README.en.md)\n`;
      const r = verdictOf(s, d);
      assert.equal(r.ok, false);
      assert.deepEqual(r.errors, [
        "切り替えリンク行が欠落しています: [日本語](README.md)",
      ]);
    });
    it("翻訳結果に English リンクが無くても 日本語 リンクがあれば成功する", () => {
      const d = `[日本語](README.md)\n\n${fence}bash\npnpm test\n${fence}\n\nhttps://example.com/a\n`;
      assert.equal(verdictOf(src, d).ok, true);
    });
    it("フェンス数の不一致を検出する", () => {
      const dst = `[English](README.en.md) | [日本語](README.md)\n${fence}bash\npnpm test\nhttps://example.com/a\n`;
      const r = verdictOf(src, dst);
      assert.equal(r.ok, false);
      assert.match(r.errors[0] ?? "", /フェンス数/);
    });
    it("URL の欠落を検出する", () => {
      const dst = `[English](README.en.md) | [日本語](README.md)\n${fence}bash\npnpm test\n${fence}\n`;
      const r = verdictOf(src, dst);
      assert.equal(r.ok, false);
      assert.match(r.errors[0] ?? "", /URL/);
    });
  });
});

describe("ReadmeLineRangeVo", () => {
  it("1 <= start <= end のとき有効で、start/end を参照できる", () => {
    const r = new ReadmeLineRangeVo(3, 5);
    assert.equal(r.isValid(), true);
    assert.equal([r.start, r.end].join(), "3,5");
    assert.equal(new ReadmeLineRangeVo(4, 4).isValid(), true);
  });
  it("start > end・0 以下・小数・NaN は不正", () => {
    for (const [s, e] of [
      [5, 3],
      [0, 2],
      [-1, 2],
      [1.5, 2],
      [1, Number.NaN],
    ] as const) {
      assert.equal(new ReadmeLineRangeVo(s, e).isValid(), false, `${s}-${e}`);
    }
  });
  it("等価性: 同値なら等価、異なれば非等価", () => {
    assert.equal(
      new ReadmeLineRangeVo(1, 2).equals(new ReadmeLineRangeVo(1, 2)),
      true,
    );
    assert.equal(
      new ReadmeLineRangeVo(1, 2).equals(new ReadmeLineRangeVo(1, 3)),
      false,
    );
  });
  it("抽出結果の範囲 VO は常に有効", () => {
    const r = logic.extractChangedRanges("@@ -1 +1,3 @@\n", true);
    assert.equal(
      r.ranges.every((x) => x.isValid()),
      true,
    );
  });
});
