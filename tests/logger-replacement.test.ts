import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LogLevel } from "../core/entities/constants/LogLevelConst.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
  Logger,
} from "../core/entities/utility/index.ts";
import {
  CommitSha,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitHubCheckRunApi } from "../src/client/implement/GitHubCheckRunApi.ts";

describe("console.* から Logger への置換", () => {
  it("GitHubCheckRunApi は権限不足を WARN で Logger に記録し既存の戻り値を維持する", async () => {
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
    assert.match(lines[0] ?? "", /Check Run を取得できません/);
    assert.match(lines[0] ?? "", /warn/i);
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
  });
});
