import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import { LABEL_HUMAN_DECISION_REQUIRED } from "../core/entities/constants/index.ts";
import type {
  IssueContextDto,
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import { ErrorCode } from "../core/entities/errors/index.ts";
import type {
  ILogger,
  IShellExecutor,
} from "../core/entities/utility/index.ts";
import { Logger, ShellExecutor } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  ClientActorVo,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { DecomposeProjectHandler } from "../src/handler/implement/DecomposeProjectHandler.ts";
import { EvaluateGateHandler } from "../src/handler/implement/EvaluateGateHandler.ts";
import { WriteSpecHandler } from "../src/handler/implement/WriteSpecHandler.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IEvaluateGateHandler } from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentSplitLogic } from "../src/logic/implement/ParentSplitLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { runEvaluateGate } from "./helpers/evaluateGateFlow.ts";
import {
  createDecomposeProjectContext,
  createEvaluateGateContext,
  createMockPullRequestPresenter,
  createWriteSpecContext,
} from "./helpers/mocks.ts";

type HarnessState = {
  nextJson: unknown;
  failQualityGate: boolean;
  failClaude: boolean;
};

const createHarness = (startIssueNum: number) => {
  const state: HarnessState = {
    nextJson: {},
    failQualityGate: false,
    failClaude: false,
  };
  let nextIssueNum = startIssueNum;
  const synced: KanbanLabelSyncRequestDto[] = [],
    kanbanSynced: KanbanSyncRequestDto[] = [],
    waitComments: string[] = [],
    postedComments: Array<{ issueNumber: number; body: string }> = [],
    addedLabels: Array<{ issueNumber: number; labels: string[] }> = [],
    updatedBodies: Array<{ issueNumber: number; body: string }> = [],
    specVarsCalls: Array<Record<string, unknown>> = [],
    gateLabels: boolean[] = [],
    createdBranches: string[] = [],
    claudeRequests: Array<Parameters<IClaudeRepository["runJson"]>[0]> = [];

  const mockClaude: IClaudeRepository = {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
      claudeRequests.push(req);
      if (state.failClaude) throw new Error("claude failed");
      return state.nextJson as T;
    },
    runAgent: async () => {},
  };
  const mockKanban = {
    async ensureLabel() {},
    async syncVersionLabel() {},
    async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
      synced.push(req);
    },
    async syncIssueKanban(req: KanbanSyncRequestDto) {
      kanbanSynced.push(req);
      return { projectItemId: "PVTI_1" };
    },
  } as unknown as IKanbanPresenter;
  const mockIssue = {
    renderSpecBody: (v: Record<string, unknown>) => {
      specVarsCalls.push(v);
      return `<!-- ai-spec-generated -->\n${String(v.HUMAN_DECISION_BANNER ?? "")}${String(v.OVERVIEW_SECTION ?? "")}`;
    },
    renderReviewGateComment: ({
      verdict,
    }: {
      verdict: { verdictHeader: TextVo };
    }) => verdict.verdictHeader.getValue(),
    formatProjectIntegrationPrLine: () => "統合 PR: 未作成",
    postComment: async (_r: RepositorySlug, n: IssueNumber, body: string) => {
      postedComments.push({ issueNumber: n.getValue(), body });
    },
    postWaitComment: async (
      _r: RepositorySlug,
      _n: IssueNumber,
      reason: string,
    ) => {
      waitComments.push(reason);
    },
    createIssue: async (_r: RepositorySlug, inp: { title: string }) => {
      const n = ++nextIssueNum;
      return {
        id: new CountVo(n),
        nodeId: new TextVo(`N_${n}`),
        issueNumber: new IssueNumber(n),
        htmlUrl: new TextVo(`https://github.com/o/r/issues/${n}`),
        title: inp.title,
      };
    },
    updateIssueBody: async (
      _r: RepositorySlug,
      n: IssueNumber,
      body: string,
    ) => {
      updatedBodies.push({ issueNumber: n.getValue(), body });
    },
    addLabels: async (_r: RepositorySlug, n: IssueNumber, labels: string[]) => {
      addedLabels.push({ issueNumber: n.getValue(), labels: [...labels] });
    },
    linkSubIssue: async () => {},
  } as unknown as IIssuePresenter;
  const mockPr = createMockPullRequestPresenter({
    createRemoteBranchFromBase: async (_r: RepositorySlug, b: BranchName) => {
      createdBranches.push(b.getValue());
      return { created: true };
    },
    setAutoReleaseGateLabel: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      eligible: boolean,
    ) => {
      gateLabels.push(eligible);
    },
  });
  const mockShell = new ShellExecutor({
    runFn: (cmd) => {
      if (state.failQualityGate && cmd.includes("test"))
        throw new Error("test failed");
    },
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
    [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
    [DI_TYPES.DecompositionLogic, DecompositionLogic],
    [DI_TYPES.SyncLogic, SyncLogic],
    [DI_TYPES.ParentSplitLogic, ParentSplitLogic],
    [DI_TYPES.DecomposeProjectHandler, DecomposeProjectHandler],
    [DI_TYPES.WriteSpecHandler, WriteSpecHandler],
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
  c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
  c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).to(GitWorkspace);

  const repo = new RepositorySlug("mamepon-developers/toheros");
  const projIssue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(152),
    state: ItemStateVo.Open,
    title: new TextVo("Project"),
    body: new BodyVo("Spec"),
    labels: [new LabelName("AI"), new LabelName("status:taskgroup")],
    status: KanbanStatus.TaskGroup,
    impact: null,
    severity: null,
  };
  return {
    repo,
    projIssue,
    state,
    synced,
    kanbanSynced,
    waitComments,
    postedComments,
    addedLabels,
    updatedBodies,
    specVarsCalls,
    gateLabels,
    createdBranches,
    claudeRequests,
    configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    riskLogic: c.get<IRiskLogic>(DI_TYPES.RiskLogic),
    decomposer: c.get<IDecomposeProjectHandler>(
      DI_TYPES.DecomposeProjectHandler,
    ),
    writer: c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler),
    gate: c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
  };
};

