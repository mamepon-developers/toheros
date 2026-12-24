import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError, ErrorCode } from "../core/entities/errors/index.ts";
import { getMessages, SUPPORTED_LOCALES } from "../core/entities/i18n/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  FlagVo,
  ItemStateVo,
  LabelName,
  RepositorySlug,
  TextVo,
  TitleVo,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { DiscoveryLogic } from "../src/logic/implement/DiscoveryLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const kanban = new KanbanLogic();
const risk = new RiskLogic(kanban);
const logic = new DiscoveryLogic();
const self = new RepositorySlug("Owner/child");
const other = new RepositorySlug("owner/other");
const scope = TrackerScopeVo.github("owner/parent");

describe("発見元の表記", () => {
  it("起票先は親の先頭、親がなければ自リポジトリになる", () => {
    const first = new RepositorySlug("owner/p1");
    const second = new RepositorySlug("owner/p2");
    const resolve = (parents: RepositorySlug[]) =>
      logic.resolveDiscoveryTargetRepository(
        { parents: parents.map((slug) => ({ slug })) },
        self,
      );
    assert.equal(resolve([first]), first);
    assert.equal(resolve([first, second]), first);
    assert.equal(resolve([]), self);
    assert.equal(logic.resolveDiscoveryTargetRepository(undefined, self), self);
  });

  it("生成した本文と全ロケールの作成者メモ経由の本文から抽出できる", () => {
    const body = logic.buildDiscoveredIssueBody(new BodyVo("詳細"), self);
    assert.ok(body.split("\n").includes("Discovered-From: Owner/child"));
    assert.ok(logic.extractDiscoveredFrom(new BodyVo(body))?.equals(self));
    for (const locale of SUPPORTED_LOCALES) {
      const rewritten = `## 見出し\n\n${getMessages(locale).specAuthorNotesBlock(body)}`;
      assert.ok(
        logic.extractDiscoveredFrom(new BodyVo(rewritten))?.equals(self),
        String(locale),
      );
    }
  });

  it("文中の言及や HTML コメント内は抽出しない", () => {
    for (const body of [
      "本文に Discovered-From: owner/child と書く",
      "<!-- \nDiscovered-From: owner/child\n-->",
      "Discovered-From: owner/..",
      "",
    ])
      assert.equal(logic.extractDiscoveredFrom(new BodyVo(body)), null, body);
  });

  it("同じ子が起票した件数だけを大文字小文字を区別せず数える", () => {
    const bodies = [
      new BodyVo(logic.buildDiscoveredIssueBody(new BodyVo("a"), self)),
      new BodyVo("Discovered-From: owner/CHILD\r\n"),
      new BodyVo(logic.buildDiscoveredIssueBody(new BodyVo("b"), other)),
      new BodyVo("発見元なし"),
      null,
    ];
    assert.equal(logic.countIssuesDiscoveredFrom(bodies, self), 2);
  });

  it("正規化後に同じタイトルを重複と判定する", () => {
    const existing = [new TitleVo("Fix  the Bug")];
    assert.equal(
      logic.isDuplicateIssueTitle(new TextVo("  fix the\tbug "), existing),
      true,
    );
    assert.equal(
      logic.isDuplicateIssueTitle(new TextVo("fix the bugs"), existing),
      false,
    );
  });
});

describe("発見元の行だけの本文", () => {
  const only = new BodyVo("<!-- memo -->\nDiscovered-From: owner/child\n");

  it("空とみなし、AI ラベル付与で仕様策定の対象になる", () => {
    assert.equal(risk.isIssueBodyEmptyOrCommentsOnly(only), true);
    const result = risk.evaluateSpecWriteEligibility({
      eventAction: "labeled",
      issueState: ItemStateVo.Open,
      issueBody: only,
      currentLabels: [new LabelName("AI")],
    });
    assert.equal(result.eligible, true);
  });

  it("他の文章が加わった本文は空とみなさない", () => {
    assert.equal(
      risk.isIssueBodyEmptyOrCommentsOnly(
        new BodyVo(`${only.getValue()}\n修正してください`),
      ),
      false,
    );
  });
});

const makeApi = (rest: (path: string) => unknown) =>
  new GitHubIssueApi({
    rest: async (path: string) => rest(path),
  } as unknown as IGitHubHttpClient);

const failWith = (status: number, detail = "denied") =>
  makeApi(() => {
    throw new GitHubHttpError(`failed (${status}): ${detail}`, status);
  });

const operations = (api: GitHubIssueApi) => [
  () => api.listByLabels(scope),
  () => api.create(scope, { title: new TitleVo("t") }),
];

describe("GitHubIssueApi の権限エラー変換", () => {
  it("401 / 403 / 404 を AppError に変換し、応答本文を含めない", async () => {
    for (const [status, code] of [
      [401, ErrorCode.Unauthorized],
      [403, ErrorCode.Unauthorized],
      [404, ErrorCode.NotFound],
    ] as const) {
      for (const run of operations(failWith(status, "ghs_secret"))) {
        await assert.rejects(run(), (e: unknown) => {
          assert.ok(e instanceof AppError);
          assert.ok(!(e instanceof GitHubHttpError));
          assert.equal(e.code, code);
          assert.ok(!e.message.includes("ghs_secret"));
          return true;
        });
      }
    }
  });

  it("レート制限の 403 と 5xx は変換しない", async () => {
    for (const api of [
      failWith(403, "API rate limit exceeded"),
      failWith(403, "You have exceeded a secondary rate limit"),
      failWith(500),
    ])
      for (const run of operations(api))
        await assert.rejects(run(), GitHubHttpError);
  });
});

describe("GitHubIssueApi の全ページ取得", () => {
  const rows = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      number: from + i,
      ...((from + i) % 2 === 0 ? { pull_request: {} } : {}),
    }));

  it("PR を除外する前の件数で次ページを判定する", async () => {
    const paths: string[] = [];
    const api = makeApi((path) => {
      paths.push(path);
      return path.endsWith("&page=1") ? rows(1, 100) : rows(101, 30);
    });
    const issues = await api.listByLabels(scope, {
      allPages: new FlagVo(true),
    });
    assert.equal(issues.length, 65);
    assert.deepEqual(paths, [
      "/repos/owner/parent/issues?state=open&per_page=100&page=1",
      "/repos/owner/parent/issues?state=open&per_page=100&page=2",
    ]);
  });

  it("指定しない場合は 1 回だけ取得する", async () => {
    const paths: string[] = [];
    const api = makeApi((path) => {
      paths.push(path);
      return rows(1, 100);
    });
    assert.equal((await api.listByLabels(scope)).length, 50);
    assert.deepEqual(paths, ["/repos/owner/parent/issues?state=open"]);
  });
});
