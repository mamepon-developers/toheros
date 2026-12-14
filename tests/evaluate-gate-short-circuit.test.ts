import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type {
  IssueContextDto,
  KanbanLabelSyncRequestDto,
} from "../core/entities/dto/index.ts";
import { ErrorCode } from "../core/entities/errors/index.ts";
import { getMessages } from "../core/entities/i18n/index.ts";
import type { IShellExecutor } from "../core/entities/utility/index.ts";
import {
  QUALITY_GATE_DETAIL_MAX_CHARS,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import type { IEvaluateGateHandler } from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";

type ReviewGateCommentInput = Parameters<
  IIssuePresenter["renderReviewGateComment"]
>[0];

const createHarness = (judge: unknown, shellOverride?: IShellExecutor) => {
  const runJsonCalls: string[] = [],
    runJsonRequests: Array<Parameters<IClaudeRepository["runJson"]>[0]> = [],
    synced: KanbanLabelSyncRequestDto[] = [],
    gateLabels: boolean[] = [],
    rendered: ReviewGateCommentInput[] = [],
    comments: string[] = [];

  const mockClaude: IClaudeRepository = {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(opts: Parameters<IClaudeRepository["runJson"]>[0]) => {
      runJsonCalls.push(opts.promptFileName?.getValue() ?? "");
      runJsonRequests.push(opts);
      return judge as T;
    },
    runAgent: async () => {},
  };
  const mockKanban = {
    async ensureLabel() {},
    async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
      synced.push(req);
    },
    async syncIssueKanban() {
      throw new Error("syncIssueKanban must not be called");
    },
  } as unknown as IKanbanPresenter;
  const mockIssue = {
    renderReviewGateComment: (input: ReviewGateCommentInput) => {
      rendered.push(input);
      return `${input.verdict.verdictHeader.getValue()}\n${input.guardrail.violations.map((v) => v.getValue()).join("\n")}\n${input.aiReason.getValue()}`;
    },
    postComment: async (_r: RepositorySlug, _n: IssueNumber, body: string) => {
      comments.push(body);
    },
  } as unknown as IIssuePresenter;
  const mockPr = {
    setAutoReleaseGateLabel: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      eligible: boolean,
    ) => {
      gateLabels.push(eligible);
    },
  } as unknown as IPullRequestPresenter;
  const mockShell =
    shellOverride ??
    new ShellExecutor({
      runFn: () => {},
      captureFn: () => "",
    });

  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
    [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
    [DI_TYPES.VersionLogic, VersionLogic],
    [DI_TYPES.EvaluateGateHandler, EvaluateGateHandler],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue(
    mockClaude,
  );
  c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
    mockKanban,
  );
  c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(mockIssue);
  c.bind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter).toConstantValue(
    mockPr,
  );
  c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(mockShell);
  c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).to(GitWorkspace);

  const repo = new RepositorySlug("mamepon-developers/toheros");
  const linkedIssue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(162),
    state: ItemStateVo.Open,
    title: new TextVo("Task"),
    body: new BodyVo("Spec"),
    labels: [new LabelName("AI")],
    status: KanbanStatus.InReview,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
  const pullRequest = {
    repository: repo,
    pullRequestNumber: new PullRequestNumber(182),
    linkedIssueNumber: new IssueNumber(162),
    headBranch: new BranchName("feature/issue-162"),
    baseBranch: new BranchName("develop"),
    title: new TextVo("feat"),
    body: new BodyVo("Closes #162"),
    labels: [new LabelName("AI")],
  };
  return {
    runJsonCalls,
    runJsonRequests,
    synced,
    gateLabels,
    rendered,
    comments,
    pullRequest,
    linkedIssue,
    configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    gate: c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
  };
};

const LGTM = {
  impact: "Low",
  severity: "Low",
  spec_aligned: true,
  reason: "LGTM",
};

