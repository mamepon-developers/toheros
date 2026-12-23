import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { AppError, ErrorCode } from "../core/entities/errors/index.ts";
import { GitHubHttpClient } from "../core/entities/utility/index.ts";
import { RepositorySlug, TextVo } from "../core/entities/vo/index.ts";
import { GitHubRepositoryFileApi } from "../src/client/implement/GitHubRepositoryFileApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";

const TOKEN = "ghs_secret_token";
const SECRET_BODY = "secret-response-body";
const REPO = new RepositorySlug("owner/parent");
const PATH = new TextVo(".github/toheros.config.json");

const setup = (status: number, body: string) => {
  const urls: string[] = [];
  const http = new GitHubHttpClient(TOKEN, {
    maxRetries: 0,
    fetchFn: async (url) => {
      urls.push(String(url));
      return new Response(body, { status });
    },
  });
  return { api: new GitHubRepositoryFileApi(http), urls };
};

const fileBody = (text: string): string =>
  JSON.stringify({
    type: "file",
    encoding: "base64",
    // GitHub は base64 を改行区切りで返す。
    content: Buffer.from(text, "utf8")
      .toString("base64")
      .replace(/.{8}/g, "$&\n"),
  });

const assertSafeError = async (
  promise: Promise<unknown>,
  code: ErrorCode,
): Promise<void> => {
  await assert.rejects(promise, (e: unknown) => {
    assert.ok(e instanceof AppError);
    assert.equal(e.code, code);
    assert.equal(e.cause, undefined);
    const dumped = inspect(e, { depth: null });
    assert.ok(!dumped.includes(SECRET_BODY));
    assert.ok(!dumped.includes(TOKEN));
    return true;
  });
};

describe("GitHubRepositoryFileApi", () => {
  it("ref なしの Contents API から UTF-8 の文字列を読む", async () => {
    const text = '{"language":"日本語の設定"}\n';
    const { api, urls } = setup(200, fileBody(text));
    const result = await api.readDefaultBranchFile(REPO, PATH);
    assert.equal(result?.getValue(), text);
    assert.deepEqual(urls, [
      "https://api.github.com/repos/owner/parent/contents/.github/toheros.config.json",
    ]);
  });

  it("404 は null を返す", async () => {
    const { api } = setup(404, SECRET_BODY);
    assert.equal(await api.readDefaultBranchFile(REPO, PATH), null);
  });

  for (const [name, status, body, code] of [
    ["401", 401, SECRET_BODY, ErrorCode.Unauthorized],
    ["403", 403, SECRET_BODY, ErrorCode.Unauthorized],
    [
      "403 レート制限",
      403,
      `API rate limit exceeded ${SECRET_BODY}`,
      ErrorCode.ExternalServiceError,
    ],
    ["429", 429, SECRET_BODY, ErrorCode.ExternalServiceError],
    ["500", 500, SECRET_BODY, ErrorCode.ExternalServiceError],
    ["JSON でない応答", 200, SECRET_BODY, ErrorCode.ExternalServiceError],
    [
      "ディレクトリ応答",
      200,
      JSON.stringify([{ type: "file", name: SECRET_BODY }]),
      ErrorCode.ExternalServiceError,
    ],
    [
      "base64 でない応答",
      200,
      JSON.stringify({ type: "file", encoding: "none", content: SECRET_BODY }),
      ErrorCode.ExternalServiceError,
    ],
    [
      "ファイルでない応答",
      200,
      JSON.stringify({ type: "symlink", target: SECRET_BODY }),
      ErrorCode.ExternalServiceError,
    ],
  ] as const) {
    it(`${name} は本文やトークンを含まない AppError になる`, async () => {
      const { api } = setup(status, body);
      await assertSafeError(api.readDefaultBranchFile(REPO, PATH), code);
    });
  }

  it("親ディレクトリ参照を含むパスはリクエストせずに拒否する", async () => {
    const { api, urls } = setup(200, fileBody("x"));
    await assertSafeError(
      api.readDefaultBranchFile(REPO, new TextVo("../../issues")),
      ErrorCode.ValidationError,
    );
    assert.deepEqual(urls, []);
  });

  it("DI コンテナから解決できる", () => {
    assert.ok(
      createContainer({}).get(DI_TYPES.ClientRepositoryFileApi) instanceof
        GitHubRepositoryFileApi,
    );
  });
});
