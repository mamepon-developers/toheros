import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
  type ILogger,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import type { TemplateVariablesVo } from "../core/entities/vo/index.ts";
import { RepositorySlug, TextVo } from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { PrMergeLogic } from "../src/logic/implement/PrMergeLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { ActionOutputPresenter } from "../src/presenter/implement/ActionOutputPresenter.ts";
import { IssuePresenter } from "../src/presenter/implement/IssuePresenter.ts";
import { DeployAndDiscoverContextLoader } from "../src/router/implement/stages/DeployAndDiscoverContextLoader.ts";

const SELF = "owner/child";
const PARENT = "owner/parent";
const SECRET = "ghs_secret_response_body";
const TITLE = "refactor: improve the loop";

const kanbanLogic = new KanbanLogic();
const prMergeLogic = new PrMergeLogic(
  new RiskLogic(kanbanLogic),
  kanbanLogic,
  new DiffGuardrailLogic(),
);
const configLogic = new ConfigLogic(new BranchLogic());

type Row = {
  number: number;
  title: string;
  body?: string;
  labels?: string[];
};

interface Options {
  readonly parents?: readonly string[];
  readonly parentIssues?: readonly Row[];
  readonly ownBacklog?: number;
  readonly discoverOnly?: boolean;
  readonly listError?: number;
  readonly createError?: number;
}