describe("EvaluateGateHandler short-circuits review-judge when the verdict is deterministic", () => {
  it("skips Claude and escalates to Wait (High / Medium) on hard guardrail violations", async () => {
    const h = createHarness(LGTM);
    const config = h.configLogic.normalizeConfig({});
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config,
      numstatOutput: new TextVo("1\t1\tpackage.json\n5\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
    });
    assert.equal(res.success, true);
    assert.equal(res.data?.outcome.getValue(), "evaluated");
    assert.equal(h.runJsonCalls.length, 0);
    assert.deepEqual(h.gateLabels, [false]);
    assert.equal(res.data?.verdict?.eligible.getValue(), false);
    assert.equal(res.data?.verdict?.hardPassed.getValue(), false);
    const sync = h.synced.at(-1);
    assert.equal(sync?.status?.equals(KanbanStatus.Wait), true);
    assert.equal(sync?.impact?.equals(RiskImpact.High), true);
    assert.equal(sync?.severity?.equals(RiskSeverity.Medium), true);
    assert.match(
      h.comments.at(-1) ?? "",
      /Protected path modified: `package\.json`/,
    );
    assert.match(
      h.rendered.at(-1)?.aiReason.getValue() ?? "",
      /決定論的判定のため AI 判定を省略/,
    );
  });

  it("skips Claude and passes to InReview when checkRiskMatrix and checkSpecAlignment are both disabled", async () => {
    const h = createHarness(LGTM);
    const config = h.configLogic.normalizeConfig({
      guardrails: {
        gate2: { checkRiskMatrix: false, checkSpecAlignment: false },
      },
    });
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config,
      numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
    });
    assert.equal(res.success, true);
    assert.equal(h.runJsonCalls.length, 0);
    assert.equal(res.data?.verdict?.eligible.getValue(), true);
    assert.deepEqual(h.gateLabels, [true]);
    const sync = h.synced.at(-1);
    assert.equal(sync?.status?.equals(KanbanStatus.InReview), true);
    // フォールバック値（Medium / Medium）で既存の impact / severity ラベルを上書きしない
    assert.equal(sync?.impact ?? null, null);
    assert.equal(sync?.severity ?? null, null);
    assert.match(
      h.rendered.at(-1)?.aiReason.getValue() ?? "",
      /決定論的判定のため AI 判定を省略/,
    );
  });

  it("calls review-judge exactly once and reflects its verdict in the normal case", async () => {
    const h = createHarness(LGTM);
    const config = h.configLogic.normalizeConfig({});
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config,
      numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
    });
    assert.equal(res.success, true);
    assert.deepEqual(h.runJsonCalls, ["review-judge.md"]);
    assert.equal(res.data?.verdict?.eligible.getValue(), true);
    assert.deepEqual(h.gateLabels, [true]);
    const sync = h.synced.at(-1);
    assert.equal(sync?.status?.equals(KanbanStatus.InReview), true);
    assert.equal(sync?.impact?.equals(RiskImpact.Low), true);
    assert.equal(sync?.severity?.equals(RiskSeverity.Low), true);
    assert.equal(h.rendered.at(-1)?.aiReason.getValue(), "LGTM");
  });

  it("review-judge を haiku・ツール無し・1 ターンで実行する（レイヤー 3, #634）", async () => {
    const h = createHarness(LGTM);
    await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config: h.configLogic.normalizeConfig({}),
      numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
    });
    const req = h.runJsonRequests[0];
    assert.equal(req?.model?.getValue(), "haiku");
    assert.equal(req?.tools?.getValue(), "");
    assert.equal(req?.allowedTools?.getValue(), "");
    assert.equal(req?.maxTurns?.getValue(), 1);
  });

  it("guardrails.decision.enabled: false では従来の読み取りツール・ターン数で review-judge を実行する", async () => {
    const h = createHarness(LGTM);
    await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config: h.configLogic.normalizeConfig({
        guardrails: { decision: { enabled: false } },
      }),
      numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
    });
    const req = h.runJsonRequests[0];
    assert.equal(req?.tools?.getValue(), "Read,Glob,Grep");
    assert.equal(req?.maxTurns?.getValue(), 8);
  });
});

describe("EvaluateGateHandler 関門② CI 失敗コメントに失敗詳細を含める", () => {
  const failingShell = (setupErr?: unknown, gatesErr?: unknown) =>
    ({
      setupPackageManager: () => {
        if (setupErr !== undefined) throw setupErr;
      },
      runQualityGates: () => {
        if (gatesErr !== undefined) throw gatesErr;
      },
      run: () => {},
      capture: () => "",
    }) as unknown as IShellExecutor;

  const runGate = async (shell: IShellExecutor) => {
    const h = createHarness(LGTM, shell);
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config: h.configLogic.normalizeConfig({}),
    });
    return { h, res };
  };

  it("品質ゲート失敗時に失敗コマンドと終了コードをコメントへ含める", async () => {
    const { h, res } = await runGate(
      failingShell(
        undefined,
        new Error("Command failed (exit 1): pnpm lint:check"),
      ),
    );
    assert.equal(res.success, false);
    assert.equal(res.code, ErrorCode.ExternalServiceError);
    const body = h.comments.at(-1) ?? "";
    assert.match(body, /pnpm lint:check/);
    assert.match(body, /exit 1/);
    assert.match(body, /```/);
  });

  it("セットアップ失敗時も詳細付きでコメントする", async () => {
    const { h } = await runGate(
      failingShell(new Error("Command failed (exit 127): pnpm install")),
    );
    assert.match(h.comments.at(-1) ?? "", /pnpm install/);
    assert.match(h.comments.at(-1) ?? "", /exit 127/);
  });

  it("Error 以外の例外は String(err) で表示する", async () => {
    const { h } = await runGate(failingShell(undefined, "plain failure"));
    assert.match(h.comments.at(-1) ?? "", /plain failure/);
  });

  it("詳細が長い場合は末尾優先で 3000 文字に切り詰め、二重表示しない", async () => {
    const { h } = await runGate(
      failingShell(
        undefined,
        new Error(`HEAD_ONLY_${"x".repeat(4000)}_TAIL_ONLY`),
      ),
    );
    const body = h.comments.at(-1) ?? "";
    assert.ok(body.includes("_TAIL_ONLY"));
    assert.equal(body.includes("HEAD_ONLY_"), false);
    assert.equal(body.split("_TAIL_ONLY").length - 1, 1);
    assert.ok(
      body.includes(
        "x".repeat(QUALITY_GATE_DETAIL_MAX_CHARS - "_TAIL_ONLY".length),
      ),
    );
    assert.ok(!body.includes("x".repeat(QUALITY_GATE_DETAIL_MAX_CHARS)));
  });

  it("実 ShellExecutor の品質ゲート失敗出力（末尾抜粋とバッククォート保護）をコメントに含める", async () => {
    const h = createHarness(LGTM, new ShellExecutor({ captureFn: () => "" }));
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config: h.configLogic.normalizeConfig({
        packageManager: "npm",
        commands: {
          install: "",
          lint: "echo 'lint error: ```bad_token```' >&2 && exit 1",
          typecheck: "",
          build: "",
          test: "",
        },
      }),
    });
    assert.equal(res.success, false);
    const body = h.comments.at(-1) ?? "";
    assert.match(body, /Command failed \(exit 1\):/);
    assert.ok(body.includes("lint error: ```bad_token```"));
    assert.ok(body.includes("````text\n"));
  });

  it("詳細が空の場合は固定文言のみで投稿する", () => {
    const m = getMessages("ja");
    for (const d of [undefined, "", "   "]) {
      const body = m.gate2CiFailedWaitComment(182, d);
      assert.equal(body, m.gate2CiFailedWaitComment(182));
      assert.ok(!body.includes("```"));
    }
  });
});

