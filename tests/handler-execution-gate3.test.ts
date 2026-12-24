import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type {
  IssueContextDto,
  KanbanLabelSyncRequestDto,
  PullRequestContextDto,
  ToherosConfigDto,
} from "../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CountVo,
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
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { AutoMergeGate3Handler } from "../src/handler/implement/AutoMergeGate3Handler.ts";
import { PromoteReleaseApplyHandler } from "../src/handler/implement/PromoteReleaseApplyHandler.ts";
import { PromoteReleaseEffects } from "../src/handler/implement/PromoteReleaseEffects.ts";
import { PromoteReleaseHandler } from "../src/handler/implement/PromoteReleaseHandler.ts";
import { PromoteReleasePrepareHandler } from "../src/handler/implement/PromoteReleasePrepareHandler.ts";
import { PromoteReleaseSupport } from "../src/handler/implement/PromoteReleaseSupport.ts";
import { PromoteReleaseThinkHandler } from "../src/handler/implement/PromoteReleaseThinkHandler.ts";
import type {
  AutoMergeGate3ContextDto,
  IAutoMergeGate3Handler,
} from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../src/repository/interfaces/IOidcAuthProvider.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import { createAutoMergeGate3Context } from "./helpers/mocks.ts";

const setup = (gate3Enabled: boolean, failMerge = false) => {
  const shellCmds: string[] = [],
    merges: number[] = [],
    prComments: string[] = [],
    closedIssues: number[] = [],
    labelSyncs: string[] = [],
    c = new Container();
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
    [DI_TYPES.ParentAggregationLogic, ParentAggregationLogic],
    [DI_TYPES.ReleasePromotionLogic, ReleasePromotionLogic],
    [DI_TYPES.GitWorkspace, GitWorkspace],
    [DI_TYPES.AdvanceParentProjectHandler, AdvanceParentProjectHandler],
    [DI_TYPES.PromoteReleaseSupport, PromoteReleaseSupport],
    [DI_TYPES.PromoteReleaseEffects, PromoteReleaseEffects],
    [DI_TYPES.PromoteReleasePrepareHandler, PromoteReleasePrepareHandler],
    [DI_TYPES.PromoteReleaseThinkHandler, PromoteReleaseThinkHandler],
    [DI_TYPES.PromoteReleaseApplyHandler, PromoteReleaseApplyHandler],
    [DI_TYPES.PromoteReleaseHandler, PromoteReleaseHandler],
    [DI_TYPES.AutoMergeGate3Handler, AutoMergeGate3Handler],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue(
    {} as IClaudeRepository,
  );
  c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider).toConstantValue({
    hasConfiguredAuth: () => true,
  } as unknown as IOidcAuthProvider);
  c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
      labelSyncs.push(
        `#${req.issueNumber.getValue()}:${req.status?.getValue() ?? "-"}`,
      );
    },
  } as unknown as IKanbanPresenter);
  c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
    postComment: async () => {},
    postWaitComment: async () => {},
    closeIssue: async (_r: RepositorySlug, n: IssueNumber) => {
      closedIssues.push(n.getValue());
    },
  } as unknown as IIssuePresenter);
  c.bind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter).toConstantValue({
    setAutoReleaseGateLabel: async () => {},
    postComment: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      b: string,
    ) => {
      prComments.push(b);
    },
    squashMerge: async (_r: RepositorySlug, p: PullRequestNumber) => {
      if (failMerge) throw new Error("merge failed");
      merges.push(p.getValue());
    },
  } as unknown as IPullRequestPresenter);
  c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: (cmd) => {
        shellCmds.push(cmd);
      },
      captureFn: (cmd) => {
        shellCmds.push(cmd);
        return "";
      },
    }),
  );
  const base = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      guardrails: { gate3: { enabled: gate3Enabled } },
    }),
    config: ToherosConfigDto = base,
    configLogic = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
  const repo = new RepositorySlug("mamepon-developers/toheros"),
    issue: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(163),
      state: ItemStateVo.Open,
      title: new TextVo("child"),
      body: new BodyVo(""),
      labels: ["AI", "impact:low", "severity:low"].map((l) => new LabelName(l)),
      status: KanbanStatus.Ready,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    },
    pullRequest = (labels: string[]): PullRequestContextDto => ({
      repository: repo,
      pullRequestNumber: new PullRequestNumber(187),
      linkedIssueNumber: new IssueNumber(163),
      headBranch: new BranchName("feature/issue-163"),
      baseBranch: new BranchName("feature/base-issue-152"),
      title: new TextVo("feat"),
      body: new BodyVo("Closes #163"),
      labels: labels.map((l) => new LabelName(l)),
    }),
    okLabels = ["AI", "auto-release:eligible"],
    ctx = (
      over: Partial<AutoMergeGate3ContextDto> = {},
      labels = okLabels,
    ): AutoMergeGate3ContextDto =>
      createAutoMergeGate3Context({
        pullRequest: pullRequest(labels),
        prState: ItemStateVo.Open,
        linkedIssue: issue,
        config,
        defaultBranch: new BranchName("develop"),
        mergeable: true,
        mergeableState: "clean",
        changedFiles: 2,
        changedLines: 20,
        protectedPathChanged: false,
        ciSucceeded: true,
        unresolvedReviewComments: 0,
        isParentProjectPr: false,
        isProjectChildPr: false,
        ...over,
      });
  return {
    handler: c.get<IAutoMergeGate3Handler>(DI_TYPES.AutoMergeGate3Handler),
    configLogic,
    merges,
    shellCmds,
    prComments,
    closedIssues,
    labelSyncs,
    ctx,
    issue,
  };
};

