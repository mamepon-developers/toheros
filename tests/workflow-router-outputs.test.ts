import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type {
  AdvanceParentProjectContextDto,
  IssueContextDto,
  KanbanLabelSyncRequestDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import { ErrorCode, ok } from "../core/entities/errors/index.ts";
import {
  resolveEvaluateGateArtifactPaths,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  AdvanceParentProjectActionVo,
  AutoMergeGate3OutcomeVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CollaboratorPermissionVo,
  CommitSha,
  CountVo,
  FlagVo,
  Gate3ReasonCodeVo,
  ImplementOutcomeVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RevisePrOutcomeVo,
  RevisePrPrepareOutcomeVo,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TransitionEvaluationOutcomeVo,
  type TransitionEventVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildThinkContainer,
  createContainer,
  runWorkflowStage,
} from "../src/di.config.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { ISyncKanbanHandler } from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
} from "../src/router/interfaces/IWorkflowRouter.ts";
import {
  createImplementContext,
  createMockClientIssueApi,
  createMockClientPullRequestApi,
  createMockClientRunContext,
  createMockImplementHandler,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPromoteReleaseHandler,
  createMockPullRequestPresenter,
  createMockRevisePrHandler,
  createMockWorkflowContextLoader,
  createPromoteReleaseContext,
  createRevisePrReloadableContext,
} from "./helpers/mocks.ts";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const REPO = new RepositorySlug("mamepon-developers/toheros");
const DEV = new BranchName("develop");

function parseGithubOutput(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) out[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return out;
}

function makeIssue(
  n: number,
  labels: readonly string[] = [
    "AI",
    "status:ready",
    "impact:low",
    "severity:low",
  ],
): IssueContextDto {
  return {
    repository: REPO,
    issueNumber: new IssueNumber(n),
    state: ItemStateVo.Open,
    title: new TextVo(`Issue #${n}`),
    body: new BodyVo("- [ ] AC"),
    labels: labels.map((l) => new LabelName(l)),
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
}

function makePr(
  prNum: number,
  headBranch: string,
  linkedIssueNumber: number | null = null,
): PullRequestContextDto {
  return {
    repository: REPO,
    pullRequestNumber: new PullRequestNumber(prNum),
    linkedIssueNumber:
      linkedIssueNumber !== null ? new IssueNumber(linkedIssueNumber) : null,
    headBranch: new BranchName(headBranch),
    baseBranch: DEV,
    title: new TextVo(`PR #${prNum}`),
    body: new BodyVo(linkedIssueNumber ? `Closes #${linkedIssueNumber}` : ""),
    labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
  };
}

function withOutputFile<T>(
  fn: (
    outputPath: string,
    readOutputs: () => Record<string, string>,
  ) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "router-out-"));
  const outputPath = join(dir, "github-output.txt");
  writeFileSync(outputPath, "", "utf8");
  return fn(outputPath, () =>
    parseGithubOutput(readFileSync(outputPath, "utf8")),
  ).finally(() => rmSync(dir, { recursive: true, force: true }));
}

