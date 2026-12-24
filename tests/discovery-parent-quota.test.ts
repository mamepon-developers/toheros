import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PREVIOUS_CONFIG_PATH } from "../core/entities/constants/index.ts";
import { getMessages, SUPPORTED_LOCALES } from "../core/entities/i18n/index.ts";
import {
  GitHubHttpError,
  type IGitHubHttpClient,
  type ILogger,
  ShellExecutor,
  toCountVoOrNull,
  toOptionalBodyVo,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  CountVo,
  DiscoveryLimitKeyVo,
  RepositorySlug,
  type TemplateVariablesVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitHubIssueApi } from "../src/client/implement/GitHubIssueApi.ts";
import { GitHubRepositoryFileApi } from "../src/client/implement/GitHubRepositoryFileApi.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiscoveryLogic } from "../src/logic/implement/DiscoveryLogic.ts";
import { ActionOutputPresenter } from "../src/presenter/implement/ActionOutputPresenter.ts";
import { IssuePresenter } from "../src/presenter/implement/IssuePresenter.ts";
import { RouterConfigSource } from "../src/router/implement/shared/RouterConfigSource.ts";
import { DeployAndDiscoverContextLoader } from "../src/router/implement/stages/DeployAndDiscoverContextLoader.ts";

const SELF = "owner/child";
const OTHER_CHILD = "owner/other-child";
const PARENT = "owner/parent";
const SECRET = "ghs_secret_parent_config_token";
const REPO_ROOT = join(import.meta.dirname, "..");

const discoveryLogic = new DiscoveryLogic();
const configLogic = new ConfigLogic(new BranchLogic());

describe("ConfigLogic: loop.discoveredFromChildren.maxOpenPerChild / maxOpenTotal", () => {
  it("それぞれ任意で指定でき、両方とも未設定なら discoveredFromChildren は undefined のままになる", () => {
    const empty = configLogic.normalizeConfig({ loop: {} });
    assert.equal(empty.loop.discoveredFromChildren, undefined);

    const perChildOnly = configLogic.normalizeConfig({
      loop: { discoveredFromChildren: { maxOpenPerChild: 2 } },
    });
    assert.equal(
      perChildOnly.loop.discoveredFromChildren?.aiLabel.getValue(),
      true,
    );
    assert.equal(
      perChildOnly.loop.discoveredFromChildren?.maxOpenPerChild?.getValue(),
      2,
    );
    assert.equal(
      perChildOnly.loop.discoveredFromChildren?.maxOpenTotal,
      undefined,
    );

    const totalOnly = configLogic.normalizeConfig({
      loop: { discoveredFromChildren: { maxOpenTotal: 6 } },
    });
    assert.equal(
      totalOnly.loop.discoveredFromChildren?.aiLabel.getValue(),
      true,
    );
    assert.equal(
      totalOnly.loop.discoveredFromChildren?.maxOpenPerChild,
      undefined,
    );
    assert.equal(
      totalOnly.loop.discoveredFromChildren?.maxOpenTotal?.getValue(),
      6,
    );

    const zeroBoth = configLogic.normalizeConfig({
      loop: {
        discoveredFromChildren: {
          aiLabel: false,
          maxOpenPerChild: 0,
          maxOpenTotal: 0,
        },
      },
    });
    assert.equal(
      zeroBoth.loop.discoveredFromChildren?.aiLabel.getValue(),
      false,
    );
    assert.equal(
      zeroBoth.loop.discoveredFromChildren?.maxOpenPerChild?.getValue(),
      0,
    );
    assert.equal(
      zeroBoth.loop.discoveredFromChildren?.maxOpenTotal?.getValue(),
      0,
    );
  });

  it("負数・非整数・文字列・null などの不正値は maxOpenAiBacklogIssues と同じく無視（未設定＝制限なしにフォールバック）する", () => {
    for (const invalid of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "3",
      null,
      {},
      [],
    ]) {
      const cfg = configLogic.normalizeConfig({
        loop: {
          maxOpenAiBacklogIssues: invalid,
          discoveredFromChildren: {
            aiLabel: true,
            maxOpenPerChild: invalid,
            maxOpenTotal: invalid,
          },
        },
      });
      assert.equal(cfg.loop.maxOpenAiBacklogIssues.getValue(), 2);
      assert.equal(cfg.loop.discoveredFromChildren?.maxOpenPerChild, undefined);
      assert.equal(cfg.loop.discoveredFromChildren?.maxOpenTotal, undefined);
    }
  });
});

