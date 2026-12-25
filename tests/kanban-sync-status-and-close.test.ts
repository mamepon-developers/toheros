import "reflect-metadata";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  KANBAN_BOARD_STATUS_SYNC_COLOR,
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
  LABEL_STATUS_RELEASE,
  LABEL_STATUS_SYNC,
  PROJECT_SYNCED_MARKER,
} from "../core/entities/constants/index.ts";
import type {
  AdvanceParentProjectContextDto,
  IssueContextDto,
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
} from "../core/entities/dto/index.ts";
import {
  buildSyncChildMarker,
  buildSyncParentMarker,
} from "../core/entities/i18n/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  AdvanceParentProjectActionVo,
  BodyVo,
  BranchName,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  RepositorySlug,
  TextVo,
  type TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { AdvanceParentProjectHandler } from "../src/handler/implement/AdvanceParentProjectHandler.ts";
import { SyncKanbanHandler } from "../src/handler/implement/SyncKanbanHandler.ts";
import type { IBranchNamingLogic } from "../src/logic/interfaces/IBranchNamingLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IParentAggregationLogic } from "../src/logic/interfaces/IParentAggregationLogic.ts";
import type { IStateTransitionLogic } from "../src/logic/interfaces/IStateTransitionLogic.ts";
import type { ISyncLogic } from "../src/logic/interfaces/ISyncLogic.ts";
import type { IVersionLogic } from "../src/logic/interfaces/IVersionLogic.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import { ParentProjectContextLoader } from "../src/router/implement/shared/ParentProjectContextLoader.ts";
import { SyncKanbanContextLoader } from "../src/router/implement/stages/SyncKanbanContextLoader.ts";
import type { IIssueContextResolver } from "../src/router/interfaces/shared/IIssueContextResolver.ts";
import type { IRouterConfigSource } from "../src/router/interfaces/shared/IRouterConfigSource.ts";

const SETUP_BOARD_PATH = join(
  import.meta.dirname,
  "..",
  ".github",
  "scripts",
  "setup-board.sh",
);

const PARENT_REPO = new RepositorySlug("acme/parent-project");
const CHILD_REPO_A = new RepositorySlug("acme/child-api");
const CHILD_REPO_B = new RepositorySlug("acme/child-web");

function makeServices() {
  const c = createContainer({});
  return {
    configLogic: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    kanbanLogic: c.get<IKanbanLogic>(DI_TYPES.KanbanLogic),
    parentAggregationLogic: c.get<IParentAggregationLogic>(
      DI_TYPES.ParentAggregationLogic,
    ),
    syncLogic: c.get<ISyncLogic>(DI_TYPES.SyncLogic),
    branchNamingLogic: c.get<IBranchNamingLogic>(DI_TYPES.BranchNamingLogic),
    stateTransition: c.get<IStateTransitionLogic>(
      DI_TYPES.StateTransitionLogic,
    ),
    versionLogic: c.get<IVersionLogic>(DI_TYPES.VersionLogic),
  };
}

function makeIssue(input: {
  readonly repository: RepositorySlug;
  readonly number: number;
  readonly state?: ItemStateVo;
  readonly title?: string;
  readonly body?: string;
  readonly labels?: readonly string[];
  readonly status?: KanbanStatus | null;
  readonly parentInDifferentRepository?: boolean;
}): IssueContextDto {
  return {
    repository: input.repository,
    issueNumber: new IssueNumber(input.number),
    state: input.state ?? ItemStateVo.Open,
    title: new TextVo(input.title ?? `Issue #${input.number}`),
    body: new BodyVo(input.body ?? ""),
    labels: (input.labels ?? []).map((l) => new LabelName(l)),
    status: input.status ?? null,
    impact: null,
    severity: null,
    ...(input.parentInDifferentRepository !== undefined
      ? {
          parentInDifferentRepository: new FlagVo(
            input.parentInDifferentRepository,
          ),
        }
      : {}),
  };
}

