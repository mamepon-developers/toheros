import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../core/entities/errors/index.ts";
import { GitHubCheckRunApi } from "../src/client/implement/GitHubCheckRunApi.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "../src/client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "../src/client/implement/GitHubProjectBoardApi.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import { GitHubPullRequestLabelApi } from "../src/client/implement/GitHubPullRequestLabelApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildBaseContainer,
  resolveTrackerProvider,
} from "../src/di.config.ts";

describe("tracker.provider による Composition Root 切替", () => {
  it("github 指定では GitHub* アダプタが解決される", () => {
    const c = buildBaseContainer({}, "github");
    assert.ok(c.get(DI_TYPES.ClientLabelApi) instanceof GitHubLabelApi);
    assert.ok(c.get(DI_TYPES.ClientIssueApi) instanceof GitHubIssueApi);
    assert.ok(c.get(DI_TYPES.ClientBoardApi) instanceof GitHubProjectBoardApi);
  });

  it("未指定（設定なし）でも github と同じバインドになる", () => {
    const c = buildBaseContainer({ STAGE_CONFIG_PATH: "/nonexistent.json" });
    assert.ok(c.get(DI_TYPES.ClientIssueApi) instanceof GitHubIssueApi);
    assert.equal(
      resolveTrackerProvider({ STAGE_CONFIG_PATH: "/nonexistent.json" }),
      "github",
    );
  });

  it("jira 指定では GitHub にフォールバックせず AppError で失敗する", () => {
    assert.throws(() => buildBaseContainer({}, "jira"), AppError);
  });

  it("PR ラベル・PR・Check Run のバインドは GitHub 固定", () => {
    const c = buildBaseContainer({}, "github");
    assert.ok(
      c.get(DI_TYPES.ClientPullRequestLabelApi) instanceof
        GitHubPullRequestLabelApi,
    );
    assert.ok(
      c.get(DI_TYPES.ClientPullRequestApi) instanceof GitHubPullRequestApi,
    );
    assert.ok(c.get(DI_TYPES.ClientCheckRunApi) instanceof GitHubCheckRunApi);
  });
});
