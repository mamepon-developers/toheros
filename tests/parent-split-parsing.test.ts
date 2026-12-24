import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHILD_PR_LINKS_END_MARKER,
  CHILD_PR_LINKS_START_MARKER,
  PR_SECTION_END_MARKER,
  PR_SECTION_START_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../core/entities/constants/index.ts";
import { BodyVo } from "../core/entities/vo/index.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentSplitLogic } from "../src/logic/implement/ParentSplitLogic.ts";
import { parseParentSplitUnits } from "../src/logic/implement/ParentSplitParsing.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const text = (...lines: string[]): string => lines.join("\n");
const titles = (body: string): string[] =>
  parseParentSplitUnits(new BodyVo(body)).map((u) => u.title.getValue());
const bodies = (body: string): unknown[] =>
  parseParentSplitUnits(new BodyVo(body)).map((u) => u.body.getValue());

describe("parseParentSplitUnits", () => {
  it("## 見出しごとに 1 単位を返し、配下のチェックリストは分割しない", () => {
    const body = text(
      "前置き",
      "## 認証",
      "- [ ] a",
      "- [ ] b",
      "### 詳細",
      "- [ ] c",
      "   ## 通知 ##",
      "- [ ] d",
      "- [ ] e",
    );
    assert.deepEqual(titles(body), ["認証", "通知"]);
    assert.deepEqual(bodies(body), [
      text("- [ ] a", "- [ ] b", "### 詳細", "- [ ] c"),
      text("- [ ] d", "- [ ] e"),
    ]);
  });

  it("## が無ければ未チェック項目ごと（入れ子を含む）に分割する", () => {
    const body = text(
      "### 小見出し",
      "- [ ] a",
      "  補足",
      "  - [ ] b",
      "- [x] c",
      "- [X] d",
      "* [ ] e",
    );
    assert.deepEqual(titles(body), ["a", "b", "e"]);
    assert.deepEqual(bodies(body), [
      text("- [ ] a", "  補足"),
      "  - [ ] b",
      "* [ ] e",
    ]);
  });

  it("フェンスコードブロック内（未終了を含む）は無視し、本文には残す", () => {
    for (const fence of ["```", "~~~"]) {
      const body = text(
        "- [ ] a",
        `  ${fence}md`,
        "  ## x",
        "  - [ ] y",
        `  ${fence}`,
        "- [ ] b",
        fence,
        "## z",
        "- [ ] w",
      );
      assert.deepEqual(titles(body), ["a", "b"]);
      assert.match(String(bodies(body)[0]), /## x/);
    }
  });

  it("長いフェンスは同じ長さ以上の閉じ記号まで継続する", () => {
    const body = text("````", "```", "## x", "````", "## a");
    assert.deepEqual(titles(body), ["a"]);
  });

  it("HTML コメント内（複数行・未終了を含む）は無視する", () => {
    const body = text(
      "<!--",
      "## x",
      "```",
      "-->",
      "- [ ] a <!-- - [ ] y -->",
      "<!-- - [ ] z -->",
      "<!--",
      "## w",
      "- [ ] v",
    );
    assert.deepEqual(titles(body), ["a"]);
  });

  it("インラインコード内の <!-- はコメント開始とみなさない", () => {
    const body = text("- [ ] `<!--` を除去する", "- [ ] b");
    assert.deepEqual(titles(body), ["`<!--` を除去する", "b"]);
  });

  it("エンジンの管理ブロックからは単位を作らない", () => {
    const blocks = [
      [UNIFIED_PR_SECTION_START_MARKER, UNIFIED_PR_SECTION_END_MARKER],
      [PR_SECTION_START_MARKER, PR_SECTION_END_MARKER],
      [CHILD_PR_LINKS_START_MARKER, CHILD_PR_LINKS_END_MARKER],
      [
        "<!-- toheros:sub-issue-progress:start -->",
        "<!-- toheros:sub-issue-progress:end -->",
      ],
    ].flatMap(([start = "", end = ""]) => [
      start,
      "## Pull Request",
      "- [ ] 管理項目",
      end,
    ]);
    const legacy = [
      PROJECT_INTEGRATION_PR_LINE_MARKER,
      "## Pull Request",
      "",
      "- Refs #1",
    ];
    assert.deepEqual(titles(text(...blocks, ...legacy)), []);
    assert.deepEqual(titles(text(...blocks, ...legacy, "- [ ] a")), ["a"]);
    assert.deepEqual(bodies(text("## a", "本文", ...blocks)), ["本文"]);
  });

  it("空本文と対象なしの本文では空配列を返す", () => {
    for (const body of [null, undefined, "", "説明のみ", "- [x] a", "##a"]) {
      assert.deepEqual(
        parseParentSplitUnits(body == null ? body : new BodyVo(body)),
        [],
      );
    }
  });

  it("タイトルは空にせず 256 文字以内に切り詰める", () => {
    assert.deepEqual(titles(text("##", "## <!-- c -->")), [
      "分割単位 1",
      "分割単位 2",
    ]);
    const [unit] = parseParentSplitUnits(new BodyVo(`## ${"😀".repeat(300)}`));
    assert.equal(Array.from(String(unit?.title.getValue())).length, 256);
    assert.equal(unit?.title.isValid(), true);
  });

  it("同名の単位は出現順のキーで区別する", () => {
    const keys = parseParentSplitUnits(
      new BodyVo(text("## a", "## b", "## a")),
    ).map((u) => u.key.getValue());
    assert.deepEqual(keys, ["a#1", "b#1", "a#2"]);
  });

  it("CRLF でも同じ結果になる", () => {
    const body = text("## a", "```", "## x", "```", "<!--", "-->", "## b", "c");
    assert.deepEqual(
      parseParentSplitUnits(new BodyVo(body.replaceAll("\n", "\r\n"))),
      parseParentSplitUnits(new BodyVo(body)),
    );
  });

  it("ParentSplitLogic は BodyVo を受け付けて委譲する", () => {
    const kanban = new KanbanLogic(),
      logic = new ParentSplitLogic(kanban, new RiskLogic(kanban));
    assert.deepEqual(
      logic.parseParentSplitUnits(new BodyVo("## a")),
      parseParentSplitUnits(new BodyVo("## a")),
    );
  });
});
