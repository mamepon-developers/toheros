import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  PARENT_SPLIT_END_MARKER,
  PARENT_SPLIT_START_MARKER,
} from "../core/entities/constants/index.ts";
import type {
  ParentSplitMatchDto,
  ParentSplitRecordDto,
} from "../core/entities/dto/index.ts";
import {
  toItemStateVo,
  toLabelNameList,
  toOptionalLabelName,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  IssueNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentSplitLogic } from "../src/logic/implement/ParentSplitLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const kanban = new KanbanLogic(),
  logic = new ParentSplitLogic(kanban, new RiskLogic(kanban));
const repository = new RepositorySlug("owner/repo");
const text = (...lines: string[]): string => lines.join("\n");
const record = (key: string, issue: number): ParentSplitRecordDto => ({
  key: new TextVo(key),
  issueNumber: new IssueNumber(issue),
});
const sub = (issue: number, title: string, slug = "owner/repo") => ({
  repository: new RepositorySlug(slug),
  issueNumber: new IssueNumber(issue),
  title: new TextVo(title),
});
const write = (body: string, ...records: ParentSplitRecordDto[]): string =>
  logic.writeParentSplitRecords(new BodyVo(body), records).getValue();
const read = (body: string): [string, number][] =>
  logic
    .readParentSplitRecords(new BodyVo(body))
    .map((r) => [r.key.getValue(), r.issueNumber.getValue()]);
const matches = (list: readonly ParentSplitMatchDto[]): [string, number][] =>
  list.map((m) => [m.unit.key.getValue(), m.issueNumber.getValue()]);

describe("evaluateParentSplitEligibility", () => {
  const evaluate = (
    labels: string[],
    extra: {
      issueState?: string;
      triggerLabel?: string;
      hasParent?: boolean;
      parentInDifferentRepository?: boolean;
    } = {},
  ): boolean =>
    logic.evaluateParentSplitEligibility({
      issueState: toItemStateVo(extra.issueState),
      currentLabels: toLabelNameList(labels),
      triggerLabel: toOptionalLabelName(extra.triggerLabel),
      hasParent: extra.hasParent,
      parentInDifferentRepository: extra.parentInDifferentRepository,
    }).eligible;
  const labels = ["AI", "status:projectgroup"];

  it("open・AI ラベル・projectgroup の場合のみ実行可能", () => {
    assert.equal(evaluate(labels), true);
    assert.equal(evaluate(labels, { issueState: "closed" }), false);
    assert.equal(evaluate(["status:projectgroup"]), false);
    assert.equal(evaluate(["AI", "status:taskgroup"]), false);
    assert.equal(evaluate(["AI"]), false);
  });

  it("status:sync はラベル付与順にかかわらず対象外", () => {
    const both = [...labels, "status:sync"];
    for (const triggerLabel of ["status:projectgroup", "status:sync"]) {
      assert.equal(evaluate(both, { triggerLabel }), false);
    }
  });

  it("同一リポジトリの親を持つ子は対象外、別リポジトリの親は許可", () => {
    assert.equal(evaluate(labels, { hasParent: true }), false);
    assert.equal(
      evaluate(labels, { hasParent: true, parentInDifferentRepository: true }),
      true,
    );
  });
});

describe("planParentSplit", () => {
  const units = logic.parseParentSplitUnits(
    new BodyVo(text("## a", "## b", "## a", "## c")),
  );

  it("作成・リンクのみ・スキップを区別し、同名は件数で対応付ける", () => {
    const plan = logic.planParentSplit({
      units,
      parentRepository: repository,
      parentBody: new BodyVo(write("", record("a#2", 5), record("b#1", 6))),
      existingSubIssues: [
        sub(5, "a"),
        sub(7, "c", "owner/other"),
        sub(8, "無関係"),
      ],
    });
    assert.deepEqual(matches(plan.toLink), [["b#1", 6]]);
    assert.deepEqual(matches(plan.skipped), [["a#2", 5]]);
    assert.deepEqual(
      plan.toCreate.map((u) => u.key.getValue()),
      ["a#1", "c#1"],
    );
  });

  it("記録が無くても同名の Sub-issue がある件数分は作成しない", () => {
    const plan = logic.planParentSplit({
      units,
      parentRepository: repository,
      existingSubIssues: [sub(9, "a"), sub(3, " a ")],
    });
    assert.deepEqual(matches(plan.skipped), [
      ["a#1", 3],
      ["a#2", 9],
    ]);
    assert.deepEqual(
      plan.toCreate.map((u) => u.key.getValue()),
      ["b#1", "c#1"],
    );
  });
});

describe("分割記録の管理ブロック", () => {
  it("冪等に書き込み、ブロック外の本文を変えない", () => {
    for (const eol of ["\n", "\r\n"]) {
      const body = ["前置き  ", "", "## a", ""].join(eol);
      const once = write(body, record("a#1", 1));
      assert.ok(once.startsWith(body));
      assert.equal(write(once, record("a#1", 1)), once);
      const suffix = `${eol}後書き${eol}`;
      const updated = write(once + suffix, record("b#1", 2));
      assert.ok(updated.startsWith(body));
      assert.ok(updated.endsWith(PARENT_SPLIT_END_MARKER + suffix));
      assert.deepEqual(read(updated), [
        ["a#1", 1],
        ["b#1", 2],
      ]);
    }
  });

  it("タイトルに --> が含まれても壊れず、分割単位は増えない", () => {
    const body = "## A --> <!-- B";
    const source = "- [ ] x --> y";
    for (const original of [body, source]) {
      const units = logic.parseParentSplitUnits(new BodyVo(original));
      const written = write(original, record("x --> <!-- ## z#1", 4));
      assert.deepEqual(read(written), [["x --> <!-- ## z#1", 4]]);
      assert.deepEqual(logic.parseParentSplitUnits(new BodyVo(written)), units);
    }
  });

  it("未終了のフェンス・コメントがある本文でも再認識できる", () => {
    for (const body of [text("## a", "```", "code"), text("## a", "<!--")]) {
      const once = write(body, record("a#1", 1));
      assert.ok(once.endsWith(body));
      assert.equal(write(once, record("a#1", 1)), once);
      assert.deepEqual(read(once), [["a#1", 1]]);
      assert.deepEqual(
        logic.parseParentSplitUnits(new BodyVo(once)),
        logic.parseParentSplitUnits(new BodyVo(body)),
      );
    }
  });

  it("コード例や対にならない開始マーカーは書き換えない", () => {
    for (const body of [
      text("```", PARENT_SPLIT_START_MARKER, PARENT_SPLIT_END_MARKER, "```"),
      text(PARENT_SPLIT_START_MARKER, "本文"),
    ]) {
      const once = write(body, record("a#1", 1));
      assert.ok(once.startsWith(body));
      assert.equal(write(once, record("a#1", 1)), once);
    }
  });

  it("記録が無ければ本文を変えない", () => {
    assert.equal(write("本文"), "本文");
  });
});