describe("PrMergeLogic.countDiscoveredIssues", () => {
  it("有効な Discovered-From を持つ本文だけを 1 Issue につき 1 件として数える", () => {
    const childA = new RepositorySlug("owner/child-a");
    const childB = new RepositorySlug("owner/child-b");
    const bodySingle = discoveryLogic.buildDiscoveredIssueBody(
      new BodyVo("詳細"),
      childA,
    );
    const bodyDuplicatedLines = `${bodySingle}\n\n${getMessages("ja").specAuthorNotesBlock(bodySingle)}`;
    const bodies = [
      bodySingle,
      bodyDuplicatedLines,
      discoveryLogic.buildDiscoveredIssueBody(new BodyVo(""), childB),
      "Discovered-From: Owner/Child-C\r\n",
      "<!-- Discovered-From: owner/commented -->",
      "本文中の言及 Discovered-From: owner/prose",
      "Discovered-From: owner/..",
      "発見元を持たない親自身の Issue",
      "",
      null,
      undefined,
    ].map((b) => (b === undefined ? undefined : toOptionalBodyVo(b)));
    assert.equal(discoveryLogic.countDiscoveredIssues(bodies), 4);
  });
});

describe("PrMergeLogic.evaluateParentDiscoveryQuota（純粋関数）", () => {
  const evalPlain = (
    input: Parameters<DiscoveryLogic["evaluateParentDiscoveryQuota"]>[0],
  ) => {
    const frozenInput = Object.freeze({
      ...input,
      ...(input.parentDiscoveredFromChildren
        ? {
            parentDiscoveredFromChildren: Object.freeze({
              ...input.parentDiscoveredFromChildren,
            }),
          }
        : {}),
    });
    const decision = discoveryLogic.evaluateParentDiscoveryQuota(frozenInput);
    return {
      canCreate: decision.canCreate.getValue(),
      remainingCount: decision.remainingCount.getValue(),
      reachedLimits: decision.reachedLimits.map((r) => ({
        name: r.name.getValue(),
        limit: r.limit.getValue(),
        currentCount: r.currentCount.getValue(),
      })),
    };
  };

  it("親が両方とも未設定の場合は子の上限だけが使われる（子の上限 2: 1 件なら起票可、2 件なら不可）", () => {
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(2),
        openPerChildCount: new CountVo(1),
        openTotalCount: new CountVo(10),
      }),
      {
        canCreate: true,
        remainingCount: 1,
        reachedLimits: [],
      },
    );
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(2),
        parentDiscoveredFromChildren: {},
        openPerChildCount: new CountVo(2),
        openTotalCount: new CountVo(2),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.maxOpenAiBacklogIssues",
            limit: 2,
            currentCount: 2,
          },
        ],
      },
    );
  });

  it("子の上限・maxOpenPerChild・maxOpenTotal の各上限について未満・到達・超過を個別に判定する", () => {
    // 子の上限 5、maxOpenPerChild 2、当該の子 2 件 -> 起票しない
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(5),
        parentDiscoveredFromChildren: { maxOpenPerChild: new CountVo(2) },
        openPerChildCount: new CountVo(2),
        openTotalCount: new CountVo(2),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.discoveredFromChildren.maxOpenPerChild",
            limit: 2,
            currentCount: 2,
          },
        ],
      },
    );

    // 子の上限 2、maxOpenPerChild 5、当該の子 2 件 -> 起票しない
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(2),
        parentDiscoveredFromChildren: { maxOpenPerChild: new CountVo(5) },
        openPerChildCount: new CountVo(2),
        openTotalCount: new CountVo(2),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.maxOpenAiBacklogIssues",
            limit: 2,
            currentCount: 2,
          },
        ],
      },
    );

    // maxOpenTotal 3 で合計 3 件の場合、当該の子が 0 件でも起票しない
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(5),
        parentDiscoveredFromChildren: {
          maxOpenPerChild: new CountVo(2),
          maxOpenTotal: new CountVo(3),
        },
        openPerChildCount: new CountVo(0),
        openTotalCount: new CountVo(3),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.discoveredFromChildren.maxOpenTotal",
            limit: 3,
            currentCount: 3,
          },
        ],
      },
    );

    // 子の上限 5、maxOpenPerChild 2、当該の子 1 件、他の子 10 件（合計 11）、maxOpenTotal 未設定 -> 残り 1 件で起票できる
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(5),
        parentDiscoveredFromChildren: { maxOpenPerChild: new CountVo(2) },
        openPerChildCount: new CountVo(1),
        openTotalCount: new CountVo(11),
      }),
      {
        canCreate: true,
        remainingCount: 1,
        reachedLimits: [],
      },
    );

    // 子の上限 5、当該の子 1 件、他の子 2 件（合計 3）、maxOpenTotal 3 -> 起票しない
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(5),
        parentDiscoveredFromChildren: { maxOpenTotal: new CountVo(3) },
        openPerChildCount: new CountVo(1),
        openTotalCount: new CountVo(3),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.discoveredFromChildren.maxOpenTotal",
            limit: 3,
            currentCount: 3,
          },
        ],
      },
    );

    // 超過（currentCount > limit）でも残り 0 件・実際の件数を返す
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(5),
        parentDiscoveredFromChildren: {
          maxOpenPerChild: new CountVo(2),
          maxOpenTotal: new CountVo(4),
        },
        openPerChildCount: new CountVo(3),
        openTotalCount: new CountVo(6),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.discoveredFromChildren.maxOpenPerChild",
            limit: 2,
            currentCount: 3,
          },
          {
            name: "loop.discoveredFromChildren.maxOpenTotal",
            limit: 4,
            currentCount: 6,
          },
        ],
      },
    );
  });

  it("0 は「起票しない」として扱い、複数上限への同時到達では到達したすべての上限を返す", () => {
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(5),
        parentDiscoveredFromChildren: { maxOpenPerChild: new CountVo(0) },
        openPerChildCount: new CountVo(0),
        openTotalCount: new CountVo(0),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.discoveredFromChildren.maxOpenPerChild",
            limit: 0,
            currentCount: 0,
          },
        ],
      },
    );

    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(5),
        parentDiscoveredFromChildren: { maxOpenTotal: new CountVo(0) },
        openPerChildCount: new CountVo(0),
        openTotalCount: new CountVo(0),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: "loop.discoveredFromChildren.maxOpenTotal",
            limit: 0,
            currentCount: 0,
          },
        ],
      },
    );

    // 3 つすべて同時に到達
    assert.deepEqual(
      evalPlain({
        childMaxOpenIssues: new CountVo(2),
        parentDiscoveredFromChildren: {
          maxOpenPerChild: new CountVo(2),
          maxOpenTotal: new CountVo(5),
        },
        openPerChildCount: new CountVo(2),
        openTotalCount: new CountVo(5),
      }),
      {
        canCreate: false,
        remainingCount: 0,
        reachedLimits: [
          {
            name: DiscoveryLimitKeyVo.ChildMaxOpenAiBacklogIssues.getValue(),
            limit: 2,
            currentCount: 2,
          },
          {
            name: DiscoveryLimitKeyVo.ParentMaxOpenPerChild.getValue(),
            limit: 2,
            currentCount: 2,
          },
          {
            name: DiscoveryLimitKeyVo.ParentMaxOpenTotal.getValue(),
            limit: 5,
            currentCount: 5,
          },
        ],
      },
    );
  });

  it("不正値（負数・小数・NaN・Infinity・null）は子上限は既定値 2、親上限は制限なしとして扱う", () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, null]) {
      assert.deepEqual(
        evalPlain({
          childMaxOpenIssues: toCountVoOrNull(bad),
          parentDiscoveredFromChildren: {
            maxOpenPerChild: bad === null ? undefined : new CountVo(bad),
            maxOpenTotal: toCountVoOrNull(bad) ?? undefined,
          },
          openPerChildCount: new CountVo(1),
          openTotalCount: new CountVo(99),
        }),
        {
          canCreate: true,
          remainingCount: 1,
          reachedLimits: [],
        },
      );
    }
  });
});

