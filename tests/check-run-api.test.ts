import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../core/entities/utility/index.ts";
import {
  CommitSha,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitHubCheckRunApi } from "../src/client/implement/GitHubCheckRunApi.ts";

const repo = new RepositorySlug("o/r"),
  sha = new CommitSha("a".repeat(40));
const httpOf = (
  handler: (path: string, init: RequestInit) => unknown,
): IGitHubHttpClient =>
  ({
    async rest<T>(path: string, init: RequestInit = {}): Promise<T> {
      return handler(path, init) as T;
    },
  }) as unknown as IGitHubHttpClient;

describe("GitHubCheckRunApi", () => {
  it("listForRef が app 情報付きの DTO を返す", async () => {
    const api = new GitHubCheckRunApi(
      httpOf(() => ({
        check_runs: [
          {
            name: "toheros/revision",
            external_id: "10",
            conclusion: "success",
            app: { id: 7, slug: "toheros" },
          },
        ],
      })),
    );
    const [run] = await api.listForRef(repo, sha);
    assert.equal(run?.name.getValue(), "toheros/revision");
    assert.equal(run?.externalId?.getValue(), "10");
    assert.equal(run?.app?.id?.getValue(), 7);
  });

  it("create が completed の Check Run を POST する", async () => {
    let seen: { path: string; body: Record<string, unknown> } | null = null;
    const api = new GitHubCheckRunApi(
      httpOf((path, init) => {
        seen = { path, body: JSON.parse(String(init.body)) };
        return {};
      }),
    );
    const ok = await api.create(repo, {
      name: new TextVo("toheros/revision"),
      headSha: sha,
      externalId: new TextVo("10"),
      conclusion: new TextVo("success"),
      title: new TextVo("t"),
      summary: new TextVo("s"),
    });
    assert.equal(ok, true);
    const call = seen as unknown as {
      path: string;
      body: Record<string, unknown>;
    };
    assert.equal(call.path, "/repos/o/r/check-runs");
    assert.equal(call.body.external_id, "10");
    assert.equal(call.body.status, "completed");
  });

  it("checks: write 未付与（403）でも例外にせず false / 空配列で動作する", async () => {
    const api = new GitHubCheckRunApi(
      httpOf(() => {
        throw new GitHubHttpError("Resource not accessible", 403);
      }),
    );
    const orig = console.warn;
    console.warn = () => {};
    try {
      assert.deepEqual(await api.listForRef(repo, sha), []);
      assert.equal(
        await api.create(repo, {
          name: new TextVo("toheros/gate2"),
          headSha: sha,
          conclusion: new TextVo("success"),
          title: new TextVo("t"),
          summary: new TextVo("s"),
        }),
        false,
      );
    } finally {
      console.warn = orig;
    }
  });

  it("403/404 以外のエラーは再送出する", async () => {
    const api = new GitHubCheckRunApi(
      httpOf(() => {
        throw new GitHubHttpError("boom", 500);
      }),
    );
    await assert.rejects(api.listForRef(repo, sha));
  });
});
