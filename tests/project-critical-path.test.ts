import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import { getMessages } from "../core/entities/constants/index.ts";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import { type ILogger, Logger } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CountVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { DecomposeProjectHandler } from "../src/handler/implement/DecomposeProjectHandler.ts";
import { renderCriticalPath } from "../src/handler/implement/DecomposeProjectSupport.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentSplitLogic } from "../src/logic/implement/ParentSplitLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type {
  IDecompositionLogic,
  RawChildTaskInputDto,
} from "../src/logic/interfaces/IDecompositionLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { createDecomposeProjectContext } from "./helpers/mocks.ts";

const createHarness = (nextJson: unknown) => {
  let nextIssueNum = 100;
  const bodies = new Map<number, string>();
  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
    [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
    [DI_TYPES.VersionLogic, VersionLogic],
    [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
    [DI_TYPES.DecompositionLogic, DecompositionLogic],
    [DI_TYPES.SyncLogic, SyncLogic],
    [DI_TYPES.ParentSplitLogic, ParentSplitLogic],
    [DI_TYPES.DecomposeProjectHandler, DecomposeProjectHandler],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>() => nextJson as T,
    runAgent: async () => {},
  });
  c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    async syncVersionLabel() {},
    async syncIssueLabels() {},
  } as unknown as IKanbanPresenter);
  c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
    renderSpecBody: () => "<!-- ai-spec-generated -->",
    formatProjectIntegrationPrLine: () => "統合 PR: 未作成",
    postComment: async () => {},
    postWaitComment: async () => {},
    createIssue: async () => {
      const n = ++nextIssueNum;
      return {
        id: new CountVo(n),
        nodeId: new TextVo(`N_${n}`),
        issueNumber: new IssueNumber(n),
        htmlUrl: new TextVo(`https://github.com/o/r/issues/${n}`),
      };
    },
    updateIssueBody: async (
      _r: RepositorySlug,
      n: IssueNumber,
      body: string,
    ) => {
      bodies.set(n.getValue(), body);
    },
    addLabels: async () => {},
    linkSubIssue: async () => {},
  } as unknown as IIssuePresenter);
  c.bind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter).toConstantValue({
    createRemoteBranchFromBase: async () => ({ created: true }),
  } as unknown as IPullRequestPresenter);
  c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
  const issue: IssueContextDto = {
    repository: new RepositorySlug("mamepon-developers/toheros"),
    issueNumber: new IssueNumber(50),
    state: ItemStateVo.Open,
    title: new TextVo("Project"),
    body: new BodyVo("Spec"),
    labels: [new LabelName("AI"), new LabelName("status:taskgroup")],
    status: KanbanStatus.TaskGroup,
    impact: null,
    severity: null,
  };
  return {
    bodies,
    issue,
    configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    decomposer: c.get<IDecomposeProjectHandler>(
      DI_TYPES.DecomposeProjectHandler,
    ),
  };
};

const logic = (): IDecompositionLogic => {
  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.DecompositionLogic, DecompositionLogic],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  return c.get<IDecompositionLogic>(DI_TYPES.DecompositionLogic);
};

const task = (title: string, depends_on?: unknown[]): RawChildTaskInputDto =>
  ({ title, impact: "Low", severity: "Low", depends_on }) as never;

describe("ProjectLogic.resolveChildTaskDependencyGraph（クリティカルパス）", () => {
  it("分岐・合流のある DAG で同じ長さのパスは順序番号が小さい方を選ぶ", () => {
    const g = logic().resolveChildTaskDependencyGraph([
      task("a", []),
      task("b", [1]),
      task("c", [1]),
      task("d", [2, 3]),
    ]);
    assert.deepEqual(g.dependencies, [[], [0], [0], [1, 2]]);
    assert.deepEqual(g.criticalPath, [0, 1, 3]);
  });

  it("独立した開始タスクがある場合は最長の連鎖を選ぶ", () => {
    const g = logic().resolveChildTaskDependencyGraph([
      task("a", []),
      task("b", []),
      task("c", [2]),
    ]);
    assert.deepEqual(g.criticalPath, [1, 2]);
  });

  it("全タスクで depends_on が未指定・非配列の場合は直列フォールバックせず空依存 [] になる", () => {
    const g = logic().resolveChildTaskDependencyGraph([
      task("a"),
      { title: "b", depends_on: null },
      task("c"),
    ]);
    assert.deepEqual(g.dependencies, [[], [], []]);
    assert.deepEqual(g.criticalPath, [0]);
  });

  it("自分自身・後続・範囲外・非数値・重複は例外なく除外する", () => {
    const g = logic().resolveChildTaskDependencyGraph([
      task("a", [0, 1, 99, "x"]),
      task("b", ["1", 1, 2, 3, 0, 99, "x", null, 1.5]),
      task("c", [2, 2, 3]),
    ]);
    assert.deepEqual(g.dependencies, [[], [0], [1]]);
    assert.deepEqual(g.criticalPath, [0, 1, 2]);
  });

  it("空配列は空のグラフ、1 件は [0] を返す", () => {
    assert.deepEqual(logic().resolveChildTaskDependencyGraph([]), {
      dependencies: [],
      criticalPath: [],
    });
    assert.deepEqual(
      logic().resolveChildTaskDependencyGraph([task("a", [])]).criticalPath,
      [0],
    );
  });
});

