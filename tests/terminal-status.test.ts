import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PROJECT_SYNCED_MARKER } from "../core/entities/constants/index.ts";
import type {
  AdvanceParentProjectContextDto,
  ClientIssueDto,
  IssueContextDto,
} from "../core/entities/dto/index.ts";
import { Logger, ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import { PromoteReleaseEffects } from "../src/handler/implement/PromoteReleaseEffects.ts";
import { PromoteReleaseSupport } from "../src/handler/implement/PromoteReleaseSupport.ts";
import type { IBranchLogic } from "../src/logic/interfaces/IBranchLogic.ts";
import type { IBranchNamingLogic } from "../src/logic/interfaces/IBranchNamingLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IDiscoveryLogic } from "../src/logic/interfaces/IDiscoveryLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IParentAggregationLogic } from "../src/logic/interfaces/IParentAggregationLogic.ts";
import type { IReleasePromotionLogic } from "../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IStateTransitionLogic } from "../src/logic/interfaces/IStateTransitionLogic.ts";
import type { ISyncLogic } from "../src/logic/interfaces/ISyncLogic.ts";
import type { IVersionLogic } from "../src/logic/interfaces/IVersionLogic.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import { SyncKanbanContextLoader } from "../src/router/implement/stages/SyncKanbanContextLoader.ts";
import * as mocks from "./helpers/mocks.ts";

const PARENT_REPO = new vo.RepositorySlug("org/parent"),
  CHILD_REPO = new vo.RepositorySlug("org/child"),
  SYNC_BODY = `goal\n\n${PROJECT_SYNCED_MARKER}\n<!-- ai-sync-child: org/child#3 -->`;

const container = createContainer(),
  kanban = container.get<IKanbanLogic>(DI_TYPES.KanbanLogic),
  aggregation = container.get<IParentAggregationLogic>(
    DI_TYPES.ParentAggregationLogic,
  ),
  transitions = container.get<IStateTransitionLogic>(
    DI_TYPES.StateTransitionLogic,
  );

const labels = (...names: string[]) => names.map((n) => new vo.LabelName(n));

function issue(
  repository: vo.RepositorySlug,
  n: number,
  status: vo.KanbanStatus,
  body = "goal",
  state = vo.ItemStateVo.Open,
): IssueContextDto {
  return {
    repository,
    issueNumber: new vo.IssueNumber(n),
    state,
    title: new vo.TextVo(`t${n}`),
    body: new vo.BodyVo(body),
    labels: labels(`status:${status.getValue()}`),
    status,
    impact: null,
    severity: null,
  };
}

function runAdvance(
  parent: IssueContextDto,
  subIssues: IssueContextDto[],
  integrationBranch: string | null = null,
) {
  const calls: string[] = [],
    real = container.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
    handler = new AdvanceParentProjectHandler(
      aggregation,
      container.get<ISyncLogic>(DI_TYPES.SyncLogic),
      container.get<IBranchNamingLogic>(DI_TYPES.BranchNamingLogic),
      {
        renderProjectIntegrationPr: () => ({ title: "t", body: "b" }),
        createOrUpdatePullRequest: async () => {
          calls.push("createPr");
          throw new Error("Validation Failed: No commits between a and b");
        },
        listTags: async () => [],
        remoteBranchExists: async () => true,
      } as unknown as IPullRequestPresenter,
      Object.assign(Object.create(real), {
        updateIssueBody: async () => {},
        closeIssue: async () => void calls.push("close"),
        postComment: async () => void calls.push("comment"),
      }) as IIssuePresenter,
      container.get<IVersionLogic>(DI_TYPES.VersionLogic),
      transitions,
      {
        syncIssueLabels: async (r: { status: vo.KanbanStatus }) =>
          void calls.push(`status:${r.status.getValue()}`),
      } as unknown as IKanbanPresenter,
    ),
    ctx: AdvanceParentProjectContextDto = {
      repository: PARENT_REPO,
      defaultBranch: new vo.BranchName("main"),
      config: container
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({}),
      hierarchy: {
        parent,
        subIssues,
        integrationBranch: integrationBranch
          ? new vo.BranchName(integrationBranch)
          : null,
      },
    };
  return handler.handle(ctx).then((res) => ({ res, calls }));
}

