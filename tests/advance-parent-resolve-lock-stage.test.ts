import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import {
  BodyVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer, runWorkflowStage } from "../src/di.config.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { ISyncKanbanHandler } from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  createDeployAndDiscoverContext,
  createSyncKanbanContext,
} from "./helpers/mocks.ts";

const repo = new RepositorySlug("o/r");
const issue = (n: number, state: "open" | "closed", labels: string[]) =>
  ({
    repository: repo,
    issueNumber: new IssueNumber(n),
    state: ItemStateVo.from(state),
    title: new TextVo(`Issue ${n}`),
    body: new BodyVo(""),
    labels: labels.map((l) => new LabelName(l)),
    status: KanbanStatus.Backlog,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  }) as IssueContextDto;

describe("resolve-lock / advance-parent 単独ステージ (#732)", () => {
  it("resolve-lock は lockKey と outcome を返し、Handler 等の外部書き込みを行わない", async () => {
    const c = createContainer({});
    let handlerCalls = 0;
    c.rebind<IWorkflowContextLoader>(
      DI_TYPES.WorkflowContextLoader,
    ).toConstantValue({
      resolveAcceptance: async (i: { stage: string }) => ({
        lockKey: new TextVo(`lock-${i.stage}`),
        outcome: { getValue: () => "accepted" },
      }),
    } as never);
    c.rebind<IAdvanceParentProjectHandler>(
      DI_TYPES.AdvanceParentProjectHandler,
    ).toConstantValue({
      handle: async () => {
        handlerCalls++;
        throw new Error("must not be called");
      },
    });
    const res = await runWorkflowStage("resolve-lock", {
      container: c,
      env: { STAGE_TARGET_STAGE: "implement" },
    });
    assert.equal(res.success, true);
    assert.equal(
      (res.data as { lockKey: TextVo }).lockKey.getValue(),
      "lock-implement",
    );
    assert.equal(handlerCalls, 0);
  });

  it("advance-parent は親コンテキストを AdvanceParentProjectHandler へ委譲し、未達でも正常終了する", async () => {
    const c = createContainer({});
    const received: unknown[] = [];
    c.rebind<IWorkflowContextLoader>(
      DI_TYPES.WorkflowContextLoader,
    ).toConstantValue({
      loadAdvanceParentContext: async () => ({ tag: "ctx" }),
    } as never);
    c.rebind<IAdvanceParentProjectHandler>(
      DI_TYPES.AdvanceParentProjectHandler,
    ).toConstantValue({
      handle: async (ctx: unknown) => {
        received.push(ctx);
        return {
          success: true,
          code: 0,
          data: {
            action: { getValue: () => "not_ready" },
            integrationPrNumber: null,
          },
        };
      },
    } as never);
    const exits: number[] = [];
    const res = await runWorkflowStage("advance-parent", {
      container: c,
      exitFn: (n) => exits.push(n),
    });
    assert.equal(res.success, true);
    assert.deepEqual(received, [{ tag: "ctx" }]);
    assert.deepEqual(exits, []);
  });

  it("kanban-sync は書き込み直前に最新ラベルを再読込して収束する", async () => {
    const c = createContainer({});
    const synced: string[] = [];
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
      syncIssueKanban: async (r: { status: KanbanStatus | null }) => {
        synced.push(r.status?.getValue() ?? "none");
        return { projectItemId: "x" };
      },
    } as unknown as IKanbanPresenter);
    const config = c
      .get<import("../src/logic/interfaces/IConfigLogic.ts").IConfigLogic>(
        DI_TYPES.ConfigLogic,
      )
      .normalizeConfig({});
    const res = await c
      .get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler)
      .handle(
        createSyncKanbanContext({
          issue: issue(5, "open", ["status:backlog"]),
          config,
          eventAction: "labeled",
          triggerLabel: "status:release",
          loadLatestIssue: async () => issue(5, "closed", ["status:release"]),
        }),
      );
    assert.equal(res.success, true);
    assert.deepEqual(synced, ["release"]);
  });

  it("deploy-and-discover は最新状態が既にクローズ済みの Issue を非破壊でスキップする", async () => {
    const c = createContainer({});
    const config = c
      .get<import("../src/logic/interfaces/IConfigLogic.ts").IConfigLogic>(
        DI_TYPES.ConfigLogic,
      )
      .normalizeConfig({});
    const res = await c
      .get<IDeployAndDiscoverHandler>(DI_TYPES.DeployAndDiscoverHandler)
      .handle(
        createDeployAndDiscoverContext({
          repository: repo,
          config,
          discoverOnly: false,
          releaseTargets: [{ issueNumber: new IssueNumber(9) }],
          openAiBacklogCount: 99,
          recentIssueTitles: [],
          loadLatestIssue: async () => issue(9, "closed", ["status:release"]),
        }),
      );
    const skipped = res.success ? res.data?.skippedStaleIssueNumbers : [];
    assert.deepEqual(
      skipped?.map((n) => n.getValue()),
      [9],
    );
  });
});
