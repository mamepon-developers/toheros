import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  CONFIG_PATH_CANDIDATES,
  PREVIOUS_CONFIG_PATH,
} from "../core/entities/constants/index.ts";
import { AppError } from "../core/entities/errors/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
  type ILogger,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import type { TemplateVariablesVo } from "../core/entities/vo/index.ts";
import { RepositorySlug, TextVo } from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubRepositoryFileApi } from "../src/client/implement/GitHubRepositoryFileApi.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { PrMergeLogic } from "../src/logic/implement/PrMergeLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { ActionOutputPresenter } from "../src/presenter/implement/ActionOutputPresenter.ts";
import { IssuePresenter } from "../src/presenter/implement/IssuePresenter.ts";
import { RouterConfigSource } from "../src/router/implement/shared/RouterConfigSource.ts";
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
  readonly parentConfig?: Readonly<Record<string, unknown>> | null;
  readonly parentFiles?: Readonly<Record<string, string | number>>;
  readonly childAiLabel?: string;
  readonly stageConfigPath?: string;
  readonly ownBacklog?: number;
  readonly discoverOnly?: boolean;
  readonly listError?: number;
  readonly createError?: number;
}

/** 実物の Loader / Handler / IssuePresenter / GitHubIssueApi / GitHubRepositoryFileApi を HTTP だけモックして実行する。 */
async function run(options: Options = {}) {
  const {
      parents = [PARENT],
      parentIssues = [],
      parentConfig = { repositories: { children: [{ slug: SELF }] } },
      parentFiles = parentConfig === null
        ? {}
        : { [PREVIOUS_CONFIG_PATH]: JSON.stringify(parentConfig) },
      childAiLabel,
      stageConfigPath,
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

  const fail: (status: number) => never = (status) => {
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
      const contentsPrefix = `/repos/${repository}/contents/`;
      if (path.startsWith(contentsPrefix)) {
        const filePath = path
          .slice(contentsPrefix.length)
          .split("/")
          .map(decodeURIComponent)
          .join("/");
        const entry = parentFiles[filePath];
        if (entry === undefined) fail(404);
        if (typeof entry === "number") fail(entry);
        return {
          type: "file",
          encoding: "base64",
          content: Buffer.from(entry, "utf8").toString("base64"),
        };
      }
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
  const fileApi = new GitHubRepositoryFileApi(http);
  const config = configLogic.normalizeConfig({
    ...(childAiLabel !== undefined ? { aiLabel: childAiLabel } : {}),
    ...(parents.length > 0
      ? { repositories: { parents: parents.map((slug) => ({ slug })) } }
      : {}),
  });

  const env = {
    ...(discoverOnly ? { STAGE_DISCOVER_ONLY: "true" } : {}),
    ...(stageConfigPath !== undefined
      ? { STAGE_CONFIG_PATH: stageConfigPath }
      : {}),
  };
  const remoteConfigSource = new RouterConfigSource(
    configLogic,
    {} as never,
    {} as never,
    {} as never,
    env,
    undefined,
    fileApi,
  );
  const loader = new DeployAndDiscoverContextLoader(
    {
      repo: () => new RepositorySlug(SELF),
      loadConfig: () => config,
      loadRemoteConfig: (r: RepositorySlug) =>
        remoteConfigSource.loadRemoteConfig(r),
      readEventPayload: () => null,
      runUrl: () => "http://run",
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    issueApi,
    env,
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
    const parentReads = reads.filter((p) => !p.startsWith(`/repos/${SELF}/`));
    return {
      result,
      created,
      warnings,
      summary,
      prompts,
      parentReads,
      parentContentReads: parentReads.filter((p) => p.includes("/contents/")),
      parentIssueReads: parentReads.filter((p) => p.includes("/issues")),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const discovered = (
  from: string,
  count: number,
  labels: string[] = ["AI", "ai-discovered"],
): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    title: `${from} ${i}`,
    body: `Discovered-From: ${from}`,
    labels,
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

  it("登録済みの子の slug は大文字・小文字が違っても親に起票される", async () => {
    const r = await run({
      parentConfig: { repositories: { children: [{ slug: "Owner/CHILD" }] } },
    });
    assert.equal(r.created.length, 1);
    assert.equal(r.created[0]?.repository, PARENT);
    assert.deepEqual(r.warnings, []);
  });

  it("親が複数なら先頭の親だけを対象にする", async () => {
    const r = await run({ parents: ["owner/first", "owner/second"] });
    assert.deepEqual(
      r.created.map((c) => c.repository),
      ["owner/first"],
    );
    assert.ok(r.parentReads.every((p) => p.startsWith("/repos/owner/first/")));
  });

  it("未登録の子からは親の Issue も Claude も実行せず、親にも子にも起票せず警告と summary を出して成功する", async () => {
    for (const parentConfig of [
      {},
      { repositories: { role: "parent", children: [] } },
      { repositories: { children: [{ slug: "other/child" }] } },
      { repositories: { children: [{ slug: "owner/other" }] } },
      { repositories: { children: [{ slug: "owner/chil" }] } },
      { repositories: { children: [{ slug: "owner/child2" }] } },
    ]) {
      const r = await run({ parentConfig });
      assert.ok(r.result.success);
      assert.equal(r.result.data?.discoveredIssueNumber, null);
      assert.deepEqual(r.created, []);
      assert.deepEqual(r.parentIssueReads, []);
      assert.deepEqual(r.prompts, []);
      assert.equal(r.warnings.length, 1);
      for (const text of [r.warnings[0] ?? "", r.summary]) {
        assert.ok(text.includes(PARENT) && text.includes(SELF));
        assert.ok(text.includes("未登録"));
        assert.ok(!text.includes(SECRET));
      }
    }
  });

  it("親の設定を読めない場合は親の Issue も Claude も実行せず、秘密情報を含まない警告と summary を出して成功する", async () => {
    for (const parentFiles of [
      {},
      { [PREVIOUS_CONFIG_PATH]: `{ broken json ${SECRET}` },
      { [PREVIOUS_CONFIG_PATH]: 401 },
      { [PREVIOUS_CONFIG_PATH]: 403 },
      { [PREVIOUS_CONFIG_PATH]: 500 },
      {
        [PREVIOUS_CONFIG_PATH]: JSON.stringify({
          repositories: { children: [{ slug: SELF }] },
          loop: { discoveredFromChildren: { aiLabel: "false" } },
        }),
      },
      {
        [PREVIOUS_CONFIG_PATH]: JSON.stringify({
          repositories: { children: [{ slug: SELF }] },
          loop: { discoveredFromChildren: SECRET },
        }),
      },
    ] as ReadonlyArray<Readonly<Record<string, string | number>>>) {
      const r = await run({ parentFiles });
      assert.ok(r.result.success);
      assert.equal(r.result.data?.discoveredIssueNumber, null);
      assert.deepEqual(r.created, []);
      assert.deepEqual(r.parentIssueReads, []);
      assert.deepEqual(r.prompts, []);
      assert.equal(r.warnings.length, 1);
      for (const text of [r.warnings[0] ?? "", r.summary]) {
        assert.ok(text.includes(PARENT) && text.includes(SELF));
        assert.ok(text.includes("設定を読めない"));
        assert.ok(!text.includes(SECRET));
      }
    }
  });

  it("親の設定ファイルは CONFIG_PATH_CANDIDATES の順にフォールバックし、子の STAGE_CONFIG_PATH は使わない", async () => {
    const [first, second, third] = CONFIG_PATH_CANDIDATES;
    assert.ok(first && second && third);
    const valid = JSON.stringify({
      repositories: { children: [{ slug: SELF }] },
    });

    // 全候補 404 の場合は CONFIG_PATH_CANDIDATES の順にすべて試す（STAGE_CONFIG_PATH は読まない）
    const rNone = await run({
      parentFiles: { ".github/custom-child.json": valid },
      stageConfigPath: ".github/custom-child.json",
    });
    assert.deepEqual(
      rNone.parentContentReads,
      CONFIG_PATH_CANDIDATES.map((p) => `/repos/${PARENT}/contents/${p}`),
    );
    assert.deepEqual(rNone.created, []);

    // 3 番目の候補だけ存在する場合は 1 -> 2 -> 3 の順に読んで成功する
    const rThird = await run({
      parentFiles: { [third]: valid },
      stageConfigPath: ".github/custom-child.json",
    });
    assert.deepEqual(rThird.parentContentReads, [
      `/repos/${PARENT}/contents/${first}`,
      `/repos/${PARENT}/contents/${second}`,
      `/repos/${PARENT}/contents/${third}`,
    ]);
    assert.equal(rThird.created.length, 1);

    // 先頭候補が存在するが JSON 破損（または API エラー）の場合は後続候補へ進まず読めない扱いになる
    for (const brokenFirst of [`{${SECRET}`, 500] as const) {
      const rBroken = await run({
        parentFiles: { [first]: brokenFirst, [second]: valid },
      });
      assert.deepEqual(rBroken.parentContentReads, [
        `/repos/${PARENT}/contents/${first}`,
      ]);
      assert.deepEqual(rBroken.created, []);
    }
  });

  it("親の loop.discoveredFromChildren.aiLabel に従って子の aiLabel の付与を切り替える", async () => {
    for (const loop of [{}, { discoveredFromChildren: { aiLabel: true } }]) {
      const rTrue = await run({
        childAiLabel: "AI-CUSTOM",
        parentConfig: {
          loop,
          repositories: { children: [{ slug: SELF }] },
        },
      });
      assert.deepEqual(rTrue.created[0]?.labels, [
        "AI-CUSTOM",
        "ai-discovered",
      ]);
    }

    const rFalse = await run({
      childAiLabel: "AI-CUSTOM",
      parentConfig: {
        loop: { discoveredFromChildren: { aiLabel: false } },
        repositories: { children: [{ slug: SELF }] },
      },
    });
    assert.deepEqual(rFalse.created[0]?.labels, ["ai-discovered"]);
  });

  it("aiLabel: false で起票された AI ラベルなしの Issue も重複判定と発見元ごとの件数上限の対象になる", async () => {
    const parentConfig = {
      loop: { discoveredFromChildren: { aiLabel: false } },
      repositories: { children: [{ slug: SELF }] },
    };

    const rQuota = await run({
      parentConfig,
      parentIssues: discovered(SELF, 2, ["ai-discovered"]),
    });
    assert.deepEqual(rQuota.prompts, []);
    assert.deepEqual(rQuota.created, []);

    const rDup = await run({
      parentConfig,
      parentIssues: [
        {
          number: 1,
          title: TITLE,
          body: `Discovered-From: ${SELF}`,
          labels: ["ai-discovered"],
        },
      ],
    });
    assert.equal(rDup.prompts.length, 1);
    assert.deepEqual(rDup.created, []);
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
    for (const errors of [{ listError: 500 }, { createError: 500 }] as const) {
      await assert.rejects(run(errors), (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.ok(!err.message.includes(SECRET));
        assert.equal(err.cause, undefined);
        return true;
      });
    }
  });
});