const closeStatus = (
  currentLabels: string[],
  extra: Partial<Parameters<IKanbanLogic["resolveKanbanSyncIntent"]>[0]> = {},
): string | undefined =>
  kanban
    .resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: labels(...currentLabels),
      ...extra,
    })
    .status?.getValue();

describe("親子関係の種類に応じた完了ステータス", () => {
  it("同一リポジトリに子を持つ ProjectGroup / TaskGroup は Done", async () => {
    for (const group of [
      vo.KanbanStatus.ProjectGroup,
      vo.KanbanStatus.TaskGroup,
    ]) {
      const { calls } = await runAdvance(
        issue(PARENT_REPO, 1, group),
        [
          issue(PARENT_REPO, 2, vo.KanbanStatus.Release),
          issue(PARENT_REPO, 3, vo.KanbanStatus.Done),
        ],
        "ai/project-1",
      );
      assert.deepEqual(calls, ["createPr", "status:done", "close"]);
    }
  });

  it("子が別リポジトリのみの ProjectGroup は、子が Release / Done 混在でも Release", async () => {
    const { calls } = await runAdvance(
      issue(PARENT_REPO, 1, vo.KanbanStatus.ProjectGroup),
      [
        issue(CHILD_REPO, 3, vo.KanbanStatus.Release),
        issue(CHILD_REPO, 4, vo.KanbanStatus.Done),
      ],
    );
    assert.deepEqual(calls, ["status:release", "close"]);
  });

  it("sync 親は全子クローズで Release になり、PR もコメントも作らない", async () => {
    const { calls } = await runAdvance(
      issue(PARENT_REPO, 1, vo.KanbanStatus.Sync, SYNC_BODY),
      [
        issue(
          CHILD_REPO,
          3,
          vo.KanbanStatus.Release,
          "goal",
          vo.ItemStateVo.Closed,
        ),
      ],
    );
    assert.deepEqual(calls, ["status:release", "close"]);
  });

  it("sync 親は未クローズの子があれば遷移もクローズもしない", async () => {
    const { calls } = await runAdvance(
      issue(PARENT_REPO, 1, vo.KanbanStatus.Sync, SYNC_BODY),
      [issue(CHILD_REPO, 3, vo.KanbanStatus.InReview)],
    );
    assert.deepEqual(calls, []);
  });

  it("Release でクローズ済みの sync 親は再実行しても何もしない", async () => {
    const { res, calls } = await runAdvance(
      issue(
        PARENT_REPO,
        1,
        vo.KanbanStatus.Release,
        SYNC_BODY,
        vo.ItemStateVo.Closed,
      ),
      [
        issue(
          CHILD_REPO,
          3,
          vo.KanbanStatus.Release,
          "goal",
          vo.ItemStateVo.Closed,
        ),
      ],
    );
    assert.equal(res.success && res.data?.action.getValue(), "not_ready");
    assert.deepEqual(calls, []);
  });

  it("sync 親の Release は Issue イベントから smoke test やリリース昇格を起動しない", () => {
    for (const stage of ["deploy-and-loop", "approve-release"])
      for (const event of ["issues.labeled", "issues.closed"])
        assert.equal(
          transitions
            .evaluateTransition({
              stage,
              event: new vo.TransitionEventVo(
                event as "issues.labeled" | "issues.closed",
              ),
              currentStatus: vo.KanbanStatus.Release,
              actorTrusted: true,
            })
            .outcome.getValue(),
          "skipped_unmatched",
        );
  });

  it("手動クローズ: sync 親は Sync / Wait / Release のいずれからでも Release", () => {
    assert.equal(closeStatus(["status:sync"]), "release");
    for (const status of ["status:wait", "status:release"])
      assert.equal(
        closeStatus([status], {
          subIssueCount: 2,
          issueBody: new vo.BodyVo(SYNC_BODY),
        }),
        "release",
      );
    assert.equal(
      closeStatus(["status:projectgroup"], {
        subIssueCount: 2,
        childrenOnlyInOtherRepositories: true,
      }),
      "release",
    );
  });

  it("手動クローズ: グループ親は Done、子 Issue と単体 Issue は Release", () => {
    // 同一リポジトリの子を持つ親（同期マーカーがあっても実際の子を優先する）
    assert.equal(
      closeStatus(["status:sync"], {
        subIssueCount: 1,
        childrenOnlyInOtherRepositories: false,
      }),
      "done",
    );
    // 親 Repo から同期され、子 Repo で TaskGroup に分割された Issue
    assert.equal(
      closeStatus(["status:taskgroup"], {
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 2,
        childrenOnlyInOtherRepositories: false,
      }),
      "done",
    );
    // 親 Repo から同期された子を持たない Issue、ProjectGroup / TaskGroup 配下の子、単体 Issue
    assert.equal(
      closeStatus(["status:inreview"], {
        hasParent: true,
        parentInDifferentRepository: true,
      }),
      "release",
    );
    assert.equal(
      closeStatus(["status:inreview"], { hasParent: true }),
      "release",
    );
    assert.equal(closeStatus(["status:inreview"]), "release");
  });

  it("すでに Done の Issue は Release に書き換えない", () => {
    assert.equal(
      closeStatus(["status:done"], {
        subIssueCount: 2,
        childrenOnlyInOtherRepositories: true,
        issueBody: new vo.BodyVo(SYNC_BODY),
      }),
      "done",
    );
    assert.equal(
      aggregation
        .resolveTerminalStatus({
          currentLabels: labels("status:done"),
          issueBody: new vo.BodyVo(SYNC_BODY),
        })
        .getValue(),
      "done",
    );
  });

  it("デプロイ検証後の終端判定でも sync 親は Release", () => {
    assert.equal(
      aggregation
        .resolveTerminalStatus({
          currentLabels: labels("status:release"),
          issueBody: new vo.BodyVo(SYNC_BODY),
        })
        .getValue(),
      "release",
    );
  });

  it("状態遷移表は sync 親と別リポジトリのみの親の Release 遷移を許可する", () => {
    for (const from of [vo.KanbanStatus.Sync, vo.KanbanStatus.ProjectGroup])
      assert.doesNotThrow(() =>
        transitions.assertValidTransition(
          "advance-parent",
          from,
          vo.KanbanStatus.Release,
        ),
      );
  });

  it("子 Repo の子 Issue が複数あり 1 件でも未完了なら、sync 親はクローズされず Release にも遷移しない", async () => {
    const syncMulti = `${SYNC_BODY}\n<!-- ai-sync-child: org/child#4 -->`,
      doneChild = issue(
        CHILD_REPO,
        3,
        vo.KanbanStatus.Release,
        "g",
        vo.ItemStateVo.Closed,
      ),
      openChild = issue(CHILD_REPO, 4, vo.KanbanStatus.InProgress),
      { res, calls } = await runAdvance(
        issue(PARENT_REPO, 1, vo.KanbanStatus.Sync, syncMulti),
        [doneChild, openChild],
      );
    assert.equal(res.success && res.data?.action.getValue(), "not_ready");
    assert.deepEqual(calls, []);
  });

  it("Done / Release への遷移後、Issue に付く status:* ラベルは常に 1 つだけである", async () => {
    const S = vo.KanbanStatus;
    for (const [initial, status, expected] of [
      [["AI", "status:sync", "version:minor"], S.Release, "status:release"],
      [["AI", "status:inreview", "status:wait"], S.Release, "status:release"],
      [["AI", "status:projectgroup", "status:inreview"], S.Done, "status:done"],
    ] as const) {
      const store = new Set<string>(initial),
        sOf = (l: vo.LabelName | string) =>
          l instanceof vo.LabelName ? l.getValue() : String(l),
        toVos = () => [...store].map((n) => new vo.LabelName(n)),
        presenter = new KanbanPresenter(
          mocks.createMockClientLabelApi({
            ensureLabel: async () => {},
            listLabels: async () => toVos(),
            addLabels: async (_s, _n, ls) => {
              for (const l of ls) store.add(sOf(l));
            },
            removeLabel: async (_s, _n, l) => void store.delete(sOf(l)),
          }),
          mocks.createMockClientBoardApi(),
          mocks.createMockClientIssueApi({
            getIssue: async () =>
              ({
                nodeId: new vo.TextVo("I_1"),
                labels: toVos(),
              }) as unknown as ClientIssueDto,
          }),
        );
      await presenter.syncIssueLabels({
        repository: PARENT_REPO,
        issueNumber: new vo.IssueNumber(1),
        status,
      });
      assert.deepEqual(
        [...store].filter((n) => n.startsWith("status:")),
        [expected],
      );
      assert.ok(store.has("AI"));
    }
  });

  it("統合ブランチを使う ProjectGroup では全子完了で統合 PR が作成され、そのマージで親が Done になる", async () => {
    const calls: string[] = [],
      config = container
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({}),
      parent = issue(PARENT_REPO, 1, vo.KanbanStatus.ProjectGroup),
      realIssue = container.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
      prNum = new vo.PullRequestNumber(50),
      advRes = await new AdvanceParentProjectHandler(
        aggregation,
        container.get<ISyncLogic>(DI_TYPES.SyncLogic),
        container.get<IBranchNamingLogic>(DI_TYPES.BranchNamingLogic),
        mocks.createMockPullRequestPresenter({
          listTags: async () => [],
          remoteBranchExists: async () => true,
          createRemoteBranchFromBase: async () => ({ created: true }),
          renderProjectIntegrationPr: () => ({
            title: new vo.TitleVo("t"),
            body: new vo.BodyVo("b"),
          }),
          createOrUpdatePullRequest: async () => ({
            created: new vo.FlagVo(true),
            pullRequest: {
              pullRequestNumber: prNum,
              htmlUrl: new vo.TextVo("https://github.com/org/parent/pull/50"),
            },
            conflictReason: null,
          }),
          syncVersionLabel: async () => {},
          requestReviewers: async () => {},
        }),
        Object.assign(Object.create(realIssue), {
          updateIssueBody: async () => {},
          closeIssue: async () => void calls.push("earlyClose"),
          postComment: async () => {},
        }) as IIssuePresenter,
        container.get<IVersionLogic>(DI_TYPES.VersionLogic),
        transitions,
        mocks.createMockKanbanPresenter({
          syncIssueLabels: async (r) =>
            void calls.push(`adv:${r.status?.getValue()}`),
        }),
      ).handle({
        repository: PARENT_REPO,
        defaultBranch: new vo.BranchName("develop"),
        config,
        hierarchy: {
          parent,
          subIssues: [
            issue(PARENT_REPO, 2, vo.KanbanStatus.Release),
            issue(PARENT_REPO, 3, vo.KanbanStatus.Done),
          ],
          integrationBranch: new vo.BranchName("ai/project-1"),
        },
      });
    assert.ok(advRes.success);
    assert.equal(advRes.data?.action.getValue(), "opened_integration_pr");
    assert.equal(advRes.data?.integrationPrNumber?.getValue(), 50);
    assert.ok(!calls.includes("earlyClose") && !calls.includes("adv:done"));

    const mergeCalls: string[] = [],
      mergeRes = await new PromoteReleaseEffects(
        container.get<IReleasePromotionLogic>(DI_TYPES.ReleasePromotionLogic),
        mocks.createMockIssuePresenter({
          closeIssue: async () => void mergeCalls.push("close"),
        }),
        mocks.createMockPullRequestPresenter({
          createOrUpdateReleaseCandidatePr: async () => ({
            pullRequestNumber: new vo.PullRequestNumber(51),
            htmlUrl: "https://github.com/org/parent/pull/51",
          }),
        }),
        mocks.createMockKanbanPresenter({
          syncIssueLabels: async (r) =>
            void mergeCalls.push(`merge:${r.status?.getValue()}`),
        }),
        container.get<IVersionLogic>(DI_TYPES.VersionLogic),
        new PromoteReleaseSupport(
          new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
          transitions,
          container.get<IBranchLogic>(DI_TYPES.BranchLogic),
        ),
      ).finalizeMerged(
        mocks.createPromoteReleaseContext({
          pullRequest: {
            repository: PARENT_REPO,
            pullRequestNumber: prNum,
            title: new vo.TextVo("t"),
            body: new vo.BodyVo("b"),
            headBranch: new vo.BranchName("ai/project-1"),
            baseBranch: new vo.BranchName("feature/tag-0.1.0"),
            labels: [],
            linkedIssueNumber: new vo.IssueNumber(1),
          },
          prState: vo.ItemStateVo.Closed,
          prMerged: true,
          linkedIssue: parent,
          config,
          defaultBranch: new vo.BranchName("develop"),
        }),
        false,
      );
    assert.equal(mergeRes.success, true);
    assert.deepEqual(mergeCalls, ["merge:done", "close"]);
  });

  it("Release でクローズ済みの sync 親が存在しても DeployAndDiscoverHandler は完了更新や smoke test を重複実行しない", async () => {
    const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic),
      config = configLogic.normalizeConfig({
        commands: { smokeTest: "echo smoke" },
        loop: { enabled: false },
      });
    let smokeCount = 0;
    const postCalls: string[] = [],
      closedSync = issue(
        PARENT_REPO,
        1,
        vo.KanbanStatus.Release,
        SYNC_BODY,
        vo.ItemStateVo.Closed,
      ),
      deploy = new DeployAndDiscoverHandler(
        configLogic,
        container.get<IDiscoveryLogic>(DI_TYPES.DiscoveryLogic),
        mocks.createMockClaudeRepository(),
        mocks.createMockIssuePresenter({
          postComment: async () => void postCalls.push("comment"),
          closeIssue: async () => void postCalls.push("close"),
        }),
        mocks.createMockKanbanPresenter({
          syncIssueLabels: async () => void postCalls.push("labels"),
        }),
        new ShellExecutor({
          runFn: () => {
            smokeCount += 1;
          },
          captureFn: () => "",
        }),
        transitions,
        aggregation,
        new Logger("ERROR", { writer: () => {} }),
        mocks.createMockActionOutputPresenter(),
      ),
      baseCtx = {
        repository: PARENT_REPO,
        config,
        discoverOnly: false,
        releaseTargets: [closedSync],
        openAiBacklogCount: 0,
        recentIssueTitles: [],
      };
    const skipped = await deploy.handle(
      mocks.createDeployAndDiscoverContext({
        ...baseCtx,
        skipDeployVerification: true,
      }),
    );
    assert.equal(skipped.success && smokeCount, 0);
    const verified = await deploy.handle(
      mocks.createDeployAndDiscoverContext({
        ...baseCtx,
        loadLatestIssue: async () => closedSync,
      }),
    );
    assert.ok(verified.success);
    assert.equal(smokeCount, 1);
    assert.deepEqual(
      (verified.data?.skippedStaleIssueNumbers ?? []).map((n) => n.getValue()),
      [1],
    );
    assert.deepEqual(postCalls, []);
  });
});

