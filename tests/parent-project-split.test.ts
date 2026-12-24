import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import { createDecomposeProjectContext } from "./helpers/mocks.ts";

const PARENT_REPO = "mamepon-developers/project";

function buildHarness(opts: {
  body: string;
  labels?: readonly string[];
  board?: boolean;
  failLinkOnce?: boolean;
}) {
  const c = createContainer({});
  const state = { body: opts.body, seq: 100, failLink: !!opts.failLinkOnce };
  const events: string[] = [],
    created: Array<{ title: string; body: string; labels: string[] }> = [],
    linked: number[] = [],
    synced: Array<{ num: number; status?: string; board: boolean }> = [],
    waits: Array<{ reason: string; category?: string }> = [],
    comments: string[] = [],
    subIssues: IssueContextDto[] = [],
    forbidden: string[] = [];

  c.rebind(DI_TYPES.IssuePresenter).toConstantValue({
    createIssue: async (
      r: vo.RepositorySlug,
      input: { title: string; body: string; labels?: readonly string[] },
    ) => {
      assert.equal(r.getValue(), PARENT_REPO);
      const n = ++state.seq;
      created.push({
        title: input.title,
        body: input.body,
        labels: [...(input.labels ?? [])],
      });
      events.push(`create:${n}`);
      return {
        id: new vo.CountVo(n),
        nodeId: new vo.TextVo(`N_${n}`),
        issueNumber: new vo.IssueNumber(n),
        htmlUrl: new vo.TextVo(`https://example.invalid/${n}`),
      };
    },
    updateIssueBody: async (
      _r: vo.RepositorySlug,
      n: vo.IssueNumber,
      body: string,
    ) => {
      assert.equal(n.getValue(), 17);
      state.body = body;
      events.push("record");
    },
    linkSubIssue: async (
      _r: vo.RepositorySlug,
      input: {
        parentIssueNumber: vo.IssueNumber;
        childIssueNumber: vo.IssueNumber;
      },
    ) => {
      const n = input.childIssueNumber.getValue();
      if (state.failLink) {
        state.failLink = false;
        throw new Error("link failed");
      }
      assert.equal(input.parentIssueNumber.getValue(), 17);
      linked.push(n);
      events.push(`link:${n}`);
      subIssues.push({
        repository: new vo.RepositorySlug(PARENT_REPO),
        issueNumber: input.childIssueNumber,
        state: vo.ItemStateVo.Open,
        title: new vo.TextVo(created[n - 101]?.title ?? ""),
        body: new vo.BodyVo(""),
        labels: [new vo.LabelName("status:backlog")],
        status: vo.KanbanStatus.Backlog,
        impact: null,
        severity: null,
      });
    },
    postComment: async (_r: unknown, _n: unknown, body: string) =>
      void comments.push(body),
    postWaitComment: async (
      _r: unknown,
      _n: unknown,
      reason: string,
      _locale: unknown,
      category?: string,
    ) => void waits.push({ reason, category }),
  });
  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    syncIssueLabels: async (i: {
      issueNumber: vo.IssueNumber;
      board?: unknown;
      status?: vo.KanbanStatus;
    }) =>
      void synced.push({
        num: i.issueNumber.getValue(),
        status: i.status?.getValue(),
        board: !!i.board,
      }),
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    runJson: async () => void forbidden.push("claude"),
    runAgent: async () => void forbidden.push("claude"),
  });
  c.rebind(DI_TYPES.PullRequestPresenter).toConstantValue({
    createRemoteBranchFromBase: async () => void forbidden.push("branch"),
  });

  const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    language: "ja",
    ...(opts.board
      ? { board: { owner: "mamepon-developers", projectNumber: 1 } }
      : {}),
  });
  const parent = (): IssueContextDto => ({
    repository: new vo.RepositorySlug(PARENT_REPO),
    issueNumber: new vo.IssueNumber(17),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("親 Project"),
    body: new vo.BodyVo(state.body),
    labels: (opts.labels ?? ["status:projectgroup", "AI"]).map(
      (l) => new vo.LabelName(l),
    ),
    status: null,
    impact: null,
    severity: null,
  });

  return {
    state,
    events,
    created,
    linked,
    synced,
    waits,
    comments,
    forbidden,
    run: () =>
      c
        .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
        .splitParent(
          createDecomposeProjectContext({
            issue: parent(),
            issueNodeId: "I_PARENT_17",
            defaultBranch: new vo.BranchName("main"),
            config,
            triggerLabel: "AI",
            existingSubIssues: [...subIssues],
            reloadParentBody: async () => state.body,
          }),
        ),
  };
}