describe("EvaluateGateHandler は書き込み直前の再読込で状態変化を検出し非破壊スキップする (#731)", () => {
  const run = async (
    mutate: (h: ReturnType<typeof createHarness>) => {
      pullRequestState: ItemStateVo;
      pullRequestLabels: LabelName[];
      linkedIssue: IssueContextDto | null;
    },
  ) => {
    const h = createHarness(LGTM);
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config: h.configLogic.normalizeConfig({}),
      numstatOutput: new TextVo("1\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
      reloadLatestState: async () => mutate(h),
    });
    return { h, res };
  };

  it("紐付き Issue が Closed なら skipped_stale_state で何も書き込まない", async () => {
    const { h, res } = await run((x) => ({
      pullRequestState: ItemStateVo.Open,
      pullRequestLabels: x.pullRequest.labels,
      linkedIssue: { ...x.linkedIssue, state: ItemStateVo.Closed },
    }));
    assert.ok(res.success);
    assert.equal(res.data?.outcome.getValue(), "skipped_stale_state");
    assert.equal(h.synced.length, 0);
    assert.equal(h.gateLabels.length, 0);
    assert.equal(h.comments.length, 0);
  });

  it("AI ラベルが剥奪済みなら skipped_stale_state", async () => {
    const { h, res } = await run((x) => ({
      pullRequestState: ItemStateVo.Open,
      pullRequestLabels: [],
      linkedIssue: { ...x.linkedIssue, labels: [] },
    }));
    assert.ok(res.success);
    assert.equal(res.data?.outcome.getValue(), "skipped_stale_state");
    assert.equal(h.synced.length, 0);
  });

  it("Issue が InReview から外れていれば skipped_stale_state", async () => {
    const { res } = await run((x) => ({
      pullRequestState: ItemStateVo.Open,
      pullRequestLabels: x.pullRequest.labels,
      linkedIssue: { ...x.linkedIssue, status: KanbanStatus.Wait },
    }));
    assert.ok(res.success);
    assert.equal(res.data?.outcome.getValue(), "skipped_stale_state");
  });

  it("状態が変わっていなければ従来どおり evaluated", async () => {
    const { res } = await run((x) => ({
      pullRequestState: ItemStateVo.Open,
      pullRequestLabels: x.pullRequest.labels,
      linkedIssue: x.linkedIssue,
    }));
    assert.ok(res.success);
    assert.equal(res.data?.outcome.getValue(), "evaluated");
  });

  it("品質ゲート失敗は最新状態が有効なら従来どおり Wait 退避（実行エラー）", async () => {
    const h = createHarness(
      LGTM,
      new ShellExecutor({
        runFn: () => {
          throw new Error("lint failed");
        },
        captureFn: () => "",
      }),
    );
    const res = await h.gate.handle({
      pullRequest: h.pullRequest,
      linkedIssue: h.linkedIssue,
      config: h.configLogic.normalizeConfig({}),
      reloadLatestState: async () => ({
        pullRequestState: ItemStateVo.Open,
        pullRequestLabels: h.pullRequest.labels,
        linkedIssue: h.linkedIssue,
      }),
    });
    assert.equal(res.success, false);
    assert.equal(h.synced.at(-1)?.status?.equals(KanbanStatus.Wait), true);
  });
});