describe("AutoMergeGate3Handler", () => {
  it("does not import concrete implement/* across layers", () => {
    const src = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "src",
        "handler",
        "implement",
        "AutoMergeGate3Handler.ts",
      ),
      "utf8",
    );
    assert.doesNotMatch(src, /from\s+["'][^"']*\/implement\//);
  });
  it("skips without merging when gate3.enabled=false", async () => {
    const t = setup(false),
      r = await t.handler.handle(t.ctx());
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "skipped");
    assert.equal(r.data?.reasonCode.getValue(), "disabled");
    assert.equal(t.merges.length, 0);
    assert.equal(t.prComments.length, 0);
  });
  it("squash-merges and finalizes (Release + close issue) when allowed", async () => {
    const t = setup(true),
      r = await t.handler.handle(t.ctx());
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "merged");
    assert.equal(r.data?.reasonCode.getValue(), "ok");
    assert.deepEqual(t.merges, [187]);
    assert.ok(
      t.labelSyncs.some((s) => s.startsWith("#163:") && s.includes("release")),
    );
    assert.deepEqual(t.closedIssues, [163]);
    assert.equal(t.prComments.length, 1);
  });
  it("does not merge and comments the reason when not allowed", async () => {
    const t = setup(true),
      r = await t.handler.handle(t.ctx({ ciSucceeded: false }));
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "held");
    assert.equal(r.data?.reasonCode.getValue(), "ci_not_success");
    assert.equal(t.merges.length, 0);
    assert.equal(t.closedIssues.length, 0);
    assert.equal(t.prComments.length, 0);
  });
  it("excludeProjectChildPr=true の子 PR は PR コメントなしで held になる", async () => {
    const t = setup(true),
      r = await t.handler.handle(
        t.ctx({
          isProjectChildPr: true,
          config: t.configLogic.normalizeConfig({
            guardrails: {
              gate3: { enabled: true, excludeProjectChildPr: true },
            },
          }),
        }),
      );
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "held");
    assert.equal(r.data?.reasonCode.getValue(), "project_child_pr");
    assert.equal(t.merges.length, 0);
    assert.equal(t.prComments.length, 0);
  });
  it("holds when risk labels are not allowed by the matrix", async () => {
    const t = setup(true),
      r = await t.handler.handle(
        t.ctx({
          linkedIssue: {
            ...t.issue,
            labels: ["AI", "impact:high", "severity:high"].map(
              (l) => new LabelName(l),
            ),
          },
        }),
      );
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "held");
    assert.equal(r.data?.reasonCode.getValue(), "risk_not_allowed");
    assert.equal(t.merges.length, 0);
  });
  it("never falls back to rebase / PR-head code execution when the direct merge fails", async () => {
    const t = setup(true, true),
      r = await t.handler.handle(t.ctx());
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "escalated_wait");
    assert.equal(t.merges.length, 0);
    assert.deepEqual(t.shellCmds, []);
  });
  it("merges when only the linked Issue carries risk labels", async () => {
    const t = setup(true),
      r = await t.handler.handle(t.ctx({}, ["AI", "auto-release:eligible"]));
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "merged");
    assert.equal(t.merges.length, 1);
  });
  it("holds with missing_risk_labels when only the PR carries risk labels", async () => {
    const t = setup(true),
      r = await t.handler.handle(
        t.ctx(
          {
            linkedIssue: {
              ...t.issue,
              labels: [new LabelName("AI")],
            },
          },
          ["AI", "auto-release:eligible", "impact:low", "severity:low"],
        ),
      );
    assert.ok(r.success);
    assert.equal(r.data?.reasonCode.getValue(), "missing_risk_labels");
    assert.equal(t.merges.length, 0);
  });
  it("excludes guardrails.testDirs from gate3 size limits via changedFileStats (#825)", async () => {
    const t = setup(true),
      cfgWithTestDirs = t.configLogic.normalizeConfig({
        guardrails: {
          gate3: { enabled: true, maxChangedFiles: 5, maxChangedLines: 500 },
          testDirs: ["tests"],
        },
      }),
      r = await t.handler.handle(
        t.ctx({
          config: cfgWithTestDirs,
          changedFiles: 2,
          changedLines: 610,
          changedFileStats: [
            {
              filename: new TextVo("tests/big.test.ts"),
              additions: new CountVo(600),
              deletions: new CountVo(0),
            },
            {
              filename: new TextVo("src/small.ts"),
              additions: new CountVo(10),
              deletions: new CountVo(0),
            },
          ],
        }),
      );
    assert.ok(r.success);
    assert.equal(r.data?.outcome.getValue(), "merged");
    assert.equal(r.data?.reasonCode.getValue(), "ok");
    assert.deepEqual(t.merges, [187]);
  });
});
