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

const PARENT = "mamepon-developers/toheros";
const CHILD = "mamepon-developers/child-app";
const MARKER = "<!-- ai-spec-generated -->";

function harness(claudeOut: unknown, failCreateAfter?: number) {
  const c = createContainer({}),
    calls: string[] = [],
    created: string[] = [],
    bodies: Array<{ repo: string; num: number; body: string }> = [],
    comments: string[] = [],
    branches: string[] = [],
    labelSync: Array<{ repo: string; num: number; status?: unknown }> = [],
    versionSync: string[] = [],
    links: Array<{
      repo: string;
      parent: number;
      child: number;
      node?: string;
      childRepo?: string;
    }> = [];
  let seq = 700,
    createCalls = 0;
  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncVersionLabel: async (r: vo.RepositorySlug, n: vo.IssueNumber) =>
      void versionSync.push(`${r.getValue()}#${n.getValue()}`),
    syncIssueLabels: async (i: {
      repository: vo.RepositorySlug;
      issueNumber: vo.IssueNumber;
      status?: unknown;
    }) =>
      void labelSync.push({
        repo: i.repository.getValue(),
        num: i.issueNumber.getValue(),
        status: i.status,
      }),
    syncIssueKanban: async () => ({ projectItemId: "P1" }),
  });
  c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
    addLabels: async (r: vo.RepositorySlug, n: vo.IssueNumber) =>
      void calls.push(`addLabels:${r.getValue()}#${n.getValue()}`),
  });
  c.rebind(DI_TYPES.ClientPullRequestApi).toConstantValue({
    listTags: async () => [],
    branchExists: async () => true,
    createBranchFromBase: async (r: vo.RepositorySlug, b: vo.BranchName) => {
      branches.push(`${r.getValue()}:${b.getValue()}`);
      return vo.BranchCreateResultVo.Created;
    },
  });
  c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
    updateBody: async (r: vo.RepositorySlug, i: vo.IssueNumber, body: string) =>
      void bodies.push({ repo: r.getValue(), num: i.getValue(), body }),
    createComment: async (_r: unknown, _i: unknown, b: string) =>
      void comments.push(b),
    create: async (r: vo.RepositorySlug) => {
      createCalls += 1;
      if (failCreateAfter !== undefined && createCalls > failCreateAfter)
        throw new Error("create failed");
      const next = ++seq;
      created.push(r.getValue());
      return {
        id: new vo.CountVo(next),
        nodeId: new vo.TextVo(`N_${next}`),
        issueNumber: new vo.IssueNumber(next),
        htmlUrl: new vo.TextVo(`https://e/${next}`),
      };
    },
    linkSubIssue: async (
      r: vo.RepositorySlug,
      i: {
        parentIssueNumber: vo.IssueNumber;
        childIssueNumber: vo.IssueNumber;
        childNodeId?: vo.TextVo;
        childRepository?: vo.RepositorySlug;
      },
    ) => {
      calls.push(`link:${r.getValue()}`);
      links.push({
        repo: r.getValue(),
        parent: i.parentIssueNumber.getValue(),
        child: i.childIssueNumber.getValue(),
        node: i.childNodeId?.getValue(),
        childRepo: i.childRepository?.getValue(),
      });
    },
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>() => claudeOut as T,
    runAgent: async () => {},
  });
  const cfg = c
    .get<IConfigLogic>(DI_TYPES.ConfigLogic)
    .normalizeConfig({ language: "Japanese" });
  const parent: IssueContextDto = {
    repository: new vo.RepositorySlug(PARENT),
    issueNumber: new vo.IssueNumber(264),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("multi repo"),
    body: new vo.BodyVo("goal"),
    labels: [new vo.LabelName("AI"), new vo.LabelName("status:projectgroup")],
    status: vo.KanbanStatus.ProjectGroup,
    impact: null,
    severity: null,
  };
  return {
    calls,
    created,
    bodies,
    comments,
    branches,
    labelSync,
    versionSync,
    links,
    run: (childRepositories?: string[]) =>
      c.get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler).handle(
        createDecomposeProjectContext({
          issue: parent,
          defaultBranch: new vo.BranchName("develop"),
          config: cfg,
          childRepositories,
        }),
      ),
  };
}

const task = (title: string, target?: string) => ({
  title,
  impact: "Low",
  severity: "Low",
  ai_eligible: true,
  ...(target ? { target_repository: target } : {}),
});