describe("status:sync カンバン Status（青系統固定）同期と board.statuses.sync (#1287)", () => {
  it("status:sync のラベル色（青系統 #1d76db）と Projects v2 Status カラー（BLUE 固定）および ConfigLogic の既定値・カスタム名が正しく解決される", () => {
    const { configLogic, kanbanLogic } = makeServices();

    assert.equal(LABEL_COLORS[LABEL_STATUS_SYNC], "1d76db");
    assert.match(LABEL_DESCRIPTIONS[LABEL_STATUS_SYNC], /Blue/);
    assert.equal(KANBAN_BOARD_STATUS_SYNC_COLOR, "BLUE");

    const defaultCfg = configLogic.normalizeConfig({});
    assert.equal(defaultCfg.board.statuses.sync.getValue(), "Sync");
    assert.equal(defaultCfg.board.statuses.get("sync").getValue(), "Sync");

    const blankCfg = configLogic.normalizeConfig({
      board: { statuses: { sync: "   " } },
    });
    assert.equal(blankCfg.board.statuses.sync.getValue(), "Sync");

    const customCfg = configLogic.normalizeConfig({
      board: { statuses: { sync: "  CrossRepoSync  " } },
    });
    assert.equal(customCfg.board.statuses.sync.getValue(), "CrossRepoSync");

    const syncIntent = kanbanLogic.resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: new LabelName("status:sync"),
      currentLabels: [
        new LabelName("status:backlog"),
        new LabelName("status:sync"),
      ],
    });
    assert.equal(syncIntent.shouldSync, true);
    assert.ok(syncIntent.status?.equals(KanbanStatus.Sync));

    const manualCloseIntent = kanbanLogic.resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: [new LabelName("status:sync")],
    });
    assert.equal(manualCloseIntent.shouldSync, true);
    assert.ok(manualCloseIntent.status?.equals(KanbanStatus.Release));
  });

  it("KanbanPresenter + GitHubProjectBoardApi は status:sync 同期時にボード上の Status 選択肢が無いか青以外なら BLUE で自動作成・補正して同期する", async () => {
    const { configLogic } = makeServices();
    const cfg = configLogic.normalizeConfig({
      board: {
        owner: "acme",
        projectNumber: 1,
        statuses: { sync: "ParentSync" },
      },
    });

    const graphqlCalls: Array<{
      query: string;
      variables?: Record<string, unknown>;
    }> = [];
    let fieldOptions: Array<{
      id: string;
      name: string;
      color: string;
      description: string;
    }> = [
      {
        id: "OPT_PG",
        name: "ProjectGroup",
        color: "ORANGE",
        description: "Umbrella",
      },
      {
        id: "OPT_SYNC_OLD",
        name: "ParentSync",
        color: "RED",
        description: "Wrong color",
      },
    ];

    const http: IGitHubHttpClient = {
      async rest<T>(): Promise<T> {
        throw new Error("unexpected rest");
      },
      async graphql<T>(
        query: string,
        variables?: Record<string, unknown>,
      ): Promise<T> {
        graphqlCalls.push({ query, variables });
        if (query.includes("repository(")) {
          return {
            repository: {
              projectsV2: {
                nodes: [
                  {
                    id: "PVT_PARENT",
                    number: 1,
                    closed: false,
                    fields: {
                      nodes: [
                        {
                          id: "FLD_STATUS",
                          name: "Status",
                          options: fieldOptions,
                        },
                      ],
                    },
                  },
                ],
              },
            },
          } as T;
        }
        if (query.includes("projectItems(")) {
          return {
            node: {
              projectItems: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    id: "PVTI_17",
                    isArchived: false,
                    project: { id: "PVT_PARENT" },
                  },
                ],
              },
            },
          } as T;
        }
        if (query.includes("... on ProjectV2SingleSelectField { id options")) {
          return {
            node: {
              id: "FLD_STATUS",
              options: fieldOptions,
            },
          } as T;
        }
        if (query.includes("updateProjectV2Field(")) {
          const nextOpts = (variables?.options ?? []) as Array<{
            id?: string;
            name: string;
            color: string;
            description: string;
          }>;
          fieldOptions = nextOpts.map((o, idx) => ({
            id: o.id ?? `OPT_NEW_${idx}`,
            name: o.name,
            color: o.color,
            description: o.description,
          }));
          return {
            updateProjectV2Field: {
              projectV2Field: {
                id: "FLD_STATUS",
                options: fieldOptions,
              },
            },
          } as T;
        }
        if (query.includes("updateProjectV2ItemFieldValue(")) {
          return {
            updateProjectV2ItemFieldValue: {
              projectV2Item: { id: "PVTI_17" },
            },
          } as T;
        }
        return {} as T;
      },
    };

    const ensuredLabels: Array<{ name: string; color: string }> = [];
    const addedLabels: string[] = [];
    const removedLabels: string[] = [];
    const labelApi: IClientLabelApi = {
      ensureLabel: async (_scope, label, def) => {
        ensuredLabels.push({
          name: String(label),
          color: def.color.getValue(),
        });
      },
      listLabels: async () => [new LabelName("status:backlog")],
      addLabels: async (_scope, _num, ls) => {
        addedLabels.push(...ls.map((l) => String(l)));
      },
      setLabels: async () => {},
      removeLabel: async (_scope, _num, l) => {
        removedLabels.push(String(l));
      },
    };
    const issueApi: IClientIssueApi = {
      getIssue: async () => ({
        issueNumber: new IssueNumber(17),
        nodeId: new TextVo("I_PARENT_17"),
        labels: [new LabelName("status:backlog")],
      }),
    } as unknown as IClientIssueApi;

    const presenter = new KanbanPresenter(
      labelApi,
      new GitHubProjectBoardApi(http),
      issueApi,
    );

    // 1. 既存の ParentSync が RED の場合 → BLUE に補正した上でフィールド更新される
    await presenter.syncIssueKanban({
      repository: PARENT_REPO,
      issueNumber: new IssueNumber(17),
      board: cfg.board,
      status: KanbanStatus.Sync,
    });
    assert.deepEqual(ensuredLabels, [{ name: "status:sync", color: "1d76db" }]);
    assert.deepEqual(addedLabels, ["status:sync"]);
    assert.deepEqual(removedLabels, ["status:backlog"]);

    const updateFieldCall = graphqlCalls.find((c) =>
      c.query.includes("updateProjectV2Field("),
    );
    assert.ok(updateFieldCall, "updateProjectV2Field should fix color to BLUE");
    const syncedOpt = (
      (updateFieldCall.variables?.options ?? []) as Array<{
        id?: string;
        name: string;
        color: string;
      }>
    ).find((o) => o.name === "ParentSync");
    assert.equal(syncedOpt?.id, "OPT_SYNC_OLD");
    assert.equal(syncedOpt?.color, "BLUE");

    const itemUpdateCall = graphqlCalls.find((c) =>
      c.query.includes("updateProjectV2ItemFieldValue("),
    );
    assert.equal(itemUpdateCall?.variables?.optionId, "OPT_SYNC_OLD");

    // 2. ボード上に Sync 選択肢がまだ存在しない場合 → BLUE で新規追加して同期される
    graphqlCalls.length = 0;
    fieldOptions = [
      {
        id: "OPT_PG",
        name: "ProjectGroup",
        color: "ORANGE",
        description: "Umbrella",
      },
    ];
    const defaultBoardCfg = configLogic.normalizeConfig({
      board: { owner: "acme", projectNumber: 1 },
    });
    await presenter.syncIssueKanban({
      repository: PARENT_REPO,
      issueNumber: new IssueNumber(17),
      board: defaultBoardCfg.board,
      status: KanbanStatus.Sync,
    });
    const createOptCall = graphqlCalls.find((c) =>
      c.query.includes("updateProjectV2Field("),
    );
    assert.ok(createOptCall, "missing Sync option should be added");
    const addedOpt = (
      (createOptCall.variables?.options ?? []) as Array<{
        name: string;
        color: string;
      }>
    ).find((o) => o.name === "Sync");
    assert.equal(addedOpt?.color, "BLUE");
  });

  it("setup-board.sh --role parent は board.statuses.sync（省略時 Sync）を BLUE で作成し、--role child では Sync を含めない", () => {
    const dir = mkdtempSync(join(tmpdir(), "setup-board-sync-1287-"));
    try {
      const logPath = join(dir, "gh.jsonl");
      writeFileSync(logPath, "", "utf8");
      const mockGh = join(dir, "gh");
      writeFileSync(
        mockGh,
        [
          "#!/usr/bin/env node",
          'const fs = require("node:fs");',
          `const logPath = ${JSON.stringify(logPath)};`,
          "const args = process.argv.slice(2);",
          'if (args[0] === "api" && args[1] === "graphql") {',
          '  const payload = JSON.parse(fs.readFileSync(0, "utf8"));',
          '  fs.appendFileSync(logPath, JSON.stringify(payload) + "\\n");',
          '  const q = payload.query || "";',
          '  if (q.includes("repository(owner:")) {',
          '    process.stdout.write(JSON.stringify({ data: { repository: { id: "R_1", owner: { id: "O_1", __typename: "Organization", login: "acme" }, projectsV2: { nodes: [] } } } }));',
          "    process.exit(0);",
          "  }",
          '  if (q.includes("createProjectV2(")) {',
          '    process.stdout.write(JSON.stringify({ data: { createProjectV2: { projectV2: { id: "PVT_1", number: 1, title: "Kanban", url: "https://github.com/orgs/acme/projects/1", views: { nodes: [{ id: "V_1", name: "Kanban", layout: "BOARD_LAYOUT" }] }, fields: { nodes: [] } } } } }));',
          "    process.exit(0);",
          "  }",
          '  if (q.includes("createProjectV2Field(")) {',
          '    process.stdout.write(JSON.stringify({ data: { createProjectV2Field: { projectV2Field: { id: "F_1", name: "Status" } } } }));',
          "    process.exit(0);",
          "  }",
          '  if (q.includes("workflows(first:")) {',
          '    process.stdout.write(JSON.stringify({ data: { node: { workflows: { nodes: [{ number: 1, name: "Auto-add to project", enabled: true }, { number: 2, name: "Item added to project", enabled: true }] } } } }));',
          "    process.exit(0);",
          "  }",
          "}",
          'process.stdout.write("{}");',
        ].join("\n"),
        "utf8",
      );
      chmodSync(mockGh, 0o755);
      const env = {
        ...process.env,
        PATH: `${dir}:${process.env.PATH ?? ""}`,
      };
      const readStatusOptions = () => {
        const payloads = readFileSync(logPath, "utf8")
          .split("\n")
          .filter(Boolean)
          .map(
            (l) =>
              JSON.parse(l) as {
                query?: string;
                variables?: {
                  name?: string;
                  options?: Array<{ name: string; color: string }>;
                };
              },
          );
        const hit = payloads.find(
          (p) =>
            p.query?.includes("createProjectV2Field(") &&
            p.variables?.name === "Status",
        );
        return hit?.variables?.options ?? [];
      };

      // 1. --role parent（board.statuses.sync 省略時 → "Sync": "BLUE"）
      const parentDefault = spawnSync(
        "bash",
        [SETUP_BOARD_PATH, "--role", "parent", "acme/parent"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.equal(parentDefault.status, 0, parentDefault.stderr);
      const defaultParentOpts = readStatusOptions();
      assert.deepEqual(
        defaultParentOpts.map((o) => `${o.name}:${o.color}`),
        [
          "ProjectGroup:ORANGE",
          "Sync:BLUE",
          "Backlog:GRAY",
          "Ready:BLUE",
          "InProgress:GREEN",
          "InReview:YELLOW",
          "Release:PURPLE",
          "Wait:RED",
          "Done:PINK",
        ],
      );

      // 2. --role parent（board.statuses.sync カスタム指定 → "CustomSync": "BLUE"）
      writeFileSync(logPath, "", "utf8");
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "toheros.config.json"),
        JSON.stringify({ board: { statuses: { sync: "CustomSync" } } }),
        "utf8",
      );
      const parentCustom = spawnSync(
        "bash",
        [SETUP_BOARD_PATH, "--role", "parent", "acme/parent"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.equal(parentCustom.status, 0, parentCustom.stderr);
      const customParentOpts = readStatusOptions();
      assert.equal(customParentOpts[1]?.name, "CustomSync");
      assert.equal(customParentOpts[1]?.color, "BLUE");

      // 3. --role child（Sync カラムを含めず既存 8 ステータスのまま）
      writeFileSync(logPath, "", "utf8");
      const childRun = spawnSync(
        "bash",
        [SETUP_BOARD_PATH, "--role", "child", "acme/child"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.equal(childRun.status, 0, childRun.stderr);
      const childOpts = readStatusOptions();
      assert.equal(
        childOpts.some((o) => o.name === "CustomSync" || o.name === "Sync"),
        false,
      );
      assert.equal(childOpts.length, 8);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("status:sync 子リポジトリ Issue 全クローズ時の親 Issue 自動クローズ連動 (#1287)", () => {
  function buildSyncParentBody(): string {
    return [
      "## 概要",
      "複数子リポジトリ横断仕様",
      "",
      "---",
      "",
      PROJECT_SYNCED_MARKER,
      "### 同期起票された子リポジトリ Issue",
      `1. acme/child-api#101 API 変更 ${buildSyncChildMarker("acme/child-api#101")}`,
      `2. acme/child-web#202 Web 変更 ${buildSyncChildMarker("acme/child-web#202")}`,
    ].join("\n");
  }

  function makeHarness(input: {
    readonly parentState?: ItemStateVo;
    readonly parentLabels?: readonly string[];
    readonly parentBody?: string;
    readonly subIssues: readonly IssueContextDto[];
  }) {
    const {
      configLogic,
      parentAggregationLogic,
      syncLogic,
      branchNamingLogic,
      stateTransition,
      versionLogic,
    } = makeServices();
    const config = configLogic.normalizeConfig({
      board: { owner: "acme", projectNumber: 1 },
      repositories: {
        role: "parent",
        children: [
          { slug: CHILD_REPO_A.getValue() },
          { slug: CHILD_REPO_B.getValue() },
        ],
      },
    });
    const closedCalls: Array<{
      repository: string;
      issueNumber: number;
      scope: string;
    }> = [];
    const updatedBodies: Array<{
      repository: string;
      issueNumber: number;
      body: string;
    }> = [];
    const syncedLabels: KanbanLabelSyncRequestDto[] = [];

    const issuePresenter = {
      formatProjectIntegrationPrLine: () => "",
      upsertProjectIntegrationPrLine: (b: string) => b,
      upsertSubIssueProgressLinks: (
        body: string,
        subs: readonly {
          issueNumber: number;
          title: string;
          repository?: string;
        }[],
      ) =>
        `${body}\n<!-- progress:${subs.map((s) => `${s.repository ?? ""}#${s.issueNumber}`).join(",")} -->`,
      updateIssueBody: async (
        repo: RepositorySlug,
        num: IssueNumber,
        body: string,
      ) => {
        updatedBodies.push({
          repository: repo.getValue(),
          issueNumber: num.getValue(),
          body,
        });
      },
      closeIssue: async (
        repo: RepositorySlug,
        num: IssueNumber,
        scope?: TrackerScopeVo,
      ) => {
        closedCalls.push({
          repository: repo.getValue(),
          issueNumber: num.getValue(),
          scope: scope?.toRepositorySlug().getValue() ?? repo.getValue(),
        });
      },
      postComment: async () => {},
    } as unknown as IIssuePresenter;

    const kanbanPresenter = {
      syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
        syncedLabels.push(req);
      },
    } as unknown as IKanbanPresenter;

    const prPresenter = {
      createOrUpdatePullRequest: async () => {
        throw new Error("integration PR must not be created for status:sync");
      },
    } as unknown as IPullRequestPresenter;

    const handler = new AdvanceParentProjectHandler(
      parentAggregationLogic,
      syncLogic,
      branchNamingLogic,
      prPresenter,
      issuePresenter,
      versionLogic,
      stateTransition,
      kanbanPresenter,
    );

    const parent = makeIssue({
      repository: PARENT_REPO,
      number: 17,
      state: input.parentState ?? ItemStateVo.Open,
      title: "横断プロジェクト #17",
      body: input.parentBody ?? buildSyncParentBody(),
      labels: input.parentLabels ?? ["status:sync", "version:minor"],
      status: KanbanStatus.Sync,
    });

    const ctx: AdvanceParentProjectContextDto = {
      repository: PARENT_REPO,
      config,
      defaultBranch: new BranchName("develop"),
      hierarchy: {
        parent,
        subIssues: input.subIssues,
        integrationBranch: null,
      },
      parentEvents: [],
      existingIntegrationPrNumber: null,
    };

    return {
      handler,
      ctx,
      closedCalls,
      updatedBodies,
      syncedLabels,
    };
  }

  it("起票された全ての子リポジトリ Issue が closed になった時点で、親 Issue を Release (status:release) に同期して自動クローズする", async () => {
    const subA = makeIssue({
      repository: CHILD_REPO_A,
      number: 101,
      state: ItemStateVo.Closed,
      title: "API 変更",
      labels: ["status:release"],
      status: KanbanStatus.Release,
    });
    const subB = makeIssue({
      repository: CHILD_REPO_B,
      number: 202,
      state: ItemStateVo.Closed,
      title: "Web 変更",
      labels: ["status:done"],
      status: KanbanStatus.Done,
    });
    const { handler, ctx, closedCalls, updatedBodies, syncedLabels } =
      makeHarness({ subIssues: [subA, subB] });

    const res = await handler.handle(ctx);
    assert.equal(res.success, true);
    if (!res.success || !res.data) return;
    assert.ok(
      res.data.action.equals(
        AdvanceParentProjectActionVo.CompletedWithoutIntegrationPr,
      ),
    );
    assert.equal(res.data.integrationPrNumber, null);

    assert.equal(syncedLabels.length, 1);
    assert.equal(
      syncedLabels[0]?.repository.getValue(),
      PARENT_REPO.getValue(),
    );
    assert.equal(syncedLabels[0]?.issueNumber.getValue(), 17);
    assert.ok(syncedLabels[0]?.status?.equals(KanbanStatus.Release));
    assert.equal(
      LABEL_STATUS_RELEASE,
      `status:${syncedLabels[0]?.status?.getValue()}`,
    );

    assert.deepEqual(closedCalls, [
      {
        repository: PARENT_REPO.getValue(),
        issueNumber: 17,
        scope: PARENT_REPO.getValue(),
      },
    ]);
    assert.equal(updatedBodies.length, 1);
  });

  it("未クローズ（open）の子 Issue が 1 件でも残っている間は、ラベルが status:release でも親 Issue をクローズせず status:sync を維持する", async () => {
    const closedSub = makeIssue({
      repository: CHILD_REPO_A,
      number: 101,
      state: ItemStateVo.Closed,
      labels: ["status:release"],
      status: KanbanStatus.Release,
    });
    const openSubEvenWithReleaseLabel = makeIssue({
      repository: CHILD_REPO_B,
      number: 202,
      state: ItemStateVo.Open,
      labels: ["status:release"],
      status: KanbanStatus.Release,
    });
    const { handler, ctx, closedCalls, syncedLabels } = makeHarness({
      subIssues: [closedSub, openSubEvenWithReleaseLabel],
    });

    const res = await handler.handle(ctx);
    assert.equal(res.success, true);
    if (!res.success || !res.data) return;
    assert.ok(res.data.action.equals(AdvanceParentProjectActionVo.NotReady));
    assert.deepEqual(closedCalls, []);
    assert.deepEqual(syncedLabels, []);
  });

  it("親本文マーカー <!-- ai-sync-child: ... --> の一部が未取得（subIssues 欠落）の場合や既に親が closed の場合も誤クローズ・二重クローズしない", async () => {
    const onlyOneFetched = makeIssue({
      repository: CHILD_REPO_A,
      number: 101,
      state: ItemStateVo.Closed,
      labels: ["status:release"],
      status: KanbanStatus.Release,
    });
    const missingCase = makeHarness({ subIssues: [onlyOneFetched] });
    const resMissing = await missingCase.handler.handle(missingCase.ctx);
    assert.equal(resMissing.success, true);
    if (resMissing.success && resMissing.data) {
      assert.ok(
        resMissing.data.action.equals(AdvanceParentProjectActionVo.NotReady),
      );
    }
    assert.deepEqual(missingCase.closedCalls, []);
    assert.deepEqual(missingCase.syncedLabels, []);

    const alreadyClosedCase = makeHarness({
      parentState: ItemStateVo.Closed,
      parentLabels: ["status:done"],
      subIssues: [
        onlyOneFetched,
        makeIssue({
          repository: CHILD_REPO_B,
          number: 202,
          state: ItemStateVo.Closed,
          labels: ["status:release"],
        }),
      ],
    });
    const resClosed = await alreadyClosedCase.handler.handle(
      alreadyClosedCase.ctx,
    );
    assert.equal(resClosed.success, true);
    if (resClosed.success && resClosed.data) {
      assert.ok(
        resClosed.data.action.equals(AdvanceParentProjectActionVo.NotReady),
      );
    }
    assert.deepEqual(alreadyClosedCase.closedCalls, []);
  });

  it("子リポジトリ Issue クローズ時（GraphQL 親リンク無し・<!-- ai-sync-parent: ... --> マーカーのみの場合を含む）に SyncKanbanHandler が親リポジトリへの crossRepoParentTarget を返し、ParentProjectContextLoader がマーカー子を補完取得する", async () => {
    const { configLogic, kanbanLogic, stateTransition } = makeServices();
    const childConfig = configLogic.normalizeConfig({});
    const childBody = `${buildSyncParentMarker("acme/parent-project#17")}\n\n> 親 Issue: acme/parent-project#17\n`;

    const childDto = makeIssue({
      repository: CHILD_REPO_A,
      number: 101,
      state: ItemStateVo.Closed,
      body: childBody,
      labels: ["status:inreview"],
      status: KanbanStatus.InReview,
    });

    const issueResolver: IIssueContextResolver = {
      toIssueDto: (repo, raw) =>
        makeIssue({
          repository: repo,
          number: raw.number,
          state:
            raw.state instanceof ItemStateVo
              ? raw.state
              : String(raw.state ?? "").toLowerCase() === "closed"
                ? ItemStateVo.Closed
                : ItemStateVo.Open,
          title: raw.title ?? "",
          body: raw.body ?? "",
          labels: (raw.labels ?? []).map((l) =>
            l instanceof LabelName ? l.getValue() : String(l),
          ),
        }),
      fetchIssue: async (repo, num) => {
        if (repo.equals(CHILD_REPO_A) && num.getValue() === 101) {
          return { dto: childDto, raw: {} as never };
        }
        if (repo.equals(CHILD_REPO_B) && num.getValue() === 202) {
          return {
            dto: makeIssue({
              repository: CHILD_REPO_B,
              number: 202,
              state: ItemStateVo.Closed,
              title: "Web 変更",
              labels: ["status:release"],
              status: KanbanStatus.Release,
            }),
            raw: {} as never,
          };
        }
        throw new Error(
          `unexpected fetchIssue ${repo.getValue()}#${num.getValue()}`,
        );
      },
      fetchIssueEvents: async () => [],
      fetchTrustedIssueComments: async () => [],
      resolveTriggerIssue: async () => ({
        dto: childDto,
        raw: {
          issueNumber: new IssueNumber(101),
          nodeId: new TextVo("I_101"),
          labels: [new LabelName("status:inreview")],
          hasParent: new FlagVo(false),
          subIssueCount: new CountVo(0),
        },
        events: [],
        fromEvent: false,
      }),
    };

    const configSource = {
      repo: () => CHILD_REPO_A,
      loadConfig: () => childConfig,
      readEventPayload: () => null,
      resolveDefaultBranch: async () => new BranchName("develop"),
    } as unknown as IRouterConfigSource;

    const issueApi = {
      getHierarchy: async () => ({
        parent: null,
        subIssues: [],
        parentSubIssues: [],
      }),
    } as unknown as IClientIssueApi;
    const prApi = {
      branchExists: async () => false,
      findOpenByHead: async () => null,
    } as unknown as IClientPullRequestApi;

    const c = createContainer({});
    const parentLoader = new ParentProjectContextLoader(
      c.get(DI_TYPES.BranchLogic),
      kanbanLogic,
      configSource,
      issueResolver,
      issueApi,
      prApi,
      {},
    );

    const syncLoader = new SyncKanbanContextLoader(
      configSource,
      issueResolver,
      parentLoader,
      {
        STAGE_ISSUE_NUMBER: "101",
        STAGE_EVENT_ACTION: "closed",
      },
      issueApi,
      prApi,
    );
    const syncCtx = await syncLoader.load();
    const kanbanCalls: Array<{ status?: string }> = [];
    const syncHandler = new SyncKanbanHandler(
      kanbanLogic,
      {
        syncIssueKanban: async (req: KanbanSyncRequestDto) => {
          kanbanCalls.push({ status: req.status?.getValue() });
          return { projectItemId: "PVTI_101" };
        },
      } as unknown as IKanbanPresenter,
      stateTransition,
    );

    const syncRes = await syncHandler.handle(syncCtx);
    assert.equal(syncRes.success, true);
    if (syncRes.success && syncRes.data) {
      assert.ok(syncRes.data.status?.equals(KanbanStatus.Release));
      assert.equal(
        syncRes.data.crossRepoParentTarget?.parentRepository.getValue(),
        "acme/parent-project",
      );
      assert.equal(
        syncRes.data.crossRepoParentTarget?.parentIssueNumber.getValue(),
        17,
      );
    }

    // 親側 advance-parent コンテキスト構築時に GraphQL subIssues が片方のみでもマーカーから補完取得される
    const parentIssue = makeIssue({
      repository: PARENT_REPO,
      number: 17,
      state: ItemStateVo.Open,
      body: buildSyncParentBody(),
      labels: ["status:sync"],
      status: KanbanStatus.Sync,
    });
    const advCtx = await parentLoader.buildAdvanceContext(
      PARENT_REPO,
      childConfig,
      parentIssue,
      [childDto],
      new BranchName("develop"),
    );
    assert.equal(advCtx.hierarchy?.subIssues.length, 2);
    assert.deepEqual(
      advCtx.hierarchy?.subIssues.map(
        (s) => `${s.repository.getValue()}#${s.issueNumber.getValue()}`,
      ),
      ["acme/child-api#101", "acme/child-web#202"],
    );
  });

  it("既存の status:* 同期（projectgroup / taskgroup / backlog / ready / inprogress / inreview / release / wait / done）および ProjectGroup / TaskGroup 親挙動に影響がない", async () => {
    const { kanbanLogic, syncLogic } = makeServices();
    for (const key of [
      "projectgroup",
      "taskgroup",
      "sync",
      "backlog",
      "ready",
      "inprogress",
      "inreview",
      "release",
      "wait",
      "done",
    ] as const) {
      const decision = kanbanLogic.resolveKanbanSyncIntent({
        eventAction: "labeled",
        triggerLabel: new LabelName(`status:${key}`),
        currentLabels: [new LabelName(`status:${key}`)],
      });
      assert.equal(decision.shouldSync, true, key);
      assert.equal(decision.status?.getValue(), key);
    }

    // ProjectGroup / TaskGroup は isSyncParentIssue === false のまま維持され、自動クローズ対象にならない
    assert.equal(
      syncLogic.isSyncParentIssue({
        parentLabels: [new LabelName("status:projectgroup")],
        parentBody: new BodyVo("<!-- ai-project-decomposed -->"),
      }),
      false,
    );
    assert.equal(
      syncLogic.isSyncParentIssue({
        parentLabels: [new LabelName("status:taskgroup")],
        parentBody: new BodyVo("<!-- ai-project-decomposed -->"),
      }),
      false,
    );
  });
});
