import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { BoardConfigDto } from "../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  KanbanStatus,
  LabelName,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import type { IClientBoardApi } from "../src/client/interfaces/IClientBoardApi.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import { buildBoardConfig } from "./helpers/di-policy-adapters.ts";

import { createMockClientBoardApi } from "./helpers/mocks.ts";

const BOARD: BoardConfigDto = buildBoardConfig({
  owner: "org",
  projectNumber: 1,
});

type RestCall = { path: string; method: string; body?: unknown };

type MockItem = { id: string; isArchived: boolean; projectId: string };

const createMockHttp = (opts: {
  existingItems?: MockItem[];
  /** projectItems 検索の呼び出し順ごとの応答（指定時は existingItems より優先）。 */
  searchSequence?: MockItem[][];
  /** addProjectV2ItemById を常に "already exists" で失敗させる。 */
  addAlreadyExists?: boolean;
}) => {
  const restCalls: RestCall[] = [],
    gqlCalls: string[] = [];
  let searchCount = 0;
  const http: IGitHubHttpClient = {
    async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
      const method = init.method ?? "GET",
        body = init.body ? JSON.parse(String(init.body)) : undefined;
      restCalls.push({ path, method, body });
      if (path.endsWith("/issues/10") && method === "GET")
        return {
          node_id: "I_10",
          labels: [
            { name: "AI" },
            { name: "status:backlog" },
            { name: "impact:high" },
            { name: "severity:low" },
          ],
        } as T;
      return {} as T;
    },
    async graphql<T>(query: string): Promise<T> {
      gqlCalls.push(query);
      if (query.includes("projectsV2("))
        return {
          repository: {
            projectsV2: {
              nodes: [
                {
                  id: "PVT_1",
                  number: 1,
                  closed: false,
                  fields: {
                    nodes: [
                      {
                        id: "F_ST",
                        name: "Status",
                        options: [{ id: "O_READY", name: "Ready" }],
                      },
                    ],
                  },
                },
              ],
            },
          },
        } as T;
      if (query.includes("projectItems(")) {
        const items = opts.searchSequence
          ? (opts.searchSequence[searchCount] ?? [])
          : (opts.existingItems ?? []);
        searchCount++;
        return {
          node: {
            projectItems: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: items.map((i) => ({
                id: i.id,
                isArchived: i.isArchived,
                project: { id: i.projectId },
              })),
            },
          },
        } as T;
      }
      if (query.includes("addProjectV2ItemById")) {
        if (opts.addAlreadyExists)
          throw new Error(
            'GitHub GraphQL error: [{"type":"UNPROCESSABLE","message":"Content already exists in this project"}]',
          );
        return { addProjectV2ItemById: { item: { id: "PVTI_new" } } } as T;
      }
      return {} as T;
    },
  };
  return { http, restCalls, gqlCalls };
};

const count = (calls: string[], needle: string): number =>
  calls.filter((q) => q.includes(needle)).length;

const buildKanbanPresenter = (http: IGitHubHttpClient): KanbanPresenter =>
  new KanbanPresenter(
    new GitHubLabelApi(http),
    new GitHubProjectBoardApi(http),
    new GitHubIssueApi(http),
  );