describe("SyncKanbanContextLoader の子 Issue 所属判定", () => {
  const load = async (
    eventAction: string,
    subRepositories: vo.RepositorySlug[],
  ) => {
    const dto = issue(PARENT_REPO, 1, vo.KanbanStatus.ProjectGroup),
      loader = new SyncKanbanContextLoader(
        {
          repo: () => PARENT_REPO,
          loadConfig: () => ({}),
          readEventPayload: () => null,
        } as never,
        {
          resolveTriggerIssue: async () => ({
            dto,
            raw: {
              hasParent: new vo.FlagVo(false),
              subIssueCount: new vo.CountVo(subRepositories.length),
            },
            events: [],
          }),
        } as never,
        {
          fetchHierarchy: async () => ({
            parent: null,
            subIssues: subRepositories.map((repository) => ({ repository })),
            parentSubIssues: [],
          }),
        } as never,
        { STAGE_ISSUE_NUMBER: "1", STAGE_EVENT_ACTION: eventAction },
      );
    return (await loader.load()).childrenOnlyInOtherRepositories;
  };

  it("Close 時は子がすべて別リポジトリかを判定する", async () => {
    assert.equal(await load("closed", [CHILD_REPO]), true);
    assert.equal(await load("closed", [CHILD_REPO, PARENT_REPO]), false);
    assert.equal(await load("closed", []), undefined);
    assert.equal(await load("labeled", [CHILD_REPO]), undefined);
  });
});
