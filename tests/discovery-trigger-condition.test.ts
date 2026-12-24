import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import {
  type ILogger,
  type IShellExecutor,
  Logger,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { DiscoveryLogic } from "../src/logic/implement/DiscoveryLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IDiscoveryLogic } from "../src/logic/interfaces/IDiscoveryLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { createDeployAndDiscoverContext } from "./helpers/mocks.ts";

const createLogicContainer = (): Container => {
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
    [DI_TYPES.DiscoveryLogic, DiscoveryLogic],
    [DI_TYPES.DecompositionLogic, DecompositionLogic],
    [DI_TYPES.SyncLogic, SyncLogic],
    [DI_TYPES.ParentAggregationLogic, ParentAggregationLogic],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  return c;
};

describe("PrMergeLogic.evaluateDiscoveryQuota discovery trigger (discoverOnly / releasedCount)", () => {
  const logic = createLogicContainer().get<IDiscoveryLogic>(
    DI_TYPES.DiscoveryLogic,
  );
  const loopConfig = {
    enabled: new FlagVo(true),
    maxOpenAiBacklogIssues: new CountVo(2),
  };

  it("keeps legacy behavior when discoverOnly and releasedCount are omitted", () => {
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig,
        openAiBacklogCount: new CountVo(0),
      }).shouldDiscover,
      true,
    );
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig,
        openAiBacklogCount: new CountVo(2),
      }).shouldDiscover,
      false,
    );
  });

  it("discoverOnPush: false では通常デプロイ時に探索せず discoverOnly 時のみ探索する", () => {
    const cfg = { ...loopConfig, discoverOnPush: new FlagVo(false) };
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig: cfg,
        openAiBacklogCount: new CountVo(0),
        discoverOnly: new FlagVo(false),
        releasedCount: new CountVo(1),
      }).shouldDiscover,
      false,
    );
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig: cfg,
        openAiBacklogCount: new CountVo(0),
        discoverOnly: new FlagVo(true),
      }).shouldDiscover,
      true,
    );
  });

  it("discoverOnPush 既定（true）では従来どおり released があれば探索する", () => {
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig: { ...loopConfig, discoverOnPush: new FlagVo(true) },
        openAiBacklogCount: new CountVo(0),
        discoverOnly: new FlagVo(false),
        releasedCount: new CountVo(1),
      }).shouldDiscover,
      true,
    );
  });

  it("does not discover when discoverOnly is false and releasedCount is 0", () => {
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig,
        openAiBacklogCount: new CountVo(0),
        discoverOnly: new FlagVo(false),
        releasedCount: new CountVo(0),
      }).shouldDiscover,
      false,
    );
  });

  it("discovers within quota when discoverOnly is true even without releases", () => {
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig,
        openAiBacklogCount: new CountVo(1),
        discoverOnly: new FlagVo(true),
        releasedCount: new CountVo(0),
      }).shouldDiscover,
      true,
    );
  });

  it("discovers within quota when at least one AI issue was released", () => {
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig,
        openAiBacklogCount: new CountVo(1),
        discoverOnly: new FlagVo(false),
        releasedCount: new CountVo(1),
      }).shouldDiscover,
      true,
    );
  });

  it("still respects the backlog quota and loop.enabled when a trigger is present", () => {
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig,
        openAiBacklogCount: new CountVo(2),
        discoverOnly: new FlagVo(true),
        releasedCount: new CountVo(3),
      }).shouldDiscover,
      false,
    );
    assert.equal(
      logic.evaluateDiscoveryQuota({
        loopConfig: { enabled: new FlagVo(false) },
        openAiBacklogCount: new CountVo(0),
        discoverOnly: new FlagVo(true),
        releasedCount: new CountVo(1),
      }).shouldDiscover,
      false,
    );
  });
});

describe("DeployAndDiscoverHandler discovery trigger", () => {
  const setup = () => {
    const calls = { runJson: 0, createIssue: 0 };
    const c = createLogicContainer();
    c.bind(DI_TYPES.DeployAndDiscoverHandler)
      .to(DeployAndDiscoverHandler)
      .inSingletonScope();
    c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>() => {
        calls.runJson += 1;
        return { should_create: true, title: "refactor: next loop task" } as T;
      },
      runAgent: async () => {},
    } as unknown as IClaudeRepository);
    c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
      postComment: async () => {},
      postWaitComment: async () => {},
      closeIssue: async () => {},
      createIssue: async () => {
        calls.createIssue += 1;
        return {
          id: new CountVo(401),
          nodeId: new TextVo("N_401"),
          issueNumber: new IssueNumber(401),
          htmlUrl: new TextVo("https://github.com/o/r/issues/401"),
        };
      },
    } as unknown as IIssuePresenter);
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      async ensureLabel() {},
      async syncIssueLabels() {},
    } as unknown as IKanbanPresenter);
    c.bind<IAdvanceParentProjectHandler>(
      DI_TYPES.AdvanceParentProjectHandler,
    ).toConstantValue({
      handle: async () => ({ success: true, data: null }),
    } as unknown as IAdvanceParentProjectHandler);
    c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
    );
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      commands: { smokeTest: "true" },
      loop: { enabled: true, maxOpenAiBacklogIssues: 2 },
    });
    const handler = c.get<IDeployAndDiscoverHandler>(
      DI_TYPES.DeployAndDiscoverHandler,
    );
    const repo = new RepositorySlug("mamepon-developers/toheros");
    return { calls, config, handler, repo };
  };

  it("skips issue-discoverer and createIssue on a plain human push (no discoverOnly, no releases)", async () => {
    const { calls, config, handler, repo } = setup();
    const res = await handler.handle(
      createDeployAndDiscoverContext({
        repository: repo,
        config,
        discoverOnly: false,
        releaseTargets: [],
        openAiBacklogCount: 0,
        recentIssueTitles: [],
      }),
    );
    assert.equal(res.success, true);
    assert.equal(res.data?.discoveredIssueNumber, null);
    assert.equal(calls.runJson, 0);
    assert.equal(calls.createIssue, 0);
  });

  it("runs issue-discoverer when discoverOnly is true and within quota", async () => {
    const { calls, config, handler, repo } = setup();
    const res = await handler.handle(
      createDeployAndDiscoverContext({
        repository: repo,
        config,
        discoverOnly: true,
        releaseTargets: [],
        openAiBacklogCount: 0,
        recentIssueTitles: [],
      }),
    );
    assert.equal(res.success, true);
    assert.equal(res.data?.discoveredIssueNumber?.getValue(), 401);
    assert.equal(calls.runJson, 1);
    assert.equal(calls.createIssue, 1);
  });

  it("runs issue-discoverer after successfully releasing at least one AI issue", async () => {
    const { calls, config, handler, repo } = setup();
    const res = await handler.handle(
      createDeployAndDiscoverContext({
        repository: repo,
        config,
        releaseTargets: [{ issueNumber: new IssueNumber(244) }],
        openAiBacklogCount: 0,
        recentIssueTitles: [],
      }),
    );
    assert.equal(res.success, true);
    assert.deepEqual(
      res.data?.releasedIssueNumbers.map((n) => n.getValue()),
      [244],
    );
    assert.equal(res.data?.discoveredIssueNumber?.getValue(), 401);
    assert.equal(calls.runJson, 1);
    assert.equal(calls.createIssue, 1);
  });
});