/** 実物の Loader / Handler / IssuePresenter / GitHubIssueApi を HTTP だけモックして実行する。 */
async function run(options: Options = {}) {
  const {
      parents = [PARENT],
      parentIssues = [],
      ownBacklog = 0,
      discoverOnly = true,
    } = options,
    dir = mkdtempSync(join(tmpdir(), "parent-filing-")),
    summaryPath = join(dir, "summary.md"),
    reads: string[] = [],
    created: Array<{
      repository: string;
      title: string;
      body: string;
      labels: string[];
    }> = [],
    warnings: string[] = [],
    prompts: string[] = [];

  const fail = (status: number) => {
    throw new GitHubHttpError(`failed (${status}): ${SECRET}`, status);
  };
  const http = {
    rest: async (path: string, init?: { method?: string; body?: string }) => {
      const repository = path.split("/").slice(2, 4).join("/");
      if (init?.method === "POST") {
        if (options.createError) fail(options.createError);
        const input = JSON.parse(init.body ?? "{}");
        created.push({ repository, ...input });
        return { id: 1, node_id: "N", number: 900, html_url: "u" };
      }
      reads.push(path);
      if (repository !== SELF) {
        if (options.listError) fail(options.listError);
        return parentIssues.map((r) => ({ state: "open", ...r }));
      }
      return path.includes("labels=")
        ? Array.from({ length: ownBacklog }, (_, i) => ({ number: i + 1 }))
        : [{ number: 1, title: "own recent title" }];
    },
  } as unknown as IGitHubHttpClient;
  const issueApi = new GitHubIssueApi(http);
  const config = configLogic.normalizeConfig(
    parents.length > 0
      ? { repositories: { parents: parents.map((slug) => ({ slug })) } }
      : {},
  );

  const loader = new DeployAndDiscoverContextLoader(
    {
      repo: () => new RepositorySlug(SELF),
      loadConfig: () => config,
      readEventPayload: () => null,
      runUrl: () => "http://run",
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    issueApi,
    {
      ...(discoverOnly ? { STAGE_DISCOVER_ONLY: "true" } : {}),
    },
    undefined,
    prMergeLogic,
    { stepSummaryFilePath: () => new TextVo(summaryPath) } as never,
  );
  const handler = new DeployAndDiscoverHandler(
    configLogic,
    prMergeLogic,
    {
      runJson: async (input: { variables: TemplateVariablesVo }) => {
        prompts.push(input.variables.toPlain().RECENT_ISSUES_LIST ?? "");
        return { should_create: true, reason: "r", title: TITLE };
      },
    } as never,
    new IssuePresenter(
      {} as never,
      { ensureLabel: async () => {} } as never,
      issueApi,
      {} as never,
    ),
    {} as never,
    new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
    {} as never,
    {} as never,
    { warn: (m: string) => warnings.push(m) } as unknown as ILogger,
    new ActionOutputPresenter(),
  );

  try {
    const result = await handler.handle({
      ...(await loader.load()),
      // 通常実行（discoverOnly 以外）ではデプロイ検証を省いて起票条件だけを確認する。
      skipDeployVerification: true,
    });
    let summary = "";
    try {
      summary = readFileSync(summaryPath, "utf8");
    } catch {}
    return {
      result,
      created,
      warnings,
      summary,
      prompts,
      parentReads: reads.filter((p) => !p.startsWith(`/repos/${SELF}/`)),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const discovered = (from: string, count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    title: `${from} ${i}`,
    body: `Discovered-From: ${from}`,
    labels: ["AI", "ai-discovered"],
  }));

describe("DeployAndDiscover の親リポジトリ起票", () => {
  it("親がなければ自リポジトリに本文なしで起票し、親は読まない", async () => {
    const r = await run({ parents: [] });
    assert.deepEqual(r.created, [
      {
        repository: SELF,
        title: TITLE,
        body: "",
        labels: ["AI", "ai-discovered"],
      },
    ]);
    assert.deepEqual(r.parentReads, []);
    assert.deepEqual(r.prompts, ["- own recent title"]);
  });

  it("親がなければ自リポジトリの backlog 件数で上限を判定する", async () => {
    const r = await run({ parents: [], ownBacklog: 2 });
    assert.deepEqual(r.created, []);
    assert.deepEqual(r.prompts, []);
  });

  it("親が 1 件なら親にだけ発見元付きで起票する（discover-only）", async () => {
    const r = await run({
      // 自リポジトリの backlog は親起票の上限に影響しない。
      ownBacklog: 5,
      parentIssues: [{ number: 1, title: "parent title" }],
    });
    assert.deepEqual(r.created, [
      {
        repository: PARENT,
        title: TITLE,
        body: `Discovered-From: ${SELF}`,
        labels: ["AI", "ai-discovered"],
      },
    ]);
    assert.deepEqual(r.prompts, ["- parent title"]);
    assert.ok(r.result.success);
    assert.equal(r.result.data?.discoveredIssueNumber?.getValue(), 900);
  });

  it("親が複数なら先頭の親だけを対象にする", async () => {
    const r = await run({ parents: ["owner/first", "owner/second"] });
    assert.deepEqual(
      r.created.map((c) => c.repository),
      ["owner/first"],
    );
    assert.ok(r.parentReads.every((p) => p.startsWith("/repos/owner/first/")));
  });

  it("親に同じタイトルの open な Issue があれば起票しない（プロンプト上限外も対象）", async () => {
    const r = await run({
      parentIssues: [
        ...Array.from({ length: 30 }, (_, i) => ({
          number: i + 1,
          title: `other ${i}`,
        })),
        { number: 31, title: `  ${TITLE.toUpperCase()} ` },
      ],
    });
    assert.deepEqual(r.created, []);
    assert.equal(r.prompts[0]?.split("\n").length, 25);
  });

  it("同じ子の起票数が上限に達したら Claude を起動せず起票しない", async () => {
    const r = await run({ parentIssues: discovered(SELF, 2) });
    assert.deepEqual(r.prompts, []);
    assert.deepEqual(r.created, []);
  });

  it("他の子や ai-discovered のない Issue は上限に数えない", async () => {
    const r = await run({
      parentIssues: [
        ...discovered("owner/sibling", 3),
        ...discovered(SELF, 1),
        { number: 10, title: "manual", body: `Discovered-From: ${SELF}` },
      ],
    });
    assert.equal(r.created.length, 1);
  });

  it("起動条件を満たさない場合は親を読まない", async () => {
    const r = await run({ discoverOnly: false });
    assert.deepEqual(r.parentReads, []);
    assert.deepEqual(r.created, []);
  });

  for (const [label, errors] of [
    ["読み取り", { listError: 404 }],
    ["起票", { createError: 403 }],
  ] as const)
    it(`親の${label}が権限エラーなら警告と summary を出して成功する`, async () => {
      const r = await run(errors);
      assert.ok(r.result.success);
      assert.equal(r.result.data?.discoveredIssueNumber, null);
      assert.deepEqual(r.created, []);
      assert.equal(r.prompts.length, "listError" in errors ? 0 : 1);
      assert.equal(r.warnings.length, 1);
      for (const text of [r.warnings[0] ?? "", r.summary]) {
        assert.ok(text.includes(PARENT) && text.includes(SELF));
        assert.match(text, /NOT_FOUND|UNAUTHORIZED/);
        assert.ok(!text.includes(SECRET));
      }
    });

  it("権限以外のエラーは握りつぶさない", async () => {
    await assert.rejects(run({ listError: 500 }), GitHubHttpError);
    await assert.rejects(run({ createError: 500 }), GitHubHttpError);
  });
});
