import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BoardConfigDto } from "../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  IssueNumber,
  KanbanStatus,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import { buildBoardConfig } from "./helpers/di-policy-adapters.ts";

const BOARD: BoardConfigDto = buildBoardConfig({
  owner: "org",
  projectNumber: 1,
});

/** 親・子リポジトリで同一番号 (#5) の Issue が同じ Projects v2 ボードに載るモック。 */
const createCrossRepoHttp = () => {
  const nodeIds: Record<string, string> = {
      "org/parent-repo": "I_parent_5",
      "org/child-repo": "I_child_5",
    },
    items = new Map<string, string>(),
    updatedItems: string[] = [];
  const http: IGitHubHttpClient = {
    async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
      const m = path.match(/repos\/([^/]+\/[^/]+)\/issues\/5$/);
      if (m && (init.method ?? "GET") === "GET")
        return { node_id: nodeIds[m[1]], labels: [] } as T;
      return {} as T;
    },
    async graphql<T>(query: string, vars?: Record<string, unknown>) {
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
        const id = items.get(String(vars?.c));
        return {
          node: {
            projectItems: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: id
                ? [{ id, isArchived: false, project: { id: "PVT_1" } }]
                : [],
            },
          },
        } as T;
      }
      if (query.includes("addProjectV2ItemById")) {
        const id = `PVTI_${String(vars?.c)}`;
        items.set(String(vars?.c), id);
        return { addProjectV2ItemById: { item: { id } } } as T;
      }
      if (query.includes("updateProjectV2ItemFieldValue"))
        updatedItems.push(String(vars?.itemId));
      return {} as T;
    },
  };
  return { http, items, updatedItems };
};

describe("KanbanPresenter Cross-Repo（同一番号の Issue を同一ボードで別 item として扱う）", () => {
  it("親/子リポジトリの同一番号 Issue を別 item として登録・ステータス更新できる", async () => {
    const { http, items, updatedItems } = createCrossRepoHttp(),
      presenter = new KanbanPresenter(
        new GitHubLabelApi(http),
        new GitHubProjectBoardApi(http),
        new GitHubIssueApi(http),
      );
    const parent = await presenter.syncIssueKanban({
        repository: new RepositorySlug("org/parent-repo"),
        issueNumber: new IssueNumber(5),
        board: BOARD,
        status: KanbanStatus.Ready,
      }),
      child = await presenter.syncIssueKanban({
        repository: new RepositorySlug("org/child-repo"),
        issueNumber: new IssueNumber(5),
        board: BOARD,
        status: KanbanStatus.Ready,
      });

    assert.equal(parent.projectItemId, "PVTI_I_parent_5");
    assert.equal(child.projectItemId, "PVTI_I_child_5");
    assert.notEqual(parent.projectItemId, child.projectItemId);
    assert.equal(items.size, 2);
    assert.deepEqual(updatedItems, ["PVTI_I_parent_5", "PVTI_I_child_5"]);
  });
});