describe("DecomposeProjectHandler のクリティカルパス表示", () => {
  const json = {
    needs_human_decision: false,
    decomposition_summary: "4 steps",
    tasks: [
      task("Step 1", []),
      task("", []),
      task("Step 2", [1]),
      task("Step 3", [1]),
      task("Step 4", [2, 3]),
    ],
  };

  for (const [locale, heading, line, note] of [
    [
      "ja",
      "### クリティカルパス",
      "#101 → #102 → #104（3 ステップ）",
      " ／ 前提: #102, #103",
    ],
    [
      "en",
      "### Critical Path",
      "#101 → #102 → #104 (3 step(s))",
      " / Depends on: #102, #103",
    ],
  ] as const) {
    it(`親 Issue 本文の子 Issue 一覧の後にクリティカルパスと前提注記を表示する（${locale}）`, async () => {
      const h = createHarness(json);
      const res = await h.decomposer.handle(
        createDecomposeProjectContext({
          issue: h.issue,
          config: h.configLogic.normalizeConfig({ language: locale }),
          defaultBranch: new BranchName("main"),
        }),
      );
      assert.equal(res.success && res.data?.outcome.getValue(), "decomposed");
      const body = h.bodies.get(50) ?? "";
      const lines = body.split("\n");
      const at = (prefix: string): string =>
        lines.find((l) => l.startsWith(prefix)) ?? "";
      // タイトル空のタスクはフィルタされ、depends_on はフィルタ後の順序で解釈される
      assert.ok(!at("1. #101").includes(note.trim().split(":")[0]));
      assert.ok(at("2. #102").endsWith(note.replace("#102, #103", "#101")));
      assert.ok(at("3. #103").endsWith(note.replace("#102, #103", "#101")));
      assert.ok(at("4. #104").endsWith(note));
      const headingIdx = lines.indexOf(heading);
      assert.ok(headingIdx > lines.indexOf(at("4. #104")));
      // 見出しの直後に参考表示の注記が入り、その次にパス行が続く
      assert.equal(
        lines[headingIdx + 1],
        getMessages(locale).decomposeCriticalPathAdvisoryNote,
      );
      assert.equal(lines[headingIdx + 2], line);
      assert.match(body, /```mermaid\nflowchart LR\n/);
      assert.match(body, /T1\["#101"\] --> T2\["#102"\]/);
      assert.match(body, /class T1,T2,T4 critical/);
    });
  }
});

describe("renderCriticalPath の参考表示注記", () => {
  const msg = getMessages("ja");
  it("非空パスでは見出し → 注記 → パス行 → Mermaid の順で出力する", () => {
    const out = renderCriticalPath(
      { dependencies: [[], [0]], criticalPath: [0, 1] },
      (i) => `#${i + 1}`,
      msg,
    );
    assert.equal(out[0], `\n${msg.decomposeCriticalPathHeading}`);
    assert.equal(out[1], msg.decomposeCriticalPathAdvisoryNote);
    assert.equal(out[2], msg.decomposeCriticalPathLine("#1 → #2", 2));
    assert.ok(out[3]?.includes("```mermaid"));
  });
  it("空グラフでは空配列を返し注記も出力しない", () => {
    assert.deepEqual(
      renderCriticalPath({ dependencies: [], criticalPath: [] }, String, msg),
      [],
    );
  });
});