type MockIssueRow = {
  number: number;
  title: string;
  body?: string;
  state?: "open" | "closed";
  labels?: string[];
  pull_request?: Record<string, never>;
};

interface RunQuotaScenarioOptions {
  readonly parents?: readonly string[];
  readonly childLoop?: Readonly<Record<string, unknown>>;
  readonly parentConfig?: Readonly<Record<string, unknown>> | null;
  readonly parentFiles?: Readonly<Record<string, string | number>>;
  readonly parentIssues?: readonly MockIssueRow[];
  readonly ownBacklog?: number;
  readonly claudeResponse?: unknown;
}

async function runScenario(options: RunQuotaScenarioOptions = {}) {
  const {
      parents = [PARENT],
      childLoop = {},
      parentConfig = { repositories: { children: [{ slug: SELF }] } },
      parentFiles = parentConfig === null
        ? {}
        : { [PREVIOUS_CONFIG_PATH]: JSON.stringify(parentConfig) },
      parentIssues = [],
      ownBacklog = 0,
      claudeResponse = {
        should_create: true,
        reason: "improve coverage",
        title: "test: add parent quota scenario",
      },
    } = options,
    dir = mkdtempSync(join(tmpdir(), "parent-quota-")),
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

  const failHttp: (status: number) => never = (status) => {
    throw new GitHubHttpError(`failed (${status}): ${SECRET}`, status);
  };
  let nextCreatedNumber = 900;
  const http = {
    rest: async (path: string, init?: { method?: string; body?: string }) => {
      const cleanPath = path.split("?")[0] ?? path;
      const repository = cleanPath.split("/").slice(2, 4).join("/");
      if (init?.method === "POST") {
        const input = JSON.parse(init.body ?? "{}");
        created.push({ repository, ...input });
        return {
          id: nextCreatedNumber,
          node_id: `N_${nextCreatedNumber}`,
          number: nextCreatedNumber++,
          html_url: "https://example.test/issue",
        };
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
        if (entry === undefined) failHttp(404);
        if (typeof entry === "number") failHttp(entry);
        return {
          type: "file",
          encoding: "base64",
          content: Buffer.from(entry, "utf8").toString("base64"),
        };
      }
      if (repository !== SELF) {
        const url = new URL(`https://api.github.com${path}`);
        const stateFilter = url.searchParams.get("state") ?? "open";
        const perPage = Number(url.searchParams.get("per_page") ?? "30");
        const page = Number(url.searchParams.get("page") ?? "1");
        const filtered = parentIssues.filter((r) => {
          const st = r.state ?? "open";
          return stateFilter === "all" ? true : st === stateFilter;
        });
        const start = (page - 1) * perPage;
        return filtered.slice(start, start + perPage).map((r) => ({
          state: r.state ?? "open",
          ...r,
        }));
      }
      return path.includes("labels=")
        ? Array.from({ length: ownBacklog }, (_, i) => ({ number: i + 1 }))
        : [{ number: 1, title: "own recent title" }];
    },
  } as unknown as IGitHubHttpClient;

  const issueApi = new GitHubIssueApi(http);
  const fileApi = new GitHubRepositoryFileApi(http);
  const config = configLogic.normalizeConfig({
    loop: childLoop,
    ...(parents.length > 0
      ? { repositories: { parents: parents.map((slug) => ({ slug })) } }
      : {}),
  });
  const env = { STAGE_DISCOVER_ONLY: "true" };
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
    discoveryLogic,
    undefined,
    { stepSummaryFilePath: () => new TextVo(summaryPath) } as never,
  );
  const handler = new DeployAndDiscoverHandler(
    configLogic,
    discoveryLogic,
    {
      runJson: async (input: { variables: TemplateVariablesVo }) => {
        prompts.push(input.variables.toPlain().RECENT_ISSUES_LIST ?? "");
        return claudeResponse;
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
      reads,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const makeDiscoveredRows = (
  from: string,
  count: number,
  startNumber = 1,
  state: "open" | "closed" = "open",
): MockIssueRow[] =>
  Array.from({ length: count }, (_, i) => ({
    number: startNumber + i,
    title: `${from} issue ${startNumber + i}`,
    body: `Discovered-From: ${from}`,
    state,
    labels: ["AI", "ai-discovered"],
  }));

describe("DeployAndDiscoverHandler + Loader: 親設定による起票上限と Job Summary", () => {
  it("親が両方未設定の場合は子の上限（2）だけで判定する（1 件なら起票でき、2 件なら起票せず Job Summary に出る）", async () => {
    const rOk = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 2 },
      parentIssues: makeDiscoveredRows(SELF, 1),
    });
    assert.equal(rOk.created.length, 1);
    assert.equal(rOk.summary, "");

    const rStop = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 2 },
      parentIssues: makeDiscoveredRows(SELF, 2),
    });
    assert.equal(rStop.created.length, 0);
    assert.equal(rStop.prompts.length, 0);
    assert.ok(rStop.summary.includes("loop.maxOpenAiBacklogIssues"));
    assert.ok(rStop.summary.includes("2"));
  });

  it("子の上限 5・maxOpenPerChild 2・当該の子 2 件の場合、起票せず Job Summary に maxOpenPerChild が出る", async () => {
    const r = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 5 },
      parentConfig: {
        loop: { discoveredFromChildren: { maxOpenPerChild: 2 } },
        repositories: { children: [{ slug: SELF }] },
      },
      parentIssues: makeDiscoveredRows(SELF, 2),
    });
    assert.equal(r.created.length, 0);
    assert.equal(r.prompts.length, 0);
    assert.ok(
      r.summary.includes("loop.discoveredFromChildren.maxOpenPerChild"),
    );
    assert.ok(r.summary.includes("上限 2 / 現在 2"));
    assert.ok(!r.summary.includes("loop.maxOpenAiBacklogIssues"));
  });

  it("子の上限 2・maxOpenPerChild 5・当該の子 2 件の場合、起票せず Job Summary に子の上限が出る", async () => {
    const r = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 2 },
      parentConfig: {
        loop: { discoveredFromChildren: { maxOpenPerChild: 5 } },
        repositories: { children: [{ slug: SELF }] },
      },
      parentIssues: makeDiscoveredRows(SELF, 2),
    });
    assert.equal(r.created.length, 0);
    assert.equal(r.prompts.length, 0);
    assert.ok(r.summary.includes("loop.maxOpenAiBacklogIssues"));
    assert.ok(r.summary.includes("上限 2 / 現在 2"));
    assert.ok(
      !r.summary.includes("loop.discoveredFromChildren.maxOpenPerChild"),
    );
  });

  it("maxOpenTotal 3 で open な起票合計が 3 件なら、当該の子が 0 件でも起票しない", async () => {
    const r = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 5 },
      parentConfig: {
        loop: { discoveredFromChildren: { maxOpenTotal: 3 } },
        repositories: {
          children: [{ slug: SELF }, { slug: OTHER_CHILD }],
        },
      },
      parentIssues: makeDiscoveredRows(OTHER_CHILD, 3),
    });
    assert.equal(r.created.length, 0);
    assert.equal(r.prompts.length, 0);
    assert.ok(r.summary.includes("loop.discoveredFromChildren.maxOpenTotal"));
    assert.ok(r.summary.includes("上限 3 / 現在 3"));
  });

  it("子の上限 5・maxOpenPerChild 2・当該の子 1 件・他の子 10 件・maxOpenTotal 未設定なら起票できる", async () => {
    const r = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 5 },
      parentConfig: {
        loop: { discoveredFromChildren: { maxOpenPerChild: 2 } },
        repositories: {
          children: [{ slug: SELF }, { slug: OTHER_CHILD }],
        },
      },
      parentIssues: [
        ...makeDiscoveredRows(SELF, 1, 1),
        ...makeDiscoveredRows(OTHER_CHILD, 10, 10),
      ],
    });
    assert.equal(r.created.length, 1);
    assert.equal(r.summary, "");
  });

  it("子の上限 5・当該の子 1 件・他の子 2 件・maxOpenTotal 3 の場合、起票しない", async () => {
    const r = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 5 },
      parentConfig: {
        loop: { discoveredFromChildren: { maxOpenTotal: 3 } },
        repositories: {
          children: [{ slug: SELF }, { slug: OTHER_CHILD }],
        },
      },
      parentIssues: [
        ...makeDiscoveredRows(SELF, 1, 1),
        ...makeDiscoveredRows(OTHER_CHILD, 2, 10),
      ],
    });
    assert.equal(r.created.length, 0);
    assert.equal(r.prompts.length, 0);
    assert.ok(r.summary.includes("loop.discoveredFromChildren.maxOpenTotal"));
    assert.ok(r.summary.includes("上限 3 / 現在 3"));
  });

  it("maxOpenPerChild・maxOpenTotal・子の上限のいずれかが 0 の場合も起票せず Job Summary に出る", async () => {
    for (const [childMax, discoveredFromChildren, expectedKey] of [
      [
        5,
        { maxOpenPerChild: 0 },
        "loop.discoveredFromChildren.maxOpenPerChild",
      ],
      [5, { maxOpenTotal: 0 }, "loop.discoveredFromChildren.maxOpenTotal"],
      [0, { maxOpenPerChild: 5 }, "loop.maxOpenAiBacklogIssues"],
    ] as const) {
      const r = await runScenario({
        childLoop: { maxOpenAiBacklogIssues: childMax },
        parentConfig: {
          loop: { discoveredFromChildren },
          repositories: { children: [{ slug: SELF }] },
        },
      });
      assert.equal(r.created.length, 0);
      assert.equal(r.prompts.length, 0);
      assert.ok(r.summary.includes(expectedKey), r.summary);
      assert.ok(r.summary.includes("上限 0 / 現在 0"), r.summary);
    }
  });

  it("複数の上限に同時到達した場合、到達したすべての上限の名前・上限値・現在の件数が Job Summary に出る", async () => {
    const r = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 2 },
      parentConfig: {
        loop: {
          discoveredFromChildren: { maxOpenPerChild: 2, maxOpenTotal: 3 },
        },
        repositories: {
          children: [{ slug: SELF }, { slug: OTHER_CHILD }],
        },
      },
      parentIssues: [
        ...makeDiscoveredRows(SELF, 2, 1),
        ...makeDiscoveredRows(OTHER_CHILD, 1, 10),
      ],
    });
    assert.equal(r.created.length, 0);
    assert.ok(
      r.summary.includes("`loop.maxOpenAiBacklogIssues`: 上限 2 / 現在 2"),
    );
    assert.ok(
      r.summary.includes(
        "`loop.discoveredFromChildren.maxOpenPerChild`: 上限 2 / 現在 2",
      ),
    );
    assert.ok(
      r.summary.includes(
        "`loop.discoveredFromChildren.maxOpenTotal`: 上限 3 / 現在 3",
      ),
    );
  });

  it("1 回の実行で起票候補が複数あっても、起票ごとに両方の件数へ反映しどの上限も超えない", async () => {
    const r = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 5 },
      parentConfig: {
        loop: {
          discoveredFromChildren: { maxOpenPerChild: 2, maxOpenTotal: 3 },
        },
        repositories: {
          children: [{ slug: SELF }, { slug: OTHER_CHILD }],
        },
      },
      // 初期状態: 当該の子 0 件、他の子 1 件（合計 1 件） -> 2 件起票した時点で perChild=2/2 かつ total=3/3 に到達し 3 件目は抑止
      parentIssues: makeDiscoveredRows(OTHER_CHILD, 1, 1),
      claudeResponse: {
        should_create: true,
        reason: "multiple candidates",
        titles: ["feat: candidate 1", "feat: candidate 2", "feat: candidate 3"],
      },
    });
    assert.deepEqual(
      r.created.map((c) => c.title),
      ["feat: candidate 1", "feat: candidate 2"],
    );
    assert.ok(r.result.success);
    assert.equal(r.result.data?.discoveredIssueNumber?.getValue(), 900);
    assert.ok(
      r.summary.includes(
        "`loop.discoveredFromChildren.maxOpenPerChild`: 上限 2 / 現在 2",
      ),
    );
    assert.ok(
      r.summary.includes(
        "`loop.discoveredFromChildren.maxOpenTotal`: 上限 3 / 現在 3",
      ),
    );
  });

  it("ページング（100 件超）でも全ページを取得し、Discovered-From を持つ open な Issue だけを 1 Issue 1 件で数え closed や親自身の Issue は含めない", async () => {
    const pageNoise: MockIssueRow[] = Array.from({ length: 105 }, (_, i) => ({
      number: i + 1,
      title: `parent own issue ${i + 1}`,
      // 親自身の ai-discovered Issue（Discovered-From なし）は合計に含めない
      body: "親リポジトリ自身の改善タスク",
      labels: ["AI", "ai-discovered"],
    }));
    const parentIssues: MockIssueRow[] = [
      ...pageNoise,
      // 2 ページ目にある有効な子起票 Issue（1 本文に Discovered-From が 2 回あっても 1 件）
      {
        number: 201,
        title: "child-a open 1",
        body: `Discovered-From: ${OTHER_CHILD}\n\n> Discovered-From: ${OTHER_CHILD}`,
        labels: ["AI", "ai-discovered"],
      },
      {
        number: 202,
        title: "child-b open 2",
        body: "Discovered-From: owner/third-child",
        labels: ["ai-discovered"],
      },
      // closed の Issue は含めない
      ...makeDiscoveredRows(OTHER_CHILD, 5, 300, "closed"),
      // PR は含めない
      {
        number: 400,
        title: "pr row",
        body: `Discovered-From: ${OTHER_CHILD}`,
        labels: ["ai-discovered"],
        pull_request: {},
      },
    ];

    const rBlocked = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 5 },
      parentConfig: {
        loop: { discoveredFromChildren: { maxOpenTotal: 2 } },
        repositories: { children: [{ slug: SELF }] },
      },
      parentIssues,
    });
    assert.ok(
      rBlocked.reads.some((p) => p.includes("page=2")),
      "2 ページ目までページング取得していること",
    );
    assert.equal(rBlocked.created.length, 0);
    assert.ok(
      rBlocked.summary.includes(
        "`loop.discoveredFromChildren.maxOpenTotal`: 上限 2 / 現在 2",
      ),
    );

    const rAllowed = await runScenario({
      childLoop: { maxOpenAiBacklogIssues: 5 },
      parentConfig: {
        loop: { discoveredFromChildren: { maxOpenTotal: 3 } },
        repositories: { children: [{ slug: SELF }] },
      },
      parentIssues,
    });
    assert.equal(rAllowed.created.length, 1);
  });

  it("親の上限は子ではなく親の既定ブランチの設定から読み、読み込み失敗時は指摘 I の既存挙動（unreadable 警告・起票スキップ・成功終了）と一致する", async () => {
    // 子側に maxOpenPerChild: 0 が書かれていても、親の設定が未設定なら親の上限としては使われない
    const rUsesParent = await runScenario({
      childLoop: {
        maxOpenAiBacklogIssues: 2,
        discoveredFromChildren: { maxOpenPerChild: 0, maxOpenTotal: 0 },
      },
      parentConfig: {
        repositories: { children: [{ slug: SELF }] },
      },
    });
    assert.equal(rUsesParent.created.length, 1);

    // 親の設定読み込み失敗（404 / 403 / 500 / JSON 破損）は指摘 I と同じく unreadable として安全にスキップして成功終了する
    for (const parentFiles of [
      {},
      { [PREVIOUS_CONFIG_PATH]: 403 },
      { [PREVIOUS_CONFIG_PATH]: 500 },
      { [PREVIOUS_CONFIG_PATH]: `{ broken ${SECRET}` },
    ] as ReadonlyArray<Readonly<Record<string, string | number>>>) {
      const rFail = await runScenario({ parentFiles });
      assert.ok(rFail.result.success);
      assert.equal(rFail.result.data?.discoveredIssueNumber, null);
      assert.equal(rFail.created.length, 0);
      assert.equal(rFail.prompts.length, 0);
      assert.equal(rFail.warnings.length, 1);
      assert.ok(rFail.summary.includes("設定を読めない"));
      assert.ok(!rFail.summary.includes(SECRET));
    }
  });

  it("親を持たないリポジトリの起票の挙動は変わらない", async () => {
    const rCreate = await runScenario({
      parents: [],
      childLoop: {
        maxOpenAiBacklogIssues: 2,
        discoveredFromChildren: { maxOpenPerChild: 0, maxOpenTotal: 0 },
      },
      ownBacklog: 1,
    });
    assert.equal(rCreate.created.length, 1);
    assert.equal(rCreate.created[0]?.repository, SELF);
    assert.equal(rCreate.created[0]?.body, "");

    const rFull = await runScenario({
      parents: [],
      childLoop: { maxOpenAiBacklogIssues: 2 },
      ownBacklog: 2,
    });
    assert.equal(rFull.created.length, 0);
    assert.equal(rFull.summary, "");
  });
});

