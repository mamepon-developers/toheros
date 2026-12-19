import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LogLevel } from "../core/entities/constants/LogLevelConst.ts";
import { ErrorCode } from "../core/entities/errors/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
  type IShellExecutor,
  type ITemplateRenderer,
  Logger,
} from "../core/entities/utility/index.ts";
import {
  CommitSha,
  IssueNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitHubCheckRunApi } from "../src/client/implement/GitHubCheckRunApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import { GitHubWorkflowDispatchApi } from "../src/client/implement/GitHubWorkflowDispatchApi.ts";
import type { IClientCheckRunApi } from "../src/client/interfaces/IClientCheckRunApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { PullRequestPresenter } from "../src/presenter/implement/PullRequestPresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";

const parseWarnRecord = (line: string) =>
  JSON.parse(line.replace(/^::warning::/, "")) as {
    level: string;
    message: string;
    error?: { code?: string; message?: string; cause?: string };
  };

describe("console.* から Logger への置換", () => {
  it("GitHubCheckRunApi は権限不足を AppError の code と cause 付き WARN で記録し既存の戻り値を維持する", async () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    const http = {
      async rest() {
        throw new GitHubHttpError("forbidden", 403);
      },
    } as unknown as IGitHubHttpClient;
    const api = new GitHubCheckRunApi(http, logger);
    const runs = await api.listForRef(
      new RepositorySlug("o/r"),
      new CommitSha("a".repeat(40)),
    );
    assert.deepEqual(runs, []);
    assert.equal(lines.length, 1);
    const rec1 = parseWarnRecord(lines[0] ?? "");
    assert.equal(rec1.level, "WARN");
    assert.match(rec1.message, /Check Run を取得できません/);
    assert.equal(rec1.error?.code, ErrorCode.Unauthorized);
    assert.equal(rec1.error?.cause, "forbidden");

    const created = await api.create(new RepositorySlug("o/r"), {
      name: new TextVo("n"),
      headSha: new CommitSha("a".repeat(40)),
      externalId: null,
      conclusion: new TextVo("success"),
      title: new TextVo("t"),
      summary: new TextVo("s"),
    } as never);
    assert.equal(created, false);
    assert.equal(lines.length, 2);
    const rec2 = parseWarnRecord(lines[1] ?? "");
    assert.equal(rec2.error?.code, ErrorCode.Unauthorized);
    assert.equal(rec2.error?.cause, "forbidden");
  });

  it("GitHubProjectBoardApi / PullRequestPresenter / GitHubWorkflowDispatchApi も Logger で code・cause や INFO を記録する", async () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    const boardApi = new GitHubProjectBoardApi(
      {
        async graphql(q: string) {
          if (q.includes("unarchiveProjectV2Item")) {
            throw new Error("graphql unarchive denied");
          }
          return {
            node: {
              projectItems: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  {
                    id: "PVTI_1",
                    isArchived: true,
                    project: { id: "PVT_1" },
                  },
                ],
              },
            },
          };
        },
      } as unknown as IGitHubHttpClient,
      logger,
    );
    const itemId = await boardApi.findItemId(
      new TextVo("PVT_1"),
      new TextVo("I_1"),
    );
    assert.equal(itemId?.getValue(), "PVTI_1");
    const boardRec = parseWarnRecord(lines[0] ?? "");
    assert.equal(boardRec.error?.code, ErrorCode.ExternalServiceError);
    assert.equal(boardRec.error?.cause, "graphql unarchive denied");

    const presenter = new PullRequestPresenter(
      {} as ITemplateRenderer,
      {} as IShellExecutor,
      {} as IKanbanPresenter,
      {} as IClientPullRequestApi,
      {} as IClientLabelApi,
      {
        async create() {
          throw new Error("check run boom");
        },
      } as unknown as IClientCheckRunApi,
      undefined,
      logger,
    );
    const recorded = await presenter.recordCheckRun(new RepositorySlug("o/r"), {
      name: new TextVo("n"),
      headSha: new CommitSha("a".repeat(40)),
      externalId: null,
      conclusion: new TextVo("success"),
      title: new TextVo("t"),
      summary: new TextVo("s"),
    } as never);
    assert.equal(recorded, false);
    const prRec = parseWarnRecord(lines[1] ?? "");
    assert.equal(prRec.error?.code, ErrorCode.ExternalServiceError);
    assert.equal(prRec.error?.cause, "check run boom");

    const dispatchApi = new GitHubWorkflowDispatchApi(
      {
        async rest(path: string) {
          if (path === "/repos/o/r") return { default_branch: "main" };
          return null;
        },
      } as unknown as IGitHubHttpClient,
      logger,
    );
    const branch = await dispatchApi.dispatchParentAdvance({
      repository: new RepositorySlug("o/r"),
      parentIssueNumber: new IssueNumber(42),
    });
    assert.equal(branch.getValue(), "main");
    const infoRec = JSON.parse(lines[2] ?? "") as {
      level: string;
      message: string;
    };
    assert.equal(infoRec.level, "INFO");
    assert.match(infoRec.message, /Dispatched advance-parent/);
  });
});
