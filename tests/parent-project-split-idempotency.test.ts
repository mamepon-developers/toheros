import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/project");
const BODY = "説明文\n\n## A\n内容A\n\n## B\n内容B\n\n## C\n内容C";

type Child = { title: string; labels: string[]; linked: boolean };
type Fail = "create" | "record" | "link" | "sync";

function buildHarness() {
  const c = createContainer({});
  const children = new Map<number, Child>();
  const live = {
    body: BODY,
    labels: ["status:projectgroup", "AI"],
    /** 指定した操作が N 回目に 1 度だけ失敗する */
    fail: null as { op: Fail; at: number } | null,
  };
  const synced: number[] = [],
    waits: string[] = [],
    parentStatuses: string[] = [];
  let writes = 0;

  const step = (op: Fail): void => {
    if (live.fail?.op !== op || --live.fail.at > 0) return;
    live.fail = null;
    throw new Error(`${op} failed`);
  };

  c.rebind(DI_TYPES.IssuePresenter).toConstantValue({
    createIssue: async (
      _r: unknown,
      input: { title: string; labels: readonly string[] },
    ) => {
      step("create");
      writes++;
      const n = 101 + children.size;
      children.set(n, {
        title: input.title,
        labels: [...input.labels],
        linked: false,
      });
      return {
        id: new vo.CountVo(n),
        nodeId: new vo.TextVo(`N_${n}`),
        issueNumber: new vo.IssueNumber(n),
        htmlUrl: new vo.TextVo(`https://example.invalid/${n}`),
      };
    },
    updateIssueBody: async (_r: unknown, _n: unknown, body: string) => {
      step("record");
      writes++;
      live.body = body;
    },
    linkSubIssue: async (
      _r: unknown,
      input: { childIssueNumber: vo.IssueNumber },
    ) => {
      step("link");
      writes++;
      const child = children.get(input.childIssueNumber.getValue());
      assert.ok(child);
      child.linked = true;
    },
    postComment: async () => void writes++,
    postWaitComment: async (_r: unknown, _n: unknown, reason: string) =>
      void waits.push(reason),
  });
  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    syncIssueLabels: async (i: {
      issueNumber: vo.IssueNumber;
      status: vo.KanbanStatus;
    }) => {
      const n = i.issueNumber.getValue(),
        child = children.get(n);
      if (!child) return void parentStatuses.push(i.status.getValue());
      step("sync");
      writes++;
      child.labels = [`status:${i.status.getValue()}`];
      synced.push(n);
    },
  });

  const config = c
    .get<IConfigLogic>(DI_TYPES.ConfigLogic)
    .normalizeConfig({ language: "ja" });
  const issue = (
    n: number,
    title: string,
    body: string,
    labels: readonly string[],
  ): IssueContextDto => ({
    repository: REPO,
    issueNumber: new vo.IssueNumber(n),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo(title),
    body: new vo.BodyVo(body),
    labels: labels.map((l) => new vo.LabelName(l)),
    status: null,
    impact: null,
    severity: null,
  });
  const parent = (): IssueContextDto => issue(17, "親", live.body, live.labels);
  const linkedSubIssues = (): IssueContextDto[] =>
    [...children]
      .filter(([, child]) => child.linked)
      .map(([n, child]) => issue(n, child.title, "", child.labels));

  // 起動時点の古いスナップショット（再実行のたびに最新状態の再取得が必要になる）
  const stale = parent();
  const run = () =>
    c
      .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
      .splitParent({
        issue: stale,
        issueNodeId: "I_17",
        defaultBranch: new vo.BranchName("main"),
        config,
        triggerLabel: "AI",
        existingSubIssues: [],
        reloadParentBody: async () => live.body,
        reloadLatestState: async () => ({
          issue: parent(),
          issueEvents: [],
          hasParent: new vo.FlagVo(false),
          existingSubIssueCount: new vo.CountVo(linkedSubIssues().length),
          existingSubIssues: linkedSubIssues(),
        }),
      });

  return {
    live,
    children,
    synced,
    waits,
    parentStatuses,
    writes: () => writes,
    run,
  };
}

const assertComplete = (h: ReturnType<typeof buildHarness>): void => {
  assert.deepEqual(
    [...h.children.values()].map((x) => [x.title, x.linked, ...x.labels]),
    ["A", "B", "C"].map((t) => [t, true, "status:backlog"]),
  );
};

describe("Issue #1317: 親分割の再実行と途中失敗からの復旧", () => {
  it("最新のラベルが対象外になっていれば何も書き込まない", async () => {
    const h = buildHarness();
    h.live.labels = ["status:wait", "AI"];
    const res = await h.run();
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "skipped");
    assert.equal(h.writes(), 0);
    assert.deepEqual([h.parentStatuses, h.waits], [[], []]);
  });

  it("全件作成済みで再実行しても子 Issue は増えない", async () => {
    const h = buildHarness();
    await h.run();
    const res = await h.run();
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "skipped");
    assertComplete(h);
  });

  const failures: ReadonlyArray<readonly [string, Fail]> = [
    ["2 件目の作成", "create"],
    ["2 件目の記録", "record"],
    ["2 件目のリンク", "link"],
    ["2 件目のボード・ラベル同期", "sync"],
  ];
  for (const [name, op] of failures) {
    it(`${name}で失敗した後の再実行では不足分だけを処理する`, async () => {
      const h = buildHarness();
      h.live.fail = { op, at: 2 };
      const first = await h.run();
      assert.equal(first.success, false);
      assert.deepEqual(h.parentStatuses, ["wait"]);
      assert.equal(h.waits.length, 1);
      for (const n of h.children.keys())
        assert.ok(h.waits[0]?.includes(`#${n}`));

      const second = await h.run();
      assert.ok(second.success);
      assertComplete(h);
    });
  }

  it("最後の子の同期に失敗した場合も再実行で Backlog を補正する", async () => {
    const h = buildHarness();
    h.live.fail = { op: "sync", at: 3 };
    await h.run();
    const last = h.children.get(103);
    assert.ok(last);
    last.labels = [];
    const res = await h.run();
    assert.ok(res.success);
    assert.ok(h.synced.includes(103));
    assertComplete(h);
  });

  it("再実行では先へ進んだ子の Status を Backlog に戻さない", async () => {
    const h = buildHarness();
    await h.run();
    const first = h.children.get(101);
    assert.ok(first);
    first.labels = ["status:ready"];
    h.synced.length = 0;
    await h.run();
    assert.deepEqual(h.synced, [102, 103]);
    assert.deepEqual(first.labels, ["status:ready"]);
  });

  it("再実行時の本文更新では管理ブロック外の最新の内容を保持する", async () => {
    const h = buildHarness();
    h.live.fail = { op: "create", at: 2 };
    await h.run();
    h.live.body = `${h.live.body}\n\n人が追記したメモ`;
    await h.run();
    assert.ok(h.live.body.startsWith(BODY));
    assert.ok(h.live.body.endsWith("人が追記したメモ"));
    assertComplete(h);
  });
});