describe("Handler layer Part 2 (DecomposeProject / WriteSpec / EvaluateGate)", () => {
  it("keeps src/handler/ free of concrete implement/* imports across layers", () => {
    const root = join(import.meta.dirname, "..", "src", "handler");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(root, sub))) {
        const src = readFileSync(join(root, sub, f), "utf8");
        assert.doesNotMatch(src, /from\s+["'][^"']*\/implement\//, f);
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(stages|policies|types)\//,
          f,
        );
      }
  });

  it("handles normal flows and Wait/Backlog escalations across DecomposeProject, WriteSpec, and EvaluateGate via DI", async () => {
    let nextJson: unknown = {},
      failQualityGate = false,
      nextIssueNum = 200;
    const synced: KanbanLabelSyncRequestDto[] = [],
      waitComments: string[] = [],
      addedLabels: Array<{ issueNumber: number; labels: string[] }> = [],
      updatedBodies: Array<{ issueNumber: number; body: string }> = [],
      gateLabels: boolean[] = [],
      createdBranches: string[] = [];

    const mockClaude: IClaudeRepository = {
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>() => nextJson as T,
      runAgent: async () => {},
    };
    const mockKanban = {
      async ensureLabel() {},
      async syncVersionLabel() {},
      async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
        synced.push(req);
      },
      async syncIssueKanban(req: KanbanSyncRequestDto) {
        synced.push(req);
        return { projectItemId: "PVTI_1" };
      },
    } as unknown as IKanbanPresenter;
    const mockIssue = {
      renderSpecBody: (v: Record<string, unknown>) =>
        `<!-- ai-spec-generated -->\n${String(v.HUMAN_DECISION_BANNER ?? "")}${String(v.OVERVIEW_SECTION ?? "")}`,
      renderReviewGateComment: ({
        verdict,
      }: {
        verdict: { verdictHeader: string };
      }) => verdict.verdictHeader,
      formatProjectIntegrationPrLine: () => "統合 PR: 未作成",
      postComment: async () => {},
      postWaitComment: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        reason: string,
      ) => {
        waitComments.push(reason);
      },
      createIssue: async (_r: RepositorySlug, inp: { title: string }) => {
        const n = ++nextIssueNum;
        return {
          id: n,
          nodeId: `N_${n}`,
          issueNumber: new IssueNumber(n),
          htmlUrl: `https://github.com/o/r/issues/${n}`,
          title: inp.title,
        };
      },
      updateIssueBody: async (
        _r: RepositorySlug,
        n: IssueNumber,
        body: string,
      ) => {
        updatedBodies.push({ issueNumber: n.getValue(), body });
      },
      addLabels: async (
        _r: RepositorySlug,
        n: IssueNumber,
        labels: string[],
      ) => {
        addedLabels.push({ issueNumber: n.getValue(), labels: [...labels] });
      },
      linkSubIssue: async () => {},
    } as unknown as IIssuePresenter;
    const mockPr = createMockPullRequestPresenter({
      createRemoteBranchFromBase: async (_r: RepositorySlug, b: BranchName) => {
        createdBranches.push(b.getValue());
        return { created: true };
      },
      setAutoReleaseGateLabel: async (
        _r: RepositorySlug,
        _p: PullRequestNumber,
        eligible: boolean,
      ) => {
        gateLabels.push(eligible);
      },
    });
    const mockShell = new ShellExecutor({
      runFn: (cmd) => {
        if (failQualityGate && cmd.includes("test"))
          throw new Error("test failed");
      },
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
      [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
      [DI_TYPES.DecompositionLogic, DecompositionLogic],
      [DI_TYPES.SyncLogic, SyncLogic],
      [DI_TYPES.ParentSplitLogic, ParentSplitLogic],
      [DI_TYPES.DecomposeProjectHandler, DecomposeProjectHandler],
      [DI_TYPES.WriteSpecHandler, WriteSpecHandler],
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
    c.bind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(mockPr);
    c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(mockShell);
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
    c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).to(GitWorkspace);

    const repo = new RepositorySlug("mamepon-developers/toheros"),
      config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
        branches: { projectBase: "feature/base-issue-{{ISSUE_NUMBER}}" },
        guardrails: { decision: { enabled: false } },
      });
    const projIssue: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(152),
      state: ItemStateVo.Open,
      title: new TextVo("Project"),
      body: new BodyVo("Spec"),
      labels: [new LabelName("AI"), new LabelName("status:taskgroup")],
      status: KanbanStatus.TaskGroup,
      impact: null,
      severity: null,
    };

    const decomposer = c.get<IDecomposeProjectHandler>(
      DI_TYPES.DecomposeProjectHandler,
    );
    nextJson = {
      needs_human_decision: true,
      decision_reason: "Ambiguous scope",
    };
    const decWait = await decomposer.handle(
      createDecomposeProjectContext({
        issue: projIssue,
        config,
        defaultBranch: new BranchName("develop"),
      }),
    );
    assert.equal(
      decWait.success &&
        decWait.data?.outcome.getValue() === "escalated_wait" &&
        synced.at(-1)?.status?.equals(KanbanStatus.Wait) &&
        /Ambiguous scope/.test(waitComments[0]),
      true,
    );

    nextJson = {
      needs_human_decision: false,
      decomposition_summary: "2 steps",
      tasks: [
        { title: "Step 1", impact: "Low", severity: "Low", ai_eligible: true },
        {
          title: "Step 2",
          impact: "High",
          severity: "High",
          ai_eligible: true,
        },
      ],
    };
    const decOk = await decomposer.handle(
      createDecomposeProjectContext({
        issue: projIssue,
        config,
        defaultBranch: new BranchName("develop"),
      }),
    );
    assert.equal(
      decOk.success &&
        decOk.data?.outcome.getValue() === "decomposed" &&
        decOk.data.createdChildNumbers.length === 2,
      true,
    );
    assert.deepEqual(createdBranches, ["feature/base-issue-152"]);

    const writer = c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler);
    const blankIssue: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(162),
      state: ItemStateVo.Open,
      title: new TextVo("Blank task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI"), new LabelName("status:backlog")],
      status: KanbanStatus.Backlog,
      impact: null,
      severity: null,
    };
    const syncedBeforeSpec = synced.length;
    const openedSkipped = await writer.handle(
      createWriteSpecContext({
        issue: { ...blankIssue, labels: [] },
        config,
        eventAction: "opened",
      }),
    );
    assert.equal(
      openedSkipped.success &&
        openedSkipped.data?.outcome.getValue() === "skipped" &&
        synced.length === syncedBeforeSpec,
      true,
    );
    const projectOpenedSkipped = await writer.handle(
      createWriteSpecContext({
        issue: projIssue,
        config,
        eventAction: "opened",
      }),
    );
    assert.equal(
      projectOpenedSkipped.success &&
        projectOpenedSkipped.data?.outcome.getValue() === "skipped" &&
        synced.length === syncedBeforeSpec,
      true,
    );
    const waitBeforeSpec = waitComments.length;
    const bodiesBeforeSpec = updatedBodies.length;
    nextJson = {
      impact: "Low",
      severity: "Medium",
      needs_human_decision: true,
      decision_reason: "Need details",
    };
    const specNeedsDecisionWritten = await writer.handle(
      createWriteSpecContext({
        issue: { ...blankIssue, labels: [new LabelName("AI")], status: null },
        config,
        eventAction: "labeled",
      }),
    );
    assert.equal(
      specNeedsDecisionWritten.success &&
        specNeedsDecisionWritten.data?.outcome.getValue() === "written" &&
        specNeedsDecisionWritten.data.status?.equals(KanbanStatus.Backlog),
      true,
    );
    assert.equal(updatedBodies.length, bodiesBeforeSpec + 1);
    assert.equal(waitComments.length, waitBeforeSpec + 1);
    assert.match(waitComments.at(-1) ?? "", /Need details/);
    nextJson = {
      impact: "Low",
      severity: "Low",
      needs_human_decision: false,
      overview: "Clean spec",
    };
    const specWritten = await writer.handle(
      createWriteSpecContext({
        issue: { ...blankIssue, body: new BodyVo("") },
        config,
        eventAction: "labeled",
        issueComments: [
          {
            body: new BodyVo("Initial memo via comment"),
            user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
          },
        ],
      }),
    );
    assert.equal(
      specWritten.success && specWritten.data?.outcome.getValue(),
      "written",
    );

    const gate = c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler);
    const prCtx: PullRequestContextDto = {
      repository: repo,
      pullRequestNumber: new PullRequestNumber(182),
      linkedIssueNumber: new IssueNumber(162),
      headBranch: new BranchName("feature/issue-162"),
      baseBranch: new BranchName("feature/base-issue-152"),
      title: new TextVo("feat"),
      body: new BodyVo("Closes #162"),
      labels: [new LabelName("AI")],
    };
    const linked: IssueContextDto = {
      ...blankIssue,
      status: KanbanStatus.InReview,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    };
    failQualityGate = true;
    assert.equal(
      !(
        await runEvaluateGate(
          gate,
          createEvaluateGateContext({
            pullRequest: prCtx,
            linkedIssue: linked,
            config,
            numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
            rawDiffOutput: new TextVo(""),
          }),
        )
      ).success &&
        gateLabels.at(-1) === false &&
        synced.at(-1)?.status?.equals(KanbanStatus.Wait),
      true,
    );
    failQualityGate = false;
    nextJson = {
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "LGTM",
    };
    const gatePass = await runEvaluateGate(
      gate,
      createEvaluateGateContext({
        pullRequest: prCtx,
        linkedIssue: linked,
        config,
        numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );
    assert.equal(
      gatePass.success &&
        gateLabels.at(-1) === true &&
        synced.at(-1)?.status?.equals(KanbanStatus.InReview),
      true,
    );
    nextJson = {
      impact: "High",
      severity: "High",
      spec_aligned: false,
      reason: "Risky",
    };
    const gateBlock = await runEvaluateGate(
      gate,
      createEvaluateGateContext({
        pullRequest: prCtx,
        linkedIssue: linked,
        config,
        numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );
    assert.equal(
      gateBlock.success &&
        gateLabels.at(-1) === false &&
        synced.at(-1)?.status?.equals(KanbanStatus.Wait),
      true,
    );
  });

  it("updates kanban via syncIssueLabels only and never calls syncIssueKanban (Projects v2 is left to kanban-sync)", async () => {
    const h = createHarness(300);
    const { state, synced: labelSyncs, kanbanSynced, repo, projIssue } = h;
    const config = h.configLogic.normalizeConfig({});
    const decomposer = h.decomposer;
    state.nextJson = { needs_human_decision: true, decision_reason: "?" };
    await decomposer.handle(
      createDecomposeProjectContext({
        issue: projIssue,
        config,
        defaultBranch: new BranchName("develop"),
      }),
    );
    assert.equal(labelSyncs[0]?.status?.equals(KanbanStatus.TaskGroup), true);
    assert.equal(labelSyncs.at(-1)?.status?.equals(KanbanStatus.Wait), true);
    state.nextJson = {
      needs_human_decision: false,
      tasks: [
        { title: "Step 1", impact: "Low", severity: "Low", ai_eligible: true },
      ],
    };
    await decomposer.handle(
      createDecomposeProjectContext({
        issue: projIssue,
        config,
        defaultBranch: new BranchName("develop"),
      }),
    );
    const child = labelSyncs.at(-1);
    assert.equal(child?.issueNumber.getValue(), 301);
    assert.equal(child?.impact?.equals(RiskImpact.Low), true);
    assert.equal(child?.severity?.equals(RiskSeverity.Low), true);

    const writer = h.writer;
    const issue: IssueContextDto = {
      ...projIssue,
      issueNumber: new IssueNumber(162),
      title: new TextVo("Task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };
    state.nextJson = {
      impact: "Low",
      severity: "Medium",
      needs_human_decision: false,
      overview: "Spec",
    };
    const syncsBeforeSpec = labelSyncs.length;
    const written = await writer.handle(
      createWriteSpecContext({
        issue,
        config,
        eventAction: "labeled",
      }),
    );
    assert.equal(
      written.success && written.data?.outcome.getValue(),
      "written",
    );
    // status ラベルは Claude 完了後の 1 回のみ付与される（事前の Backlog 付与なし）
    assert.equal(labelSyncs.length, syncsBeforeSpec + 1);
    const specSync = labelSyncs.at(-1);
    assert.equal(specSync?.status?.equals(KanbanStatus.Backlog), true);
    assert.equal(specSync?.impact?.equals(RiskImpact.Low), true);
    assert.equal(specSync?.severity?.equals(RiskSeverity.Medium), true);

    const gate = h.gate;
    const gateCtx = createEvaluateGateContext({
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(182),
        linkedIssueNumber: new IssueNumber(162),
        headBranch: new BranchName("feature/issue-162"),
        baseBranch: new BranchName("develop"),
        title: new TextVo("feat"),
        body: new BodyVo("Closes #162"),
        labels: [new LabelName("AI")],
      },
      linkedIssue: {
        ...issue,
        status: KanbanStatus.InReview,
        impact: RiskImpact.Low,
        severity: RiskSeverity.Low,
      },
      config,
      numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
      rawDiffOutput: new TextVo(""),
    });
    state.failQualityGate = true;
    await runEvaluateGate(gate, gateCtx);
    assert.equal(labelSyncs.at(-1)?.status?.equals(KanbanStatus.Wait), true);
    state.failQualityGate = false;
    state.nextJson = {
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "LGTM",
    };
    await runEvaluateGate(gate, gateCtx);
    const verdictSync = labelSyncs.at(-1);
    assert.equal(verdictSync?.status?.equals(KanbanStatus.InReview), true);

    assert.equal(kanbanSynced.length, 0);
    assert.ok(labelSyncs.length >= 7);
    for (const req of labelSyncs) assert.equal("board" in req, false);
  });

  it("never calls syncIssueKanban on gate2-disabled and WriteSpec / DecomposeProject error (catch) branches", async () => {
    const h = createHarness(400);
    const {
      state,
      synced,
      kanbanSynced,
      waitComments,
      gateLabels,
      repo,
      projIssue,
    } = h;
    const config = h.configLogic.normalizeConfig({});

    // DecomposeProject: catch 分岐で Wait へ退避
    state.failClaude = true;
    const decErr = await h.decomposer.handle(
      createDecomposeProjectContext({
        issue: projIssue,
        config,
        defaultBranch: new BranchName("develop"),
      }),
    );
    assert.equal(decErr.success, false);
    assert.equal(synced.at(-1)?.status?.equals(KanbanStatus.Wait), true);
    assert.equal(synced.at(-1)?.issueNumber.getValue(), 152);
    assert.match(waitComments.at(-1) ?? "", /エラーが発生しました/);

    // WriteSpec: catch 分岐で Backlog のまま（ラベル同期は 1 回のみ）
    const issue: IssueContextDto = {
      ...projIssue,
      issueNumber: new IssueNumber(162),
      title: new TextVo("Task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };
    const beforeSpec = synced.length;
    const specErr = await h.writer.handle(
      createWriteSpecContext({
        issue,
        config,
        eventAction: "labeled",
      }),
    );
    assert.equal(specErr.success, false);
    assert.equal(synced.length, beforeSpec + 1);
    assert.equal(synced.at(-1)?.status?.equals(KanbanStatus.Backlog), true);
    state.failClaude = false;

    // EvaluateGate: gate2.enabled === false で InReview
    const gate2Off = h.configLogic.normalizeConfig({
      guardrails: { gate2: { enabled: false } },
    });
    const res = await runEvaluateGate(
      h.gate,
      createEvaluateGateContext({
        pullRequest: {
          repository: repo,
          pullRequestNumber: new PullRequestNumber(182),
          linkedIssueNumber: new IssueNumber(162),
          headBranch: new BranchName("feature/issue-162"),
          baseBranch: new BranchName("develop"),
          title: new TextVo("feat"),
          body: new BodyVo("Closes #162"),
          labels: [new LabelName("AI")],
        },
        linkedIssue: { ...issue, status: KanbanStatus.InReview },
        config: gate2Off,
        numstatOutput: new TextVo("5\t1\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );
    assert.equal(
      res.success && res.data?.outcome.getValue() === "evaluated",
      true,
    );
    assert.equal(gateLabels.at(-1), true);
    assert.equal(synced.at(-1)?.status?.equals(KanbanStatus.InReview), true);

    assert.equal(kanbanSynced.length, 0);
    for (const req of synced) assert.equal("board" in req, false);
  });

  it("passes role-specific model/effort and slim REPO_CONFIG_JSON across WriteSpec, DecomposeProject, and EvaluateGate (#376)", async () => {
    const h = createHarness(500);
    const defaultConfig = h.configLogic.normalizeConfig({
      board: { owner: "org", projectNumber: 9 },
      guardrails: { decision: { enabled: false } },
    });
    const blankIssue: IssueContextDto = {
      ...h.projIssue,
      issueNumber: new IssueNumber(501),
      title: new TextVo("Spec task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };

    h.state.nextJson = {
      impact: "Low",
      severity: "Low",
      needs_human_decision: false,
      overview: "Spec",
    };
    await h.writer.handle(
      createWriteSpecContext({
        issue: blankIssue,
        config: defaultConfig,
        eventAction: "labeled",
      }),
    );

    h.state.nextJson = {
      needs_human_decision: false,
      tasks: [
        { title: "Step 1", impact: "Low", severity: "Low", ai_eligible: true },
      ],
    };
    await h.decomposer.handle(
      createDecomposeProjectContext({
        issue: h.projIssue,
        config: defaultConfig,
        defaultBranch: new BranchName("develop"),
      }),
    );

    h.state.nextJson = {
      impact: "Low",
      severity: "Low",
      spec_aligned: true,
      reason: "OK",
    };
    await runEvaluateGate(
      h.gate,
      createEvaluateGateContext({
        pullRequest: {
          repository: h.repo,
          pullRequestNumber: new PullRequestNumber(550),
          linkedIssueNumber: new IssueNumber(501),
          headBranch: new BranchName("feature/issue-501"),
          baseBranch: new BranchName("develop"),
          title: new TextVo("feat"),
          body: new BodyVo("Closes #501"),
          labels: [new LabelName("AI")],
        },
        linkedIssue: { ...blankIssue, status: KanbanStatus.InReview },
        config: defaultConfig,
        numstatOutput: new TextVo("2\t1\tsrc/a.ts"),
        rawDiffOutput: new TextVo(""),
      }),
    );

    assert.equal(h.claudeRequests.length, 3);
    assert.equal(
      h.claudeRequests[0]?.promptFileName?.getValue(),
      "spec-writer.md",
    );
    assert.equal(h.claudeRequests[0]?.model?.getValue(), "sonnet");
    assert.equal(h.claudeRequests[0]?.effort?.getValue(), "");

    assert.equal(
      h.claudeRequests[1]?.promptFileName?.getValue(),
      "project-decomposer.md",
    );
    assert.equal(h.claudeRequests[1]?.model?.getValue(), "sonnet");
    assert.equal(h.claudeRequests[1]?.effort?.getValue(), "");

    assert.equal(
      h.claudeRequests[2]?.promptFileName?.getValue(),
      "review-judge.md",
    );
    assert.equal(h.claudeRequests[2]?.model?.getValue(), "haiku");
    assert.equal(h.claudeRequests[2]?.effort?.getValue(), "");

    const expectedRepoConfigJson =
      h.configLogic.buildPromptRepoConfigJson(defaultConfig);
    for (const req of [h.claudeRequests[0], h.claudeRequests[1]]) {
      const repoConfigJson = String(
        req?.variables?.get("REPO_CONFIG_JSON")?.getValue() ?? "",
      );
      assert.equal(repoConfigJson, expectedRepoConfigJson);
      const parsed = JSON.parse(repoConfigJson) as Record<string, unknown>;
      for (const excluded of [
        "board",
        "anthropic",
        "branches",
        "pullRequest",
      ]) {
        assert.equal(excluded in parsed, false);
      }
    }

    const customConfig = h.configLogic.normalizeConfig({
      guardrails: { decision: { enabled: false } },
      anthropic: {
        models: {
          specWriter: "opus",
          projectDecomposer: "opus",
          reviewJudge: "haiku",
        },
        efforts: {
          specWriter: "high",
          reviewJudge: "low",
        },
      },
    });
    await h.writer.handle(
      createWriteSpecContext({
        issue: blankIssue,
        config: customConfig,
        eventAction: "labeled",
      }),
    );
    assert.equal(h.claudeRequests[3]?.model?.getValue(), "opus");
    assert.equal(h.claudeRequests[3]?.effort?.getValue(), "high");
  });

  it("writes Spec without human-decision-required label even on blank body or disallowed risk cell, while keeping banner and catch behavior (#586)", async () => {
    const h = createHarness(600);
    const config = h.configLogic.normalizeConfig({
      guardrails: { decision: { enabled: false } },
    });
    const blankIssue: IssueContextDto = {
      ...h.projIssue,
      issueNumber: new IssueNumber(601),
      title: new TextVo("Blank spec with human decision"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };

    // 1. 空本文 + needs_human_decision: true + リスク許可セル外 (High x High)
    h.state.nextJson = {
      impact: "High",
      severity: "High",
      needs_human_decision: true,
      decision_reason: "Clarify authentication strategy",
      overview: "Draft overview",
    };
    const resDecision = await h.writer.handle({
      issue: blankIssue,
      config,
      eventAction: "labeled",
      reloadLatestState: async () => ({
        issue: blankIssue,
        hasParent: new FlagVo(false),
        subIssueCount: new CountVo(0),
      }),
    });
    assert.equal(resDecision.success, true);
    assert.equal(resDecision.data?.outcome.getValue(), "written");
    assert.equal(resDecision.data?.status?.equals(KanbanStatus.Backlog), true);
    assert.equal(h.postedComments.length, 0);
    assert.equal(h.waitComments.length, 1);
    assert.equal(h.updatedBodies.length, 1);
    assert.equal(h.specVarsCalls[0]?.HUMAN_DECISION_BANNER, "");
    assert.match(h.waitComments[0] ?? "", /Clarify authentication strategy/);
    assert.equal(h.synced.at(-1)?.status?.equals(KanbanStatus.Backlog), true);
    assert.equal(h.synced.at(-1)?.impact?.equals(RiskImpact.High), true);
    assert.equal(h.synced.at(-1)?.severity?.equals(RiskSeverity.High), true);

    // 2. needs_human_decision: false のとき要確認コメントも増えない
    const waitsAfterDecision = h.waitComments.length;
    h.state.nextJson = {
      impact: "Low",
      severity: "Low",
      needs_human_decision: false,
      overview: "No decision banner",
    };
    const resNoDecision = await h.writer.handle(
      createWriteSpecContext({
        issue: blankIssue,
        config,
        eventAction: "labeled",
      }),
    );
    assert.equal(resNoDecision.success, true);
    assert.equal(resNoDecision.data?.outcome.getValue(), "written");
    assert.equal(h.specVarsCalls[1]?.HUMAN_DECISION_BANNER, "");
    assert.equal(h.waitComments.length, waitsAfterDecision);

    // 3. 例外発生時は統一要判断コメント投稿（postWaitComment）・Backlog 戻し・ExternalServiceError
    h.state.failClaude = true;
    const resErr = await h.writer.handle(
      createWriteSpecContext({
        issue: blankIssue,
        config,
        eventAction: "labeled",
      }),
    );
    assert.equal(resErr.success, false);
    assert.equal(resErr.code, ErrorCode.ExternalServiceError);
    assert.equal(h.waitComments.length, 2);
    assert.match(
      h.waitComments[1] ?? "",
      new RegExp(LABEL_HUMAN_DECISION_REQUIRED),
    );
    assert.equal(h.synced.at(-1)?.status?.equals(KanbanStatus.Backlog), true);
  });

  it("WriteSpec は書き込み直前の再読込で AI ラベル剥奪・Closed を検出したら skipped_stale_state で非破壊終了する (#731)", async () => {
    const h = createHarness(700);
    const config = h.configLogic.normalizeConfig({});
    const issue: IssueContextDto = {
      ...h.projIssue,
      issueNumber: new IssueNumber(701),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };
    h.state.nextJson = { impact: "Low", severity: "Low", overview: "x" };
    for (const latest of [
      { ...issue, labels: [] },
      { ...issue, state: ItemStateVo.Closed },
    ]) {
      const before = h.synced.length;
      const res = await h.writer.handle({
        issue,
        config,
        eventAction: "labeled",
        reloadLatestState: async () => ({
          issue: latest,
          hasParent: new FlagVo(false),
          subIssueCount: new CountVo(0),
        }),
      });
      assert.equal(res.success, true);
      assert.equal(res.data?.outcome.getValue(), "skipped_stale_state");
      assert.equal(h.updatedBodies.length, 0);
      assert.equal(h.addedLabels.length, 0);
      assert.equal(h.synced.length, before);
    }
  });

  it("状態遷移表が 3 ステージの遷移を許容する（assertValidTransition, #731）", () => {
    const logic = new StateTransitionLogic();
    logic.assertValidTransition(
      "spec-writer",
      KanbanStatus.Backlog,
      KanbanStatus.Backlog,
    );
    logic.assertValidTransition(
      "project-decomposer",
      KanbanStatus.TaskGroup,
      KanbanStatus.TaskGroup,
    );
    logic.assertValidTransition(
      "project-decomposer",
      KanbanStatus.TaskGroup,
      KanbanStatus.Wait,
    );
    logic.assertValidTransition(
      "review-gate",
      KanbanStatus.InReview,
      KanbanStatus.InReview,
    );
    logic.assertValidTransition(
      "review-gate",
      KanbanStatus.InReview,
      KanbanStatus.Wait,
    );
    assert.throws(() =>
      logic.assertValidTransition(
        "review-gate",
        KanbanStatus.Done,
        KanbanStatus.Wait,
      ),
    );
  });

  it("gate1 系 Handler（WriteSpec / DecomposeProject）の上限注入および RiskLogic の規模判定に testDirs を反映する (#826)", async () => {
    const h = createHarness(800);
    const blankIssue: IssueContextDto = {
      ...h.projIssue,
      issueNumber: new IssueNumber(801),
      title: new TextVo("Gate1 testDirs task"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: null,
    };

    // 1. testDirs が []（既定）のときは従来どおり数値のみ（上限 null は無制限）と TEST_DIRS: なし
    const defaultCfg = h.configLogic.normalizeConfig({
      guardrails: {
        decision: { enabled: false },
        gate1: { maxChangedFiles: 10, maxChangedLines: 200 },
        gate2: { maxChangedFiles: 20, maxChangedLines: 400 },
      },
    });
    h.state.nextJson = {
      impact: "Low",
      severity: "Low",
      needs_human_decision: false,
      overview: "Spec",
    };
    await h.writer.handle(
      createWriteSpecContext({
        issue: blankIssue,
        config: defaultCfg,
        eventAction: "labeled",
      }),
    );
    assert.equal(
      h.claudeRequests[0]?.variables?.get("MAX_CHANGED_FILES")?.getValue(),
      "10",
    );
    assert.equal(
      h.claudeRequests[0]?.variables?.get("MAX_CHANGED_LINES")?.getValue(),
      "200",
    );
    assert.equal(
      h.claudeRequests[0]?.variables?.get("TEST_DIRS")?.getValue(),
      "(なし)",
    );

    // 2. testDirs 指定時は WriteSpec / DecomposeProject 双方の上限注入値・TEST_DIRS・REPO_CONFIG_JSON に反映
    const withTestDirsCfg = h.configLogic.normalizeConfig({
      guardrails: {
        decision: { enabled: false },
        gate1: { maxChangedFiles: 10, maxChangedLines: 200 },
        gate2: { maxChangedFiles: 20, maxChangedLines: 400 },
        testDirs: ["tests", "src/**/__tests__"],
      },
    });
    await h.writer.handle(
      createWriteSpecContext({
        issue: blankIssue,
        config: withTestDirsCfg,
        eventAction: "labeled",
      }),
    );
    h.state.nextJson = {
      needs_human_decision: false,
      tasks: [
        { title: "Step 1", impact: "Low", severity: "Low", ai_eligible: true },
      ],
    };
    await h.decomposer.handle(
      createDecomposeProjectContext({
        issue: h.projIssue,
        config: withTestDirsCfg,
        defaultBranch: new BranchName("develop"),
      }),
    );
    for (const req of [h.claudeRequests[1], h.claudeRequests[2]]) {
      assert.equal(
        req?.variables?.get("MAX_CHANGED_FILES")?.getValue(),
        "10（testDirs: tests, src/**/__tests__ 配下は除外）",
      );
      assert.equal(
        req?.variables?.get("MAX_CHANGED_LINES")?.getValue(),
        "200（testDirs: tests, src/**/__tests__ 配下は除外）",
      );
      assert.equal(
        req?.variables?.get("TEST_DIRS")?.getValue(),
        "tests, src/**/__tests__",
      );
      const parsedRepoCfg = JSON.parse(
        String(req?.variables?.get("REPO_CONFIG_JSON")?.getValue() ?? "{}"),
      ) as { guardrails?: { testDirs?: string[] } };
      assert.deepEqual(parsedRepoCfg.guardrails?.testDirs, [
        "tests",
        "src/**/__tests__",
      ]);
    }

    // 3. 英語ロケールおよび上限無制限（null）時のフォーマット確認
    const testsDirVo = [new TextVo("tests")];
    assert.equal(
      h.riskLogic.formatGate1Limit(new PositiveIntVo(25), testsDirVo, "en"),
      "25 (excluding testDirs: tests)",
    );
    assert.equal(
      h.riskLogic.formatGate1Limit(null, testsDirVo, "ja"),
      "上限なし",
    );
    assert.equal(
      h.riskLogic.formatGate1Limit(null, testsDirVo, "en"),
      "unlimited",
    );
    assert.equal(h.riskLogic.formatTestDirs([], "en"), "(none)");

    // 4. RiskLogic.evaluateGate1 の見積もり規模判定で testDirs 配下を除外し、境界外や本体超過は検出する
    const readyLabels = [
      new LabelName("AI"),
      new LabelName("impact:low"),
      new LabelName("severity:low"),
    ];
    const gate1Limits = {
      maxChangedFiles: new PositiveIntVo(2),
      maxChangedLines: new PositiveIntVo(50),
    };
    const heavyTestsPass = h.riskLogic.evaluateGate1({
      labels: readyLabels,
      guardrails: {
        gate1: gate1Limits,
        testDirs: [new TextVo("tests"), new TextVo("src/**/__tests__")],
      },
      estimatedFiles: [
        { filePath: new TextVo("src/a.ts"), changedLines: new CountVo(30) },
        {
          filePath: new TextVo("tests/a.test.ts"),
          changedLines: new CountVo(400),
        },
        {
          filePath: new TextVo("tests/b.test.ts"),
          changedLines: new CountVo(300),
        },
        {
          filePath: new TextVo("src/foo/__tests__/c.test.ts"),
          changedLines: new CountVo(200),
        },
      ],
    });
    assert.equal(heavyTestsPass.eligible, true);

    // testDirs が [] のときはテストファイルも含めて上限超過で Wait になる
    const emptyTestDirsReject = h.riskLogic.evaluateGate1({
      labels: readyLabels,
      guardrails: {
        gate1: gate1Limits,
        testDirs: [],
      },
      estimatedFiles: [
        { filePath: new TextVo("src/a.ts"), changedLines: new CountVo(30) },
        {
          filePath: new TextVo("tests/a.test.ts"),
          changedLines: new CountVo(400),
        },
        {
          filePath: new TextVo("tests/b.test.ts"),
          changedLines: new CountVo(300),
        },
      ],
    });
    assert.equal(emptyTestDirsReject.eligible, false);
    assert.equal(
      emptyTestDirsReject.nextStatusOnReject?.equals(KanbanStatus.Wait),
      true,
    );

    // 境界パス tests-extra/* は除外されず、本体側超過も従来どおり Wait になる
    const boundaryReject = h.riskLogic.evaluateGate1({
      labels: readyLabels,
      guardrails: {
        gate1: gate1Limits,
        testDirs: testsDirVo,
      },
      estimatedFiles: [
        { filePath: new TextVo("src/a.ts"), changedLines: new CountVo(30) },
        {
          filePath: new TextVo("tests-extra/helper.ts"),
          changedLines: new CountVo(30),
        },
      ],
    });
    assert.equal(boundaryReject.eligible, false);
    assert.match(boundaryReject.reason, /gate1\.maxChangedLines/);
  });

  it("WriteSpecHandler は別リポジトリ親を持つ子 Project（status:project / subIssueCount > 0）を除外し、単体子 Issue と同一リポジトリ親を区別する (#1115)", async () => {
    const h = createHarness(900);
    const config = h.configLogic.normalizeConfig({});
    const makeIssue = (
      labels: string[],
      status: KanbanStatus,
      crossRepo: boolean,
    ): IssueContextDto => ({
      repository: h.repo,
      issueNumber: new IssueNumber(901),
      state: ItemStateVo.Open,
      title: new TextVo("Cross-repo child"),
      body: new BodyVo(""),
      labels: labels.map((l) => new LabelName(l)),
      status,
      impact: null,
      severity: null,
      parentInDifferentRepository: new FlagVo(crossRepo),
    });

    // 別リポジトリ親でも status:project または subIssueCount > 0 の子 Project は skipped になる
    const crossProjByLabel = await h.writer.handle(
      createWriteSpecContext({
        issue: makeIssue(
          ["AI", "status:taskgroup"],
          KanbanStatus.TaskGroup,
          true,
        ),
        config,
        eventAction: "labeled",
        hasParent: true,
        subIssueCount: 0,
      }),
    );
    assert.equal(
      crossProjByLabel.success &&
        crossProjByLabel.data?.outcome.getValue() === "skipped",
      true,
    );

    const crossProjBySubs = await h.writer.handle(
      createWriteSpecContext({
        issue: makeIssue(["AI", "status:backlog"], KanbanStatus.Backlog, true),
        config,
        eventAction: "labeled",
        hasParent: true,
        subIssueCount: 2,
      }),
    );
    assert.equal(
      crossProjBySubs.success &&
        crossProjBySubs.data?.outcome.getValue() === "skipped",
      true,
    );

    // 同一リポジトリ親の Sub-issue も skipped になる
    const sameRepoChild = await h.writer.handle(
      createWriteSpecContext({
        issue: makeIssue(["AI", "status:backlog"], KanbanStatus.Backlog, false),
        config,
        eventAction: "labeled",
        hasParent: true,
        subIssueCount: 0,
      }),
    );
    assert.equal(
      sameRepoChild.success &&
        sameRepoChild.data?.outcome.getValue() === "skipped",
      true,
    );
    assert.equal(h.claudeRequests.length, 0);

    // 別リポジトリ親を持つ空本文の単体 Backlog Issue は仕様起草が実行される
    h.state.nextJson = {
      needs_human_decision: false,
      impact: "Low",
      severity: "Low",
      overview: "Child repo spec",
      acceptance_criteria: "- [ ] AC",
      test_plan: "- pnpm test",
    };
    const crossSingle = await h.writer.handle({
      issue: makeIssue(["AI", "status:backlog"], KanbanStatus.Backlog, true),
      config,
      eventAction: "labeled",
      hasParent: true,
      subIssueCount: 0,
      reloadLatestState: async () => ({
        issue: makeIssue(["AI", "status:backlog"], KanbanStatus.Backlog, true),
        hasParent: new FlagVo(true),
        subIssueCount: new CountVo(0),
        parentInDifferentRepository: new FlagVo(true),
      }),
    });
    assert.equal(
      crossSingle.success && crossSingle.data?.outcome.getValue() === "written",
      true,
    );
  });
});
