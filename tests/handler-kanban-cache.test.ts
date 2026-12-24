import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type {
  AdvanceParentProjectContextDto,
  IssueContextDto,
  KanbanSyncRequestDto,
} from "../core/entities/dto/index.ts";
import {
  BodyVo,
  BranchName,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
  type ValueObject,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { ResolveCacheHandler } from "../src/handler/implement/ResolveCacheHandler.ts";
import { SyncKanbanHandler } from "../src/handler/implement/SyncKanbanHandler.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IResolveCacheHandler } from "../src/handler/interfaces/IResolveCacheHandler.ts";
import type { ISyncKanbanHandler } from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { CacheLogic } from "../src/logic/implement/CacheLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IActionOutputPresenter } from "../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";

import {
  createMockActionOutputPresenter,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
  createSyncKanbanContext,
} from "./helpers/mocks.ts";

describe("Handler layer Part 1 (AdvanceParentProject / SyncKanban / ResolveCache)", () => {
  it("keeps src/handler/ completely free of concrete implement/* imports from other layers", () => {
    const handlerRoot = join(import.meta.dirname, "..", "src", "handler");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(handlerRoot, sub))) {
        const src = readFileSync(join(handlerRoot, sub, f), "utf8");
        assert.doesNotMatch(src, /from\s+["'][^"']*\/implement\//, f);
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(stages|policies|types)\//,
          f,
        );
      }
  });

  it("opens a configured Project integration PR when all sub-issues reach Release via SyncKanbanHandler", async () => {
    const syncCalls: KanbanSyncRequestDto[] = [],
      createdPrs: Array<{ head: string; base: string; title: string }> = [];
    const requestedReviewers: string[][] = [],
      updatedBodies: string[] = [],
      comments: string[] = [];
    const writtenOutputs: Array<
      Readonly<Record<string, ValueObject<string> | string>>
    > = [];

    const mockKanbanPres = createMockKanbanPresenter({
      async ensureLabel() {},
      async syncIssueKanban(req: KanbanSyncRequestDto) {
        syncCalls.push(req);
        return { projectItemId: "PVTI_1" };
      },
    });
    const mockPrPres = createMockPullRequestPresenter({
      renderProjectIntegrationPr: (inp) => ({
        title: new TitleVo(
          `Integrate #${inp.parentIssueNumber.getValue()} ${inp.headBranch.getValue()}->${inp.baseBranch.getValue()}`,
        ),
        body: new BodyVo(`Closes #${inp.parentIssueNumber.getValue()}`),
      }),
      createOrUpdatePullRequest: async (
        _r: RepositorySlug,
        inp: {
          headBranch: BranchName;
          baseBranch: BranchName;
          title: TitleVo | string;
        },
      ) => {
        createdPrs.push({
          head: inp.headBranch.getValue(),
          base: inp.baseBranch.getValue(),
          title:
            inp.title instanceof TitleVo ? inp.title.getValue() : inp.title,
        });
        return {
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(199),
            htmlUrl: new TextVo("https://github.com/o/r/pull/199"),
          },
          conflictReason: null,
        };
      },
      requestReviewers: async (
        _r: RepositorySlug,
        _p: PullRequestNumber,
        revs: readonly string[],
      ) => {
        requestedReviewers.push([...revs]);
      },
    });
    const mockIssuePres = createMockIssuePresenter({
      upsertProjectIntegrationPrLine: (
        body: string,
        pr?: { number: number; htmlUrl?: string | null } | null,
      ) => `${body}\n統合 PR: #${pr?.number ?? 0}`,
      upsertSubIssueProgressLinks: (b: string) => b,
      updateIssueBody: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        body: string,
      ) => {
        updatedBodies.push(body);
      },
      postComment: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        body: string,
      ) => {
        comments.push(body);
      },
      formatProjectIntegrationPrLine: () => "",
    });
    const mockOutPres: IActionOutputPresenter = createMockActionOutputPresenter(
      {
        formatOutputs: () => "",
        writeOutputs: (out) => {
          writtenOutputs.push(out);
        },
      },
    );

    const c = new Container();
    for (const [t, impl] of [
      [DI_TYPES.BranchLogic, BranchLogic],
      [DI_TYPES.ConfigLogic, ConfigLogic],
      [DI_TYPES.CacheLogic, CacheLogic],
      [DI_TYPES.KanbanLogic, KanbanLogic],
      [DI_TYPES.RiskLogic, RiskLogic],
      [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
      [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
      [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
      [DI_TYPES.DecompositionLogic, DecompositionLogic],
      [DI_TYPES.SyncLogic, SyncLogic],
      [DI_TYPES.ParentAggregationLogic, ParentAggregationLogic],
      [DI_TYPES.AdvanceParentProjectHandler, AdvanceParentProjectHandler],
      [DI_TYPES.SyncKanbanHandler, SyncKanbanHandler],
      [DI_TYPES.ResolveCacheHandler, ResolveCacheHandler],
    ] as const)
      c.bind(t)
        .to(impl as never)
        .inSingletonScope();
    c.bind(DI_TYPES.VersionLogic).toConstantValue(undefined as never);
    c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      mockKanbanPres,
    );
    c.bind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(mockPrPres);
    c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
      mockIssuePres,
    );
    c.bind<IActionOutputPresenter>(
      DI_TYPES.ActionOutputPresenter,
    ).toConstantValue(mockOutPres);

    const repo = new RepositorySlug("mamepon-developers/toheros");
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        issue: "feature/issue-{{ISSUE_NUMBER}}",
      },
      reviewers: ["alice"],
    });
    const parent: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(152),
      state: ItemStateVo.Open,
      title: new TextVo("DIP Project"),
      body: new BodyVo("Overview"),
      labels: [new LabelName("status:taskgroup")],
      status: KanbanStatus.TaskGroup,
      impact: RiskImpact.Medium,
      severity: RiskSeverity.Medium,
    };
    const child: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(161),
      state: ItemStateVo.Closed,
      title: new TextVo("Handler Part 1"),
      body: new BodyVo(""),
      labels: [new LabelName("AI"), new LabelName("status:release")],
      status: KanbanStatus.Release,
      impact: RiskImpact.Medium,
      severity: RiskSeverity.Low,
    };

    const advCtx: AdvanceParentProjectContextDto = {
      repository: repo,
      config,
      defaultBranch: new BranchName("develop"),
      hierarchy: {
        parent,
        subIssues: [child],
        integrationBranch: new BranchName("feature/base-issue-152"),
      },
    };
    const syncRes = await c
      .get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler)
      .handle(
        createSyncKanbanContext({
          issue: child,
          config,
          eventAction: "closed",
          hasParent: true,
          parentAdvanceContext: advCtx,
        }),
      );
    // kanban-sync は親統合をインプロセスで行わず、親 Issue 番号のみ返す。
    assert.equal(
      syncRes.success &&
        syncRes.data?.synced.getValue() &&
        syncRes.data.parentIssueNumber?.getValue() === 152,
      true,
    );
    assert.deepEqual(createdPrs, []);
    // 続く advance-parent 経路（AdvanceParentProjectHandler）が統合 PR を作成する。
    await c
      .get<IAdvanceParentProjectHandler>(DI_TYPES.AdvanceParentProjectHandler)
      .handle(advCtx);
    assert.equal(syncCalls.length, 1);
    assert.deepEqual(createdPrs, [
      {
        head: "feature/base-issue-152",
        base: "develop",
        title: "Integrate #152 feature/base-issue-152->develop",
      },
    ]);
    assert.deepEqual(requestedReviewers, [["alice"]]);
    assert.equal(
      updatedBodies.length === 1 && /統合 PR/.test(comments[0]),
      true,
    );

    const cacheRes = await c
      .get<IResolveCacheHandler>(DI_TYPES.ResolveCacheHandler)
      .handle({
        existingLockfiles: [new TextVo("package-lock.json")],
        packageManager: new TextVo("npm@10"),
        lockfileHash: new TextVo("deadbeef"),
        homeDir: new TextVo("/home/r"),
        platform: new TextVo("linux"),
        arch: new TextVo("x64"),
        nodeMajor: new TextVo("24"),
        npmCacheDir: null,
        pnpmHome: null,
        date: new TextVo("2026-12-07T00:00:00Z"),
      });
    assert.equal(
      cacheRes.success && cacheRes.data?.["pm-key"],
      "toheros-pm-linux-npm-deadbeef",
    );
    assert.equal(writtenOutputs.length, 1);
  });
});