describe("DecomposeProjectHandler multi-repo (#1106 / #1285)", () => {
  it("status:projectgroup は childRepositories 設定時でも全タスクを同一リポジトリ内のマーカー付き仕様本文で起票する", async () => {
    const h = harness({
      tasks: [
        task("self", PARENT),
        { ...task("other", CHILD), depends_on: [1] },
      ],
    });
    const res = await h.run([CHILD]);
    assert.equal(res.success && res.data?.outcome.getValue(), "decomposed");
    assert.deepEqual(h.created, [PARENT, PARENT]);
    assert.ok(h.labelSync.some((l) => l.repo === PARENT && l.num === 702));
    assert.ok(!h.labelSync.some((l) => l.repo === CHILD));
    assert.ok(h.versionSync.includes(`${PARENT}#702`));
    assert.ok(h.calls.includes(`addLabels:${PARENT}#702`));
    const selfBody = h.bodies.find((b) => b.num === 701);
    const otherBody = h.bodies.find((b) => b.num === 702);
    assert.equal(otherBody?.repo, PARENT);
    assert.ok(selfBody?.body.includes(MARKER));
    assert.ok(otherBody?.body.includes(MARKER));
    const parentBody = h.bodies.at(-1)?.body ?? "";
    assert.match(parentBody, /1\. #701 self/);
    assert.match(parentBody, /2\. #702 other.*前提: #701/);
    assert.match(parentBody, /#701 → #702/);
    assert.match(parentBody, /T1\["#701"\] --> T2\["#702"\]/);
    assert.deepEqual(h.branches, [`${PARENT}:ai/project-264`]);
  });

  it("クリティカルパス・依存表示も同一リポジトリの #N として描画される", async () => {
    const h = harness({
      tasks: [
        { ...task("child-first", CHILD), depends_on: [] },
        { ...task("self-second", PARENT), depends_on: [1] },
      ],
    });
    const res = await h.run([CHILD]);
    assert.ok(res.success);
    const parentBody = h.bodies.at(-1)?.body ?? "";
    assert.match(parentBody, /2\. #702 self-second.*前提: #701/);
    assert.match(parentBody, /#701 → #702/);
    assert.match(parentBody, /T1\["#701"\] --> T2\["#702"\]/);
  });

  it("全タスクに子 Repo の target_repository があっても同一リポジトリへ起票し統合ブランチを作成する", async () => {
    const h = harness({ tasks: [task("a", CHILD), task("b", CHILD)] });
    const res = await h.run([CHILD]);
    assert.ok(res.success);
    assert.equal(res.data?.integrationBranch?.getValue(), "ai/project-264");
    assert.deepEqual(h.branches, [`${PARENT}:ai/project-264`]);
    assert.deepEqual(h.created, [PARENT, PARENT]);
  });

  it("未登録リポジトリは自リポジトリへフォールバックし警告コメントを残す", async () => {
    const h = harness({ tasks: [task("x", "someone/unknown")] });
    const res = await h.run([CHILD]);
    assert.ok(res.success);
    assert.deepEqual(h.created, [PARENT]);
    assert.match(h.comments[0], /someone\/unknown/);
    assert.match(h.comments[0], /フォールバック/);
  });

  it("target_repository なしの従来出力は自リポジトリのみを使う", async () => {
    const h = harness({ tasks: [task("a"), task("b")] });
    const res = await h.run();
    assert.ok(res.success);
    assert.deepEqual(h.created, [PARENT, PARENT]);
    assert.deepEqual(
      h.calls.filter((c) => c.startsWith("link:")),
      [`link:${PARENT}`, `link:${PARENT}`],
    );
    assert.equal(res.data?.integrationBranch?.getValue(), "ai/project-264");
    assert.ok(!h.comments[0].includes("フォールバック"));
  });

  it("子 Repo 指定タスクも同一リポジトリの親 Issue へ Sub-issue 紐付けし自リポジトリのボードへ同期する", async () => {
    const h = harness({ tasks: [task("other", CHILD)] });
    const res = await h.run([CHILD]);
    assert.ok(res.success);
    assert.deepEqual(h.links, [
      {
        repo: PARENT,
        parent: 264,
        child: 701,
        node: "N_701",
        childRepo: undefined,
      },
    ]);
    assert.ok(h.labelSync.some((l) => l.repo === PARENT && l.num === 701));
    assert.ok(!h.labelSync.some((l) => l.repo === CHILD));
  });

  it("途中の起票失敗時は作成済みの同一リポジトリ子 Issue を #N で Wait コメントに含める", async () => {
    const h = harness(
      { tasks: [task("self", PARENT), task("other", CHILD)] },
      1,
    );
    const res = await h.run([CHILD]);
    assert.ok(!res.success);
    assert.ok(h.comments.some((c) => c.includes("#701")));
    assert.ok(!h.comments.some((c) => c.includes(`${CHILD}#`)));
  });

  it("親リポジトリでは ProjectGroup、子／単一リポジトリでは TaskGroup の呼称でコメント・子ノートを生成する", async () => {
    const hParent = harness({ tasks: [task("self", PARENT)] });
    await hParent.run([CHILD]);
    assert.match(hParent.comments[0], /ProjectGroup タスク分割完了/);
    assert.match(hParent.bodies[0].body, /\*\*親 ProjectGroup\*\*: #264/);

    const hChild = harness({ tasks: [task("sub")] });
    await hChild.run();
    assert.match(hChild.comments[0], /TaskGroup タスク分割完了/);
    assert.match(hChild.bodies[0].body, /\*\*親 TaskGroup\*\*: #264/);
  });
});