const headings = (n: number): string =>
  Array.from({ length: n }, (_, i) => `## 単位${i + 1}\n内容${i + 1}`).join(
    "\n\n",
  );

describe("Issue #1316: 親分割で Backlog の子 Issue を作成してリンクする", () => {
  const cases: ReadonlyArray<readonly [string, string, number]> = [
    ["## 見出し 3 件", headings(3), 3],
    [
      "## 見出し 2 件と配下のチェックリスト 5 件",
      "## A\n- [ ] 1\n- [ ] 2\n- [ ] 3\n\n## B\n- [ ] 4\n- [ ] 5",
      2,
    ],
    [
      "未完了 3 件と完了 2 件のチェックリスト",
      "- [ ] a\n- [ ] b\n- [ ] c\n- [x] d\n- [x] e",
      3,
    ],
  ];
  for (const [name, body, count] of cases) {
    it(`${name}の本文では ${count} 件の子 Issue を作成する`, async () => {
      const h = buildHarness({ body });
      const res = await h.run();
      assert.ok(res.success && res.data);
      assert.equal(res.data.outcome.getValue(), "decomposed");
      assert.equal(res.data.createdChildNumbers.length, count);
      assert.equal(res.data.integrationBranch, null);
      assert.equal(h.created.length, count);
      assert.equal(h.linked.length, count);
    });
  }

  it("子 Issue は status:backlog のみを持ち、リンクより先に記録し、ボードへ Backlog を同期する", async () => {
    const h = buildHarness({ body: headings(2), board: true });
    await h.run();
    for (const child of h.created)
      assert.deepEqual(child.labels, ["status:backlog"]);
    assert.deepEqual(h.events, [
      "create:101",
      "record",
      "link:101",
      "create:102",
      "record",
      "link:102",
    ]);
    // 親のステータスは変更せず、子のみ Backlog を同期する
    assert.deepEqual(h.synced, [
      { num: 101, status: "backlog", board: true },
      { num: 102, status: "backlog", board: true },
    ]);
    assert.ok(h.state.body.startsWith(headings(2)));
    assert.equal(h.comments.length, 1);
    assert.equal(h.waits.length, 0);
    assert.deepEqual(h.forbidden, []);
  });

  for (const body of ["", "説明のみ", "- [x] 完了済み"]) {
    it(`分割単位が無い本文（${JSON.stringify(body)}）では作成せず停止する`, async () => {
      const h = buildHarness({ body });
      const res = await h.run();
      assert.ok(res.success && res.data);
      assert.equal(res.data.outcome.getValue(), "escalated_wait");
      assert.equal(h.created.length, 0);
      assert.equal(h.waits.length, 1);
      assert.equal(h.waits[0]?.category, "human_decision_required");
      assert.deepEqual(h.synced, [{ num: 17, status: "wait", board: false }]);
    });
  }

  it("実行対象外（AI ラベルなし）の場合は何も書き込まない", async () => {
    const h = buildHarness({
      body: headings(2),
      labels: ["status:projectgroup"],
    });
    const res = await h.run();
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "skipped");
    assert.deepEqual(
      [h.events, h.synced, h.comments, h.waits, h.forbidden],
      [[], [], [], [], []],
    );
  });

  it("リンク失敗後の再実行では記録済みの子を作り直さずにリンクする", async () => {
    const h = buildHarness({ body: headings(2), failLinkOnce: true });
    const first = await h.run();
    assert.equal(first.success, false);
    assert.equal(h.waits[0]?.category, "execution_error");
    assert.ok(h.waits[0]?.reason.includes("#101"));

    const second = await h.run();
    assert.ok(second.success);
    assert.equal(h.created.length, 2);
    assert.deepEqual(h.linked, [101, 102]);
  });
});