describe("WorkflowRouter routing & ActionOutputPresenter relaying (#733)", () => {
  it("WORKFLOW_STAGES に resolve-lock と advance-parent を含む", () => {
    const stages = WORKFLOW_STAGES as readonly string[];
    assert.ok(stages.includes("resolve-lock"));
    assert.ok(stages.includes("advance-parent"));
  });

  it("resolve-lock をルーティングし outcome と lock-key を ActionOutputPresenter で出力する", async () => {
    await withOutputFile(async (outputPath, readOutputs) => {
      const env: NodeJS.ProcessEnv = {
        GITHUB_OUTPUT: outputPath,
        STAGE_TARGET_STAGE: "review-gate",
        STAGE_EVENT_NAME: "pull_request",
        STAGE_EVENT_ACTION: "opened",
      };
      const c = createContainer(env);
      const received: { stage: string; event: string }[] = [];
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue(
        createMockWorkflowContextLoader({
          resolveAcceptance: async (i: {
            stage: string;
            event: TransitionEventVo;
          }) => {
            received.push({ stage: i.stage, event: i.event.getValue() });
            return {
              lockKey: new TextVo(
                "toheros-mamepon-developers/toheros-issue-733",
              ),
              outcome: new TransitionEvaluationOutcomeVo("accepted"),
            };
          },
          persistEvaluateGateContextBundle: async () => {},
        }),
      );

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("resolve-lock");
      assert.equal(res.success, true);
      assert.deepEqual(received, [
        { stage: "review-gate", event: "pull_request.opened" },
      ]);
      assert.deepEqual(readOutputs(), {
        outcome: "accepted",
        "lock-key": "toheros-mamepon-developers/toheros-issue-733",
      });
    });
  });

  it("advance-parent をルーティングし AdvanceParentProjectHandler の action を outcome として出力する", async () => {
    await withOutputFile(async (outputPath, readOutputs) => {
      const env: NodeJS.ProcessEnv = {
        GITHUB_OUTPUT: outputPath,
        STAGE_PARENT_ISSUE_NUMBER: "459",
      };
      const c = createContainer(env);
      const loadedContexts: unknown[] = [];
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue({
        loadAdvanceParentContext: async () =>
          ({ parentId: 459 }) as unknown as AdvanceParentProjectContextDto,
      } as unknown as IWorkflowContextLoader);
      c.rebind<IAdvanceParentProjectHandler>(
        DI_TYPES.AdvanceParentProjectHandler,
      ).toConstantValue({
        handle: async (ctx) => {
          loadedContexts.push(ctx);
          return ok(ErrorCode.Success, {
            action: AdvanceParentProjectActionVo.OpenedIntegrationPr,
            integrationPrNumber: new PullRequestNumber(750),
          });
        },
      });

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("advance-parent");
      assert.equal(res.success, true);
      assert.deepEqual(loadedContexts, [{ parentId: 459 }]);
      assert.deepEqual(readOutputs(), {
        outcome: "opened_integration_pr",
      });
    });
  });

  it("*-prepare (implement / revise-pr / promote-release) から outcome と単一ロック形式の lock-key を出力する", async () => {
    // 1. implement-prepare -> toheros-<repo>-issue-<N>
    await withOutputFile(async (outputPath, readOutputs) => {
      const c = createContainer({ GITHUB_OUTPUT: outputPath });
      const config = c
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue(
        createMockWorkflowContextLoader({
          loadImplementContext: async () =>
            createImplementContext({
              issue: makeIssue(728),
              config,
              defaultBranch: DEV,
            }),
          persistDirectApplyBundle: () => {},
        }),
      );
      c.rebind<IImplementHandler>(DI_TYPES.ImplementHandler).toConstantValue(
        createMockImplementHandler({
          prepare: async () =>
            ok(ErrorCode.Success, {
              outcome: ImplementPrepareOutcomeVo.Ready,
              lockKey: new TextVo("implement:mamepon-developers/toheros#728"),
            } as never),
        }),
      );

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("implement-prepare");
      assert.equal(res.success, true);
      assert.deepEqual(readOutputs(), {
        outcome: "ready",
        "lock-key": "toheros-mamepon-developers/toheros-issue-728",
      });
    });

    // 2. revise-pr-prepare (linked Issue あり) -> 同一の toheros-<repo>-issue-<N>
    await withOutputFile(async (outputPath, readOutputs) => {
      const c = createContainer({ GITHUB_OUTPUT: outputPath });
      const config = c
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue(
        createMockWorkflowContextLoader({
          loadRevisePrContext: async () =>
            createRevisePrReloadableContext({
              pullRequest: makePr(742, "feature/issue-728", 728),
              prState: ItemStateVo.Open,
              linkedIssue: makeIssue(728),
              config,
              reviews: [],
              inlineComments: [],
            }),
          persistDirectApplyBundle: () => {},
        }),
      );
      c.rebind<IRevisePrHandler>(DI_TYPES.RevisePrHandler).toConstantValue(
        createMockRevisePrHandler({
          prepare: async () =>
            ok(ErrorCode.Success, {
              outcome: RevisePrPrepareOutcomeVo.Ready,
              lockKey: new TextVo("revise-pr:mamepon-developers/toheros#742"),
            } as never),
        }),
      );

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("revise-pr-prepare");
      assert.equal(res.success, true);
      assert.deepEqual(readOutputs(), {
        outcome: "ready",
        "lock-key": "toheros-mamepon-developers/toheros-issue-728",
      });
    });

    // 3. promote-release-prepare (Issue 未紐付け PR) -> toheros-<repo>-pr-<M> フォールバック
    await withOutputFile(async (outputPath, readOutputs) => {
      const c = createContainer({ GITHUB_OUTPUT: outputPath });
      const config = c
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue(
        createMockWorkflowContextLoader({
          loadPromoteReleaseContext: async () =>
            createPromoteReleaseContext({
              pullRequest: makePr(800, "release/manual-candidate", null),
              prState: ItemStateVo.Open,
              linkedIssue: null,
              config,
              defaultBranch: DEV,
            }),
          persistDirectApplyBundle: () => {},
        }),
      );
      c.rebind<IPromoteReleaseHandler>(
        DI_TYPES.PromoteReleaseHandler,
      ).toConstantValue(
        createMockPromoteReleaseHandler({
          prepare: async () =>
            ok(ErrorCode.Success, {
              outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
              lockKey: new TextVo(
                "promote-release:mamepon-developers/toheros#800",
              ),
            } as never),
        }),
      );

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("promote-release-prepare");
      assert.equal(res.success, true);
      assert.deepEqual(readOutputs(), {
        outcome: "ready_direct",
        "lock-key": "toheros-mamepon-developers/toheros-pr-800",
      });
    });
  });

  it("*-prepare は未信頼ユーザーのレビュー起動時に skipped_untrusted を出力して正常終了する", async () => {
    for (const stage of [
      "revise-pr-prepare",
      "promote-release-prepare",
    ] as const) {
      await withOutputFile(async (outputPath, readOutputs) => {
        const c = createContainer({ GITHUB_OUTPUT: outputPath });
        c.rebind<IWorkflowContextLoader>(
          DI_TYPES.WorkflowContextLoader,
        ).toConstantValue({
          loadRevisePrContext: async () => {
            throw new Error(
              'Ignored review by untrusted author "outsider" (permission is below write).',
            );
          },
          loadPromoteReleaseContext: async () => {
            throw new Error(
              'Ignored review by untrusted author "outsider" (permission is below write).',
            );
          },
        } as unknown as IWorkflowContextLoader);

        const res = await c
          .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
          .run(stage);
        assert.equal(res.success, true);
        assert.deepEqual(readOutputs(), { outcome: "skipped_untrusted" });
      });
    }
  });

  it("sync-kanban / *-apply / auto-merge-gate3 から親 Project の parent-issue-number を出力し、親なし・未マージ時は出力しない", async () => {
    // 1. sync-kanban: 子 Issue が Release 到達 -> parent-issue-number=459
    await withOutputFile(async (outputPath, readOutputs) => {
      const c = createContainer({ GITHUB_OUTPUT: outputPath });
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue({
        loadSyncKanbanContext: async () => ({}) as never,
      } as unknown as IWorkflowContextLoader);
      c.rebind<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler).toConstantValue({
        handle: async () =>
          ok(ErrorCode.Success, {
            synced: new FlagVo(true),
            status: KanbanStatus.Release,
            advancedParent: new FlagVo(false),
            parentIssueNumber: new IssueNumber(459),
          }),
      });

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("sync-kanban");
      assert.equal(res.success, true);
      assert.deepEqual(readOutputs(), { "parent-issue-number": "459" });
    });

    // 2. promote-release-apply: インプロセス親統合を抑止し、子 #730 ではなく親 #459 を出力する
    await withOutputFile(async (outputPath, readOutputs) => {
      const c = createContainer({ GITHUB_OUTPUT: outputPath });
      const config = c
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      let inProcessAdvanceCalled = false;
      c.rebind<IAdvanceParentProjectHandler>(
        DI_TYPES.AdvanceParentProjectHandler,
      ).toConstantValue({
        handle: async () => {
          inProcessAdvanceCalled = true;
          throw new Error("must not run in-process");
        },
      });
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue({
        loadPromoteReleaseApplyInput: async () => ({
          context: {
            pullRequest: makePr(744, "feature/issue-730", 730),
            prState: ItemStateVo.Open,
            linkedIssue: makeIssue(730, ["AI", "status:inreview"]),
            config,
            defaultBranch: DEV,
            loadParentAdvanceContext: async () =>
              ({
                repository: REPO,
                config,
                defaultBranch: DEV,
                hierarchy: {
                  parent: makeIssue(459, ["AI", "status:taskgroup"]),
                  subIssues: [],
                  integrationBranch: new BranchName("feature/base-issue-459"),
                },
              }) as AdvanceParentProjectContextDto,
          },
          prepared: {
            outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
          },
          patch: null,
        }),
      } as unknown as IWorkflowContextLoader);
      c.rebind<IPromoteReleaseHandler>(
        DI_TYPES.PromoteReleaseHandler,
      ).toConstantValue({
        apply: async (ctx: Parameters<IPromoteReleaseHandler["apply"]>[0]) => {
          assert.equal(
            "loadParentAdvanceContext" in ctx &&
              ctx.loadParentAdvanceContext !== undefined,
            false,
          );
          assert.equal(ctx.parentAdvanceContext, null);
          return ok(ErrorCode.Success, {
            outcome: PromoteReleaseOutcomeVo.Merged,
            rebased: new FlagVo(false),
            explicitlyClosedIssue: new FlagVo(false),
            advancedParent: new FlagVo(false),
            parentIssueNumber: new IssueNumber(730),
          });
        },
      } as unknown as IPromoteReleaseHandler);

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("promote-release-apply");
      assert.equal(res.success, true);
      assert.equal(inProcessAdvanceCalled, false);
      assert.deepEqual(readOutputs(), {
        outcome: "merged",
        "parent-issue-number": "459",
      });
    });

    // 3. auto-merge-gate3: 単体 Issue（親なし）や held の場合は parent-issue-number を出力しない
    await withOutputFile(async (outputPath, readOutputs) => {
      const c = createContainer({ GITHUB_OUTPUT: outputPath });
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue({
        rejectUntrustedLabelTrigger: async () => null,
        loadAutoMergeGate3Context: async () =>
          ({
            loadParentAdvanceContext: async () => null,
          }) as never,
      } as unknown as IWorkflowContextLoader);
      c.rebind<IAutoMergeGate3Handler>(
        DI_TYPES.AutoMergeGate3Handler,
      ).toConstantValue({
        handle: async () =>
          ok(ErrorCode.Success, {
            outcome: AutoMergeGate3OutcomeVo.Merged,
            reasonCode: Gate3ReasonCodeVo.Ok,
            release: {
              outcome: PromoteReleaseOutcomeVo.Merged,
              rebased: new FlagVo(false),
              explicitlyClosedIssue: new FlagVo(true),
              advancedParent: new FlagVo(false),
              parentIssueNumber: new IssueNumber(703),
            },
          }),
      });

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("auto-merge-gate3");
      assert.equal(res.success, true);
      assert.deepEqual(readOutputs(), { outcome: "merged" });
    });

    // 4. auto-merge-gate3: 子 Issue がマージされた場合は親 #459 を出力する
    await withOutputFile(async (outputPath, readOutputs) => {
      const c = createContainer({ GITHUB_OUTPUT: outputPath });
      const config = c
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({});
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue({
        rejectUntrustedLabelTrigger: async () => null,
        loadAutoMergeGate3Context: async () =>
          ({
            loadParentAdvanceContext: async () =>
              ({
                repository: REPO,
                config,
                defaultBranch: DEV,
                hierarchy: {
                  parent: makeIssue(459, ["AI", "status:taskgroup"]),
                  subIssues: [],
                  integrationBranch: new BranchName("feature/base-issue-459"),
                },
              }) as AdvanceParentProjectContextDto,
          }) as never,
      } as unknown as IWorkflowContextLoader);
      c.rebind<IAutoMergeGate3Handler>(
        DI_TYPES.AutoMergeGate3Handler,
      ).toConstantValue({
        handle: async () =>
          ok(ErrorCode.Success, {
            outcome: AutoMergeGate3OutcomeVo.Merged,
            reasonCode: Gate3ReasonCodeVo.Ok,
          }),
      });

      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("auto-merge-gate3");
      assert.equal(res.success, true);
      assert.deepEqual(readOutputs(), {
        outcome: "merged",
        "parent-issue-number": "459",
      });
    });

    // 5. implement-apply / revise-pr-apply / deploy-and-discover は未使用の parent-issue-number を出力しない (#904)
    for (const [stage, expectedOutcome, setup] of [
      [
        "implement-apply",
        "implemented",
        (c: ReturnType<typeof createContainer>) => {
          c.rebind<IWorkflowContextLoader>(
            DI_TYPES.WorkflowContextLoader,
          ).toConstantValue({
            loadImplementApplyInput: async () => ({
              context: {},
              prepared: { outcome: ImplementPrepareOutcomeVo.Ready },
              thought: {},
            }),
          } as unknown as IWorkflowContextLoader);
          c.rebind<IImplementHandler>(
            DI_TYPES.ImplementHandler,
          ).toConstantValue({
            apply: async () =>
              ok(ErrorCode.Success, {
                outcome: ImplementOutcomeVo.Implemented,
                parentIssueNumber: new IssueNumber(459),
              } as never),
          } as unknown as IImplementHandler);
        },
      ],
      [
        "revise-pr-apply",
        "revised",
        (c: ReturnType<typeof createContainer>) => {
          c.rebind<IWorkflowContextLoader>(
            DI_TYPES.WorkflowContextLoader,
          ).toConstantValue({
            loadRevisePrApplyInput: async () => ({
              context: {},
              prepared: { outcome: RevisePrPrepareOutcomeVo.Ready },
              patch: {},
            }),
          } as unknown as IWorkflowContextLoader);
          c.rebind<IRevisePrHandler>(DI_TYPES.RevisePrHandler).toConstantValue({
            apply: async () =>
              ok(ErrorCode.Success, {
                outcome: RevisePrOutcomeVo.Revised,
                iteration: new CountVo(1),
                commitSha: null,
                parentIssueNumber: new IssueNumber(459),
              } as never),
          } as unknown as IRevisePrHandler);
        },
      ],
      [
        "deploy-and-discover",
        undefined,
        (c: ReturnType<typeof createContainer>) => {
          c.rebind<IWorkflowContextLoader>(
            DI_TYPES.WorkflowContextLoader,
          ).toConstantValue({
            loadDeployAndDiscoverContext: async () => ({}) as never,
          } as unknown as IWorkflowContextLoader);
          c.rebind(DI_TYPES.DeployAndDiscoverHandler).toConstantValue({
            handle: async () =>
              ok(ErrorCode.Success, {
                releasedIssueNumbers: [],
                advancedParentCount: new CountVo(0),
                skippedStaleIssueNumbers: [],
                discoveredIssueNumber: null,
              }),
          });
        },
      ],
    ] as const) {
      await withOutputFile(async (outputPath, readOutputs) => {
        const c = createContainer({ GITHUB_OUTPUT: outputPath });
        setup(c);
        const res = await c
          .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
          .run(stage);
        assert.equal(res.success, true);
        assert.equal(readOutputs().outcome, expectedOutcome);
        assert.equal(readOutputs()["parent-issue-number"], undefined);
      });
    }
  });

  it("Think をスキップした ready_direct / escalated_wait 経路で prepare 成果物から apply へ直行できる", async () => {
    const dir = mkdtempSync(join(tmpdir(), "direct-apply-"));
    try {
      const approvedSha = "a".repeat(40);
      const prepOut = join(dir, "prep-out.txt");
      const applyOut = join(dir, "apply-out.txt");
      writeFileSync(prepOut, "", "utf8");
      writeFileSync(applyOut, "", "utf8");

      let mergedWithSha: string | null = null;
      const makePromoteContainer = (outputFile: string, extraEnv = {}) => {
        const env: NodeJS.ProcessEnv = {
          STAGE_PR_NUMBER: "744",
          STAGE_ARTIFACT_DIR: dir,
          GITHUB_OUTPUT: outputFile,
          ...extraEnv,
        };
        const c = createContainer(env);
        c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
          createMockClientRunContext({
            repository: () => REPO,
            runUrl: () => new TextVo("https://e.test/runs/1"),
            outputFilePath: () => new TextVo(outputFile),
            readEventPayload: () => null,
            resolveDefaultBranch: async () => DEV,
          }),
        );
        c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
          new ShellExecutor({ runFn: () => {}, captureFn: () => "{}" }),
        );
        c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
          getIssue: async (_r: unknown, num: IssueNumber) => ({
            issueNumber: num,
            nodeId: new TextVo(`I_${num.getValue()}`),
            state: ItemStateVo.Open,
            title: new TextVo(`Issue ${num.getValue()}`),
            body: new BodyVo(""),
            labels: [
              new LabelName("AI"),
              new LabelName(
                num.getValue() === 459 ? "status:taskgroup" : "status:inreview",
              ),
            ],
            hasParent: new FlagVo(num.getValue() !== 459),
            subIssueCount: new CountVo(0),
          }),
          listComments: async () => [],
          listEvents: async () => [],
          getHierarchy: async () => ({
            parent: {
              issueNumber: new IssueNumber(459),
              nodeId: new TextVo("I_459"),
              state: ItemStateVo.Open,
              title: new TextVo("Parent Project"),
              body: new BodyVo(""),
              labels: [new LabelName("AI"), new LabelName("status:taskgroup")],
            },
            subIssues: [],
            parentSubIssues: [],
          }),
          getCollaboratorPermission: async () => CollaboratorPermissionVo.Write,
        } as unknown as IClientIssueApi);
        c.rebind<IClientPullRequestApi>(
          DI_TYPES.ClientPullRequestApi,
        ).toConstantValue({
          get: async (_r: unknown, prNumber: PullRequestNumber) => ({
            pullRequestNumber: prNumber,
            state: ItemStateVo.Open,
            title: new TextVo("feat: #730"),
            body: new BodyVo("Closes #730"),
            headBranch: new BranchName("feature/issue-730"),
            baseBranch: new BranchName("feature/base-issue-459"),
            headSha: CommitSha.of(approvedSha),
            labels: [
              new LabelName("AI"),
              new LabelName("auto-release:eligible"),
            ],
            mergeable: new FlagVo(true),
            mergeableState: PullRequestMergeableStateVo.Clean,
          }),
          listReviews: async () => [
            {
              id: new CountVo(1),
              state: PullRequestReviewStateVo.Approved,
              body: new BodyVo(""),
              submittedAt: null,
              htmlUrl: null,
              authorAssociation: null,
              user: ClientActorVo.fromPlain({
                login: "reviewer",
                type: "User",
              }),
              commitId: CommitSha.of(approvedSha),
            },
          ],
          getCollaboratorPermission: async () => CollaboratorPermissionVo.Write,
          branchExists: async () => new FlagVo(true),
          findOpenByHead: async () => null,
        } as unknown as IClientPullRequestApi);
        c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
          createMockKanbanPresenter({
            ensureLabel: async () => {},
            syncIssueLabels: async () => {},
          }),
        );
        c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
          createMockIssuePresenter({
            postComment: async () => {},
            postWaitComment: async () => {},
            closeIssue: async () => {},
          }),
        );
        c.rebind<IPullRequestPresenter>(
          DI_TYPES.PullRequestPresenter,
        ).toConstantValue(
          createMockPullRequestPresenter({
            squashMerge: async (
              _r: unknown,
              _p: unknown,
              _t: unknown,
              sha?: CommitSha,
            ) => {
              mergedWithSha = sha?.getValue() ?? null;
            },
            setAutoReleaseGateLabel: async () => {},
          }),
        );
        return { c, env };
      };

      const prep = makePromoteContainer(prepOut);
      const prepRes = await runWorkflowStage("promote-release-prepare", {
        container: prep.c,
        env: prep.env,
      });
      assert.equal(prepRes.success, true);
      assert.deepEqual(parseGithubOutput(readFileSync(prepOut, "utf8")), {
        outcome: "ready_direct",
        "lock-key": "toheros-mamepon-developers/toheros-issue-730",
      });
      assert.equal(mergedWithSha, null);

      const apply = makePromoteContainer(applyOut, {
        STAGE_THINK_JOB_RESULT: "skipped",
      });
      const applyRes = await runWorkflowStage("promote-release-apply", {
        container: apply.c,
        env: apply.env,
      });
      assert.equal(applyRes.success, true);
      assert.equal(mergedWithSha, approvedSha);
      assert.deepEqual(parseGithubOutput(readFileSync(applyOut, "utf8")), {
        outcome: "merged",
        "parent-issue-number": "459",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe(".github/actions/run-stage/action.yml outputs & deterministic stages (#733)", () => {
  const actionPath = join(
    REPO_ROOT,
    ".github",
    "actions",
    "run-stage",
    "action.yml",
  );
  const parsed = parseWorkflowYaml(
    readFileSync(actionPath, "utf8"),
  ) as YamlObject;

  it("outputs に outcome・lock-key・parent-issue-number（および Cross-Repo 親連携用出力）を公開する", () => {
    const outputs = (parsed.outputs ?? {}) as YamlObject;
    const expectedKeys = [
      "cross-parent-issue-number",
      "cross-parent-repository",
      "lock-key",
      "outcome",
      "parent-issue-number",
      "parent-repository",
    ];
    assert.deepEqual(Object.keys(outputs).sort(), expectedKeys);
    for (const key of expectedKeys) {
      const val = String((outputs[key] as YamlObject | undefined)?.value ?? "");
      assert.match(
        val,
        new RegExp(`steps\\.run-deterministic\\.outputs\\.${key}`),
      );
    }
  });

  it("resolve-lock と advance-parent を run-deterministic で実行し Anthropic 環境変数を渡さない", () => {
    for (const stage of ["resolve-lock", "advance-parent"] as const) {
      const expanded = expandLocalCompositeSteps(
        {
          steps: [
            {
              uses: "./.toheros/.github/actions/run-stage",
              with: {
                stage,
                "parent-issue-number": "459",
                "target-stage": "review-gate",
              },
            },
          ],
        },
        REPO_ROOT,
      );
      assert.equal(expanded.steps?.length, 1, stage);
      const step = expanded.steps?.[0];
      assert.equal(step?.id, "run-deterministic", stage);
      assert.equal(step?.env?.STAGE_NAME, stage);
      assert.doesNotMatch(
        JSON.stringify(step?.env ?? {}),
        /ANTHROPIC_|AI_LOOP_CLAUDE_CLI_PREFIX/,
      );
    }
  });
});

describe("WorkflowRouter evaluate-gate-think / evaluate-gate-apply 3-stage pipeline (#892)", () => {
  const HEAD_SHA = "c".repeat(40);
  const STALE_SHA = "d".repeat(40);

  it("WORKFLOW_STAGES に evaluate-gate-think / evaluate-gate-apply を含み、廃止済みの evaluate-gate は含まない", () => {
    const stages = WORKFLOW_STAGES as readonly string[];
    assert.equal(stages.includes("evaluate-gate"), false);
    assert.ok(stages.includes("evaluate-gate-think"));
    assert.ok(stages.includes("evaluate-gate-apply"));
  });

  it("resolve-lock -> evaluate-gate-think -> evaluate-gate-apply で PR 番号・head SHA 束縛付き artifact を受け渡し、SHA 不一致や Think 失敗時は Apply で書き込まない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "eval-gate-3job-"));
    try {
      let liveHeadSha = HEAD_SHA;
      let failQualityGate = false;
      const writes: string[] = [];
      const gateLabels: boolean[] = [];
      let applyShellCalls = 0;

      const buildGateContainer = (
        kind: "resolve-lock" | "think" | "apply",
        outputFile: string,
        extraEnv: NodeJS.ProcessEnv = {},
      ) => {
        const env: NodeJS.ProcessEnv = {
          STAGE_PR_NUMBER: "910",
          STAGE_ARTIFACT_DIR: dir,
          STAGE_TARGET_STAGE: "review-gate",
          STAGE_EVENT_NAME: "pull_request",
          STAGE_EVENT_ACTION: "opened",
          GITHUB_OUTPUT: outputFile,
          ...extraEnv,
        };
        const c =
          kind === "think"
            ? buildThinkContainer(env)
            : kind === "apply"
              ? buildApplyContainer(env)
              : createContainer(env);
        c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
          createMockClientRunContext({
            repository: () => REPO,
            runUrl: () => new TextVo("https://e.test/runs/892"),
            outputFilePath: () => new TextVo(outputFile),
            readEventPayload: () => ({
              action: null,
              label: null,
              sender: ClientActorVo.fromPlain({ login: "dev", type: "User" }),
              issue: null,
              pullRequest: null,
              defaultBranch: DEV,
              headCommitMessage: null,
              review: null,
            }),
            resolveDefaultBranch: async () => DEV,
          }),
        );
        c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
          new ShellExecutor({
            runFn: (cmd) => {
              if (kind === "apply") applyShellCalls += 1;
              if (
                kind === "think" &&
                failQualityGate &&
                !cmd.startsWith("git ")
              ) {
                throw new Error("lint check failed");
              }
            },
            captureFn: (cmd) => {
              if (kind === "apply") applyShellCalls += 1;
              if (cmd.includes("git show")) {
                return JSON.stringify({
                  commands: { lint: "pnpm lint:check" },
                });
              }
              if (cmd.includes("refs/remotes/origin/")) return HEAD_SHA;
              if (cmd.includes("--numstat")) return "3\t1\tsrc/sample.ts";
              return "";
            },
          }),
        );
        if (kind === "think") {
          c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue(
            createMockClientIssueApi(),
          );
          c.rebind<IClientPullRequestApi>(
            DI_TYPES.ClientPullRequestApi,
          ).toConstantValue(createMockClientPullRequestApi());
        } else {
          c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue(
            createMockClientIssueApi({
              getIssue: async (_r: unknown, num: IssueNumber) => ({
                issueNumber: num,
                nodeId: new TextVo("I_892"),
                state: ItemStateVo.Open,
                title: new TextVo("Issue #892"),
                body: new BodyVo("- [ ] AC"),
                labels: [
                  new LabelName("AI"),
                  new LabelName("status:inreview"),
                  new LabelName("impact:low"),
                  new LabelName("severity:low"),
                ],
              }),
              listComments: async () => [],
              getCollaboratorPermission: async () =>
                CollaboratorPermissionVo.Write,
            }),
          );
          c.rebind<IClientPullRequestApi>(
            DI_TYPES.ClientPullRequestApi,
          ).toConstantValue(
            createMockClientPullRequestApi({
              get: async (_r: unknown, prNumber: PullRequestNumber) => ({
                pullRequestNumber: prNumber,
                state: ItemStateVo.Open,
                title: new TextVo("feat: #892"),
                body: new BodyVo("Closes #892"),
                headBranch: new BranchName("feature/issue-892"),
                headSha: CommitSha.of(liveHeadSha),
                baseBranch: DEV,
                labels: [new LabelName("AI")],
                mergeable: new FlagVo(true),
                mergeableState: PullRequestMergeableStateVo.Clean,
              }),
            }),
          );
        }
        c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runJson: async <T>() => {
            if (kind === "apply") {
              throw new Error("Apply must never invoke Claude");
            }
            return {
              impact: "Low",
              severity: "Low",
              spec_aligned: true,
              reason: "ok",
            } as T;
          },
          runAgent: async () => {},
        });
        c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
          createMockKanbanPresenter({
            syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
              writes.push(`kanban:${req.status?.getValue() ?? ""}`);
            },
          }),
        );
        c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
          createMockIssuePresenter({
            renderReviewGateComment: () => "Gate OK",
            postComment: async () => {
              writes.push("comment");
            },
            postWaitComment: async () => {
              writes.push("removeAi", "comment");
            },
            removeAiLabel: async () => {
              writes.push("removeAi");
            },
          }),
        );
        c.rebind<IPullRequestPresenter>(
          DI_TYPES.PullRequestPresenter,
        ).toConstantValue(
          createMockPullRequestPresenter({
            setAutoReleaseGateLabel: async (
              _r: unknown,
              _p: unknown,
              eligible: boolean,
            ) => {
              writes.push(`gateLabel:${String(eligible)}`);
              gateLabels.push(eligible);
            },
          }),
        );
        return { c, env };
      };

      const lockOut = join(dir, "lock-out.txt");
      const thinkOut = join(dir, "think-out.txt");
      const applyOut = join(dir, "apply-out.txt");
      writeFileSync(lockOut, "", "utf8");
      writeFileSync(thinkOut, "", "utf8");
      writeFileSync(applyOut, "", "utf8");

      const lock = buildGateContainer("resolve-lock", lockOut);
      const lockRes = await runWorkflowStage("resolve-lock", {
        container: lock.c,
        env: lock.env,
      });
      assert.equal(lockRes.success, true);
      assert.equal(
        parseGithubOutput(readFileSync(lockOut, "utf8"))["lock-key"],
        "toheros-mamepon-developers/toheros-issue-892",
      );

      const emptyWrites: string[] = [];
      const think = buildGateContainer("think", thinkOut);
      const thinkRes = await runWorkflowStage("evaluate-gate-think", {
        container: think.c,
        env: think.env,
      });
      assert.equal(thinkRes.success, true);
      assert.deepEqual(writes, emptyWrites);
      const paths = resolveEvaluateGateArtifactPaths(dir);
      const thinkJson = JSON.parse(
        readFileSync(paths.thinkResultPath, "utf8"),
      ) as Record<string, unknown>;
      assert.equal(thinkJson.prNumber, 910);
      assert.equal(thinkJson.headSha, HEAD_SHA);
      assert.equal(thinkJson.verdict, "approve");

      const apply = buildGateContainer("apply", applyOut, {
        STAGE_THINK_JOB_RESULT: "success",
      });
      const applyRes = await runWorkflowStage("evaluate-gate-apply", {
        container: apply.c,
        env: apply.env,
      });
      assert.equal(applyRes.success, true);
      assert.equal(applyShellCalls, 0);
      assert.deepEqual(gateLabels, [true]);
      assert.deepEqual(parseGithubOutput(readFileSync(applyOut, "utf8")), {
        outcome: "evaluated",
      });

      writes.length = 0;
      liveHeadSha = STALE_SHA;
      writeFileSync(applyOut, "", "utf8");
      const staleApply = buildGateContainer("apply", applyOut, {
        STAGE_THINK_JOB_RESULT: "success",
      });
      const staleRes = await runWorkflowStage("evaluate-gate-apply", {
        container: staleApply.c,
        env: staleApply.env,
      });
      assert.equal(staleRes.success, true);
      assert.deepEqual(writes, emptyWrites);
      assert.deepEqual(parseGithubOutput(readFileSync(applyOut, "utf8")), {
        outcome: "skipped_stale_state",
      });

      liveHeadSha = HEAD_SHA;
      writeFileSync(applyOut, "", "utf8");
      const failedJobApply = buildGateContainer("apply", applyOut, {
        STAGE_THINK_JOB_RESULT: "failure",
      });
      const failedJobRes = await runWorkflowStage("evaluate-gate-apply", {
        container: failedJobApply.c,
        env: failedJobApply.env,
      });
      assert.equal(failedJobRes.success, true);
      assert.deepEqual(writes, emptyWrites);
      assert.deepEqual(parseGithubOutput(readFileSync(applyOut, "utf8")), {
        outcome: "skipped_stale_state",
      });

      failQualityGate = true;
      const failThink = buildGateContainer("think", thinkOut);
      const failThinkRes = await runWorkflowStage("evaluate-gate-think", {
        container: failThink.c,
        env: failThink.env,
      });
      assert.equal(failThinkRes.success, true);
      assert.deepEqual(writes, emptyWrites);

      const failApply = buildGateContainer("apply", applyOut, {
        STAGE_THINK_JOB_RESULT: "success",
      });
      const failApplyRes = await runWorkflowStage("evaluate-gate-apply", {
        container: failApply.c,
        env: failApply.env,
        exitFn: () => {},
        logError: () => {},
      });
      assert.equal(failApplyRes.success, false);
      assert.equal(applyShellCalls, 0);
      assert.ok(writes.includes(`kanban:${KanbanStatus.Wait.getValue()}`));
      assert.ok(writes.includes("removeAi"));
      assert.ok(writes.includes("comment"));
      assert.ok(writes.includes("gateLabel:false"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