describe("KanbanPresenter.syncIssueLabels / ensureItemId (search-first)", () => {
  it("syncIssueLabels updates exclusive labels via REST only and never calls GraphQL", async () => {
    const { http, restCalls, gqlCalls } = createMockHttp({});
    await buildKanbanPresenter(http).syncIssueLabels({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      status: KanbanStatus.Ready,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    });

    assert.equal(gqlCalls.length, 0);
    const posted = restCalls
      .filter(
        (r) => r.method === "POST" && r.path.endsWith("/issues/10/labels"),
      )
      .map((r) => (r.body as { labels: string[] }).labels[0]);
    assert.deepEqual(posted, ["status:ready", "impact:low"]);
    const deleted = restCalls
      .filter((r) => r.method === "DELETE")
      .map((r) => r.path);
    assert.deepEqual(deleted, [
      "/repos/org/repo/issues/10/labels/status%3Abacklog",
      "/repos/org/repo/issues/10/labels/impact%3Ahigh",
    ]);
  });

  it("does not call addProjectV2ItemById when the issue already has an item in the target project", async () => {
    const { http, gqlCalls } = createMockHttp({
      existingItems: [
        { id: "PVTI_other", isArchived: false, projectId: "PVT_other" },
        { id: "PVTI_existing", isArchived: false, projectId: "PVT_1" },
      ],
    });
    const res = await buildKanbanPresenter(http).syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      board: BOARD,
      status: KanbanStatus.Ready,
    });

    assert.equal(res.projectItemId, "PVTI_existing");
    assert.equal(count(gqlCalls, "addProjectV2ItemById"), 0);
    assert.equal(count(gqlCalls, "projectItems("), 1);
    assert.equal(count(gqlCalls, "unarchiveProjectV2Item"), 0);
    assert.equal(count(gqlCalls, "updateProjectV2ItemFieldValue"), 1);
  });

  it("unarchives an archived existing item without calling addProjectV2ItemById", async () => {
    const { http, gqlCalls } = createMockHttp({
      existingItems: [
        { id: "PVTI_archived", isArchived: true, projectId: "PVT_1" },
      ],
    });
    const res = await buildKanbanPresenter(http).syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      board: BOARD,
      status: KanbanStatus.Ready,
    });

    assert.equal(res.projectItemId, "PVTI_archived");
    assert.equal(count(gqlCalls, "addProjectV2ItemById"), 0);
    assert.equal(count(gqlCalls, "unarchiveProjectV2Item"), 1);
  });

  it("calls addProjectV2ItemById exactly once when the issue is not yet in the project", async () => {
    const { http, gqlCalls } = createMockHttp({
      existingItems: [
        { id: "PVTI_other", isArchived: false, projectId: "PVT_other" },
      ],
    });
    const res = await buildKanbanPresenter(http).syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      board: BOARD,
      status: KanbanStatus.Ready,
    });

    assert.equal(res.projectItemId, "PVTI_new");
    assert.equal(count(gqlCalls, "addProjectV2ItemById"), 1);
    assert.equal(count(gqlCalls, "projectItems("), 1);
    const searchIdx = gqlCalls.findIndex((q) => q.includes("projectItems(")),
      addIdx = gqlCalls.findIndex((q) => q.includes("addProjectV2ItemById"));
    assert.ok(searchIdx < addIdx);
  });

  it("syncIssueLabels skips the issue fetch entirely when no status/impact/severity is given", async () => {
    const { http, restCalls, gqlCalls } = createMockHttp({});
    await buildKanbanPresenter(http).syncIssueLabels({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
    });

    assert.equal(restCalls.length, 0);
    assert.equal(gqlCalls.length, 0);
  });

  it("does not call ensureLabel (GET /labels/:name) for labels already attached to the issue", async () => {
    const { http, restCalls } = createMockHttp({});
    await buildKanbanPresenter(http).syncIssueLabels({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      status: KanbanStatus.Ready,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    });

    const labelLookups = restCalls
      .filter((r) => r.method === "GET" && r.path.includes("/labels/"))
      .map((r) => r.path);
    assert.deepEqual(labelLookups, [
      "/repos/org/repo/labels/status%3Aready",
      "/repos/org/repo/labels/impact%3Alow",
    ]);
  });

  it("falls back to re-searching with backoff when addProjectV2ItemById fails with 'already exists' after a search miss", async () => {
    const { http, gqlCalls } = createMockHttp({
      addAlreadyExists: true,
      // 1 回目（事前検索）と 2 回目（再検索 1 回目）は replica 遅延で空、3 回目で取得できる。
      searchSequence: [
        [],
        [],
        [{ id: "PVTI_lagged", isArchived: false, projectId: "PVT_1" }],
      ],
    });
    const presenter = buildKanbanPresenter(http),
      sleeps: number[] = [];
    presenter.sleep = async (ms) => {
      sleeps.push(ms);
    };
    const res = await presenter.syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(10),
      board: BOARD,
      status: KanbanStatus.Ready,
    });

    assert.equal(res.projectItemId, "PVTI_lagged");
    assert.equal(count(gqlCalls, "addProjectV2ItemById"), 1);
    assert.equal(count(gqlCalls, "projectItems("), 3);
    assert.equal(sleeps.length, 1);
    assert.ok(sleeps[0] > 0);
    assert.equal(count(gqlCalls, "updateProjectV2ItemFieldValue"), 1);
  });

  it("completes syncIssueKanban without IGitHubHttpClient using fake IClientBoardApi, IClientIssueApi, and IClientLabelApi", async () => {
    const src = readFileSync(
      join(
        import.meta.dirname,
        "..",
        "src/presenter/implement/KanbanPresenter.ts",
      ),
      "utf8",
    );
    for (const forbidden of [
      "/repos/",
      "graphql",
      "GITHUB_",
      "IGitHubHttpClient",
      "GitHubHttp",
      "process.env",
    ])
      assert.equal(src.includes(forbidden), false, forbidden);

    const log: string[] = [];
    const labelApi: IClientLabelApi = {
      ensureLabel: async (_r, l) => {
        log.push(`ensure:${String(l)}`);
      },
      addLabels: async (_r, _n, ls) => {
        log.push(`add:${ls.join(",")}`);
      },
      setLabels: async () => {},
      removeLabel: async (_r, _n, l) => {
        log.push(`rm:${String(l)}`);
      },
      listLabels: async () => [],
    };
    const issueApi = {
      getIssue: async (_r: RepositorySlug, num: IssueNumber) => ({
        issueNumber: num,
        nodeId: new TextVo("I_273"),
        labels: [new LabelName("AI"), new LabelName("status:backlog")],
      }),
    } as unknown as IClientIssueApi;
    const boardApi: IClientBoardApi = createMockClientBoardApi({
      resolveBoard: async () => ({
        id: new TextVo("PVT_273"),
        number: new CountVo(1),
        fields: [
          {
            id: new TextVo("F_ST"),
            name: new TitleVo("Status"),
            options: [{ id: new TextVo("O_RDY"), name: new TitleVo("Ready") }],
          },
        ],
      }),
      findItemId: async () => null,
      addItem: async () => ({
        added: new FlagVo(true),
        itemId: new TextVo("PVTI_273"),
        conflictReason: null,
      }),
      updateSingleSelectField: async (u) => {
        log.push(
          `field:${u.itemId.getValue()}:${u.fieldId.getValue()}=${u.optionId.getValue()}`,
        );
      },
    });
    const presenter = new KanbanPresenter(labelApi, boardApi, issueApi);
    const res = await presenter.syncIssueKanban({
      repository: new RepositorySlug("org/repo"),
      issueNumber: new IssueNumber(273),
      board: BOARD,
      status: KanbanStatus.Ready,
    });
    assert.equal(res.projectItemId, "PVTI_273");
    assert.deepEqual(log, [
      "ensure:status:ready",
      "add:status:ready",
      "rm:status:backlog",
      "field:PVTI_273:F_ST=O_RDY",
    ]);
  });

  it("ensureLabel は target オプションを labelApi へ透過し、省略時は target を付けない", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const labelApi = {
      ensureLabel: async (
        _r: unknown,
        _l: unknown,
        o: Record<string, unknown>,
      ) => {
        seen.push(o);
      },
    } as unknown as IClientLabelApi;
    const presenter = new KanbanPresenter(
      labelApi,
      {} as IClientBoardApi,
      {} as IClientIssueApi,
    );
    const repo = new RepositorySlug("org/repo");
    await presenter.ensureLabel(repo, "AI");
    await presenter.ensureLabel(repo, "AI", { target: "pull_request" });
    assert.equal("target" in (seen[0] ?? {}), false);
    assert.equal(String(seen[1]?.target), "pull_request");
  });

  it("syncIssueKanban は projectNumberOverride (CountVo / null) を resolveBoard へ透過する (#649)", async () => {
    const resolvedNumbers: Array<number | null> = [];
    const presenter = new KanbanPresenter(
      {
        ensureLabel: async () => {},
        addLabels: async () => {},
        setLabels: async () => {},
        removeLabel: async () => {},
        listLabels: async () => [],
      },
      createMockClientBoardApi({
        resolveBoard: async (inp) => {
          resolvedNumbers.push(inp.projectNumber?.getValue() ?? null);
          return null;
        },
        findItemId: async () => null,
        addItem: async () => ({
          added: new FlagVo(false),
          itemId: null,
          conflictReason: null,
        }),
        updateSingleSelectField: async () => {},
      }),
      {
        getIssue: async (_r: RepositorySlug, num: IssueNumber) => ({
          issueNumber: num,
          nodeId: new TextVo("I_649"),
          labels: [],
        }),
      } as unknown as IClientIssueApi,
    );
    const repo = new RepositorySlug("org/repo"),
      issueNumber = new IssueNumber(649);
    await presenter.syncIssueKanban({
      repository: repo,
      issueNumber,
      board: BOARD,
    });
    await presenter.syncIssueKanban({
      repository: repo,
      issueNumber,
      board: BOARD,
      projectNumberOverride: new CountVo(42),
    });
    await presenter.syncIssueKanban({
      repository: repo,
      issueNumber,
      board: BOARD,
      projectNumberOverride: null,
    });
    assert.deepEqual(resolvedNumbers, [1, 42, null]);
  });
});