describe("ドキュメント・親用スターターテンプレート・多言語メッセージ整合", () => {
  it("親用テンプレートの toheros.config.json と README.md に maxOpenPerChild / maxOpenTotal の設定例があり正規化できる", () => {
    const parentTemplateRaw = readFileSync(
      join(
        REPO_ROOT,
        "templates",
        "caller-repo",
        "parent",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    );
    const parsed = configLogic.parseConfigJson(
      parentTemplateRaw,
      "parent starter config",
    );
    const normalized = configLogic.normalizeConfig(parsed);
    assert.ok(
      normalized.loop.discoveredFromChildren?.maxOpenPerChild instanceof
        CountVo,
    );
    assert.ok(
      normalized.loop.discoveredFromChildren?.maxOpenTotal instanceof CountVo,
    );

    const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    assert.ok(readme.includes("maxOpenPerChild"));
    assert.ok(readme.includes("maxOpenTotal"));
  });

  it("全サポートロケールの discoveryParentQuotaReached が到達した上限の名前・上限値・現在件数をすべて出力する", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const msg = getMessages(locale);
      const summary = [
        msg.discoveryParentQuotaLimitItem(
          "loop.discoveredFromChildren.maxOpenPerChild",
          2,
          2,
        ),
        msg.discoveryParentQuotaLimitItem(
          "loop.discoveredFromChildren.maxOpenTotal",
          5,
          5,
        ),
      ].join(", ");
      const text = msg.discoveryParentQuotaReached(PARENT, SELF, summary);
      assert.ok(text.includes(PARENT) && text.includes(SELF), locale);
      assert.ok(
        text.includes("loop.discoveredFromChildren.maxOpenPerChild"),
        locale,
      );
      assert.ok(
        text.includes("loop.discoveredFromChildren.maxOpenTotal"),
        locale,
      );
      assert.ok(text.includes("2") && text.includes("5"), locale);
    }
  });
});
