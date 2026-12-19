import "reflect-metadata";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { LogLevel } from "../core/entities/constants/LogLevelConst.ts";
import { ErrorCode, fail } from "../core/entities/errors/index.ts";
import {
  GitHubHttpClient,
  type IGitHubHttpClient,
  type ILogger,
  type ITemplateRenderer,
  Logger,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  BranchName,
  PullRequestNumber,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildBaseContainer,
  createContainer,
  runWorkflowStage,
} from "../src/di.config.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { RouterConfigSource } from "../src/router/implement/shared/RouterConfigSource.ts";
import { ImplementContextLoader } from "../src/router/implement/stages/ImplementContextLoader.ts";
import type { IWorkflowRouter } from "../src/router/interfaces/IWorkflowRouter.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");

type ParsedLogLine = {
  readonly level: string;
  readonly message: string;
  readonly error?: { readonly code?: string; readonly message?: string };
};

const parseWorkflowLogLine = (line: string): ParsedLogLine => {
  const json = line
    .replace(/^::(?:warning|error|debug)::/, "")
    .replace(/%0A/g, "\n")
    .replace(/%0D/g, "\r")
    .replace(/%25/g, "%");
  return JSON.parse(json) as ParsedLogLine;
};

describe("router / core / di.config の console.* -> Logger 置換 (#1243)", () => {
  it("対象5ファイルに console.* が残っておらず、core Logger 系に循環 import がない", () => {
    const targets = [
      "src/router/implement/shared/RouterConfigSource.ts",
      "src/router/implement/stages/ImplementContextLoader.ts",
      "core/entities/utility/GitHubHttpClient.ts",
      "core/entities/utility/TemplateRenderer.ts",
      "src/di.config.ts",
    ];
    for (const rel of targets) {
      const src = readFileSync(join(REPO_ROOT, rel), "utf8");
      assert.doesNotMatch(src, /\bconsole\./, `${rel} must not use console.*`);
    }

    for (const name of ["Logger.ts", "LogFormatter.ts", "LogRecord.ts"]) {
      const src = readFileSync(
        join(REPO_ROOT, "core/entities/utility", name),
        "utf8",
      );
      assert.doesNotMatch(
        src,
        /GitHubHttpClient|TemplateRenderer|\.\/index\.ts/,
        `${name} must not depend on GitHubHttpClient, TemplateRenderer, or barrel index.ts`,
      );
    }
  });

  it("RouterConfigSource は riskFloors 警告とベースブランチ読込失敗を WARN で記録する", async () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    const source = new RouterConfigSource(
      new ConfigLogic(new BranchLogic()),
      {
        capture: () => {
          throw new Error("git fetch failed");
        },
      } as never,
      {} as never,
      {} as never,
      { STAGE_PR_NUMBER: "5" },
      logger,
    );

    source.normalizeRawConfig({
      guardrails: {
        riskFloors: [{ globs: ["src/**"], impact: "InvalidImpact" }],
      },
    });
    assert.equal(lines.length, 1);
    const floorRec = parseWorkflowLogLine(lines[0] ?? "");
    assert.equal(floorRec.level, "WARN");
    assert.match(floorRec.message, /^\[config\] /);

    await source.loadPrStageConfig(new RepositorySlug("o/r"), {
      pullRequest: {
        pullRequestNumber: new PullRequestNumber(5),
        baseBranch: new BranchName("main"),
      },
    } as never);
    assert.equal(lines.length, 2);
    const fallbackRec = parseWorkflowLogLine(lines[1] ?? "");
    assert.equal(fallbackRec.level, "WARN");
    assert.match(fallbackRec.message, /Could not load .* from base branch/);
    assert.match(fallbackRec.error?.message ?? "", /git fetch failed/);
  });

  it("ImplementContextLoader は自 App 識別子未取得時に WARN を Logger へ出力する", async () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    const repo = new RepositorySlug("owner/repo");
    const loader = new ImplementContextLoader(
      {
        repo: () => repo,
        loadConfig: () => ({ c: 1 }),
        readEventPayload: () => null,
        resolveDefaultBranch: async () => new BranchName("main"),
        commitAuthor: () => "author",
        runUrl: () => "url",
      } as never,
      {
        resolveTriggerIssue: async () => ({
          dto: { tag: "dto" },
          raw: { hasParent: { getValue: () => false } },
          events: [],
          fromEvent: true,
        }),
        fetchTrustedIssueComments: async () => [],
        fetchIssue: async () => ({ dto: { tag: "fresh" } }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { selectPendingRevisionReview: () => null } as never,
      {
        filterTrusted: async (_r: unknown, items: unknown[]) => items,
      } as never,
      {
        findOpenByHead: async () => ({
          pullRequestNumber: new PullRequestNumber(12),
          headSha: null,
        }),
        listReviews: async () => [],
        listReviewComments: async () => [],
        listComments: async () => [],
        getSelfAppIdentity: () => null,
      } as never,
      { STAGE_ISSUE_NUMBER: "7" },
      undefined,
      logger,
    );

    const ctx = await loader.load();
    const resumed = await ctx.detectReviewResume?.(
      new BranchName("feature/issue-7"),
    );
    assert.equal(resumed, null);
    assert.equal(lines.length, 1);
    const rec = parseWorkflowLogLine(lines[0] ?? "");
    assert.equal(rec.level, "WARN");
    assert.match(rec.message, /GH_APP_ID \/ GH_APP_SLUG/);
  });

  it("GitHubHttpClient は一時エラーのリトライ待機を Logger 経由で WARN 出力し後方互換を維持する", async () => {
    const defaultClient = new GitHubHttpClient("token-only");
    assert.ok(defaultClient);

    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    let attempts = 0;
    const client = new GitHubHttpClient("token", {
      fetchFn: async () => {
        attempts += 1;
        return attempts === 1
          ? new Response("busy", { status: 503 })
          : new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      sleepFn: async () => {},
      randomFn: () => 0,
      baseDelayMs: 50,
      maxRetries: 2,
      logger,
    });
    const res = await client.rest<{ ok: boolean }>("/repos/o/r");
    assert.deepEqual(res, { ok: true });
    assert.equal(lines.length, 1);
    const rec = parseWorkflowLogLine(lines[0] ?? "");
    assert.equal(rec.level, "WARN");
    assert.match(
      rec.message,
      /\[github-http\] Transient HTTP 503 \(attempt 1\/3\); retrying in 50ms/,
    );
  });

  it("TemplateRenderer はカスタムテンプレート欠落・読込失敗を Logger 経由で WARN 出力し後方互換を維持する", () => {
    const defaultRenderer = new TemplateRenderer();
    assert.equal(
      defaultRenderer.renderTemplateString("Hi {{NAME}}", { NAME: "A" }),
      "Hi A",
    );

    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    const renderer = new TemplateRenderer({ logger });
    const dir = mkdtempSync(join(tmpdir(), "tpl-logger-"));
    try {
      const builtin = "github/pull-request/body.md";
      const vars = { ISSUE_NUMBER: 1, BASE_BRANCH_NOTE: "" };
      renderer.renderMarkdownTemplateWithOverride(builtin, "missing.md", vars, {
        repoRoot: dir,
      });
      assert.equal(lines.length, 1);
      const missingRec = parseWorkflowLogLine(lines[0] ?? "");
      assert.equal(missingRec.level, "WARN");
      assert.match(
        missingRec.message,
        /Custom template "missing\.md" is missing/,
      );

      if (process.getuid?.() !== 0) {
        const unreadable = join(dir, "unreadable.md");
        writeFileSync(unreadable, "secret", "utf8");
        chmodSync(unreadable, 0o000);
        try {
          renderer.renderMarkdownTemplateWithOverride(
            builtin,
            "unreadable.md",
            vars,
            { repoRoot: dir },
          );
          assert.equal(lines.length, 2);
          const readErrRec = parseWorkflowLogLine(lines[1] ?? "");
          assert.equal(readErrRec.level, "WARN");
          assert.match(
            readErrRec.message,
            /Failed to read custom template "unreadable\.md"/,
          );
        } finally {
          chmodSync(unreadable, 0o600);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("di.config.ts は TemplateRenderer と runWorkflowStage 失敗ログに DI の Logger を使用する", async () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });

    const base = buildBaseContainer({ GH_TOKEN: "t" });
    base.rebind<ILogger>(DI_TYPES.Logger).toConstantValue(logger);
    const tpl = base.get<ITemplateRenderer>(DI_TYPES.TemplateRenderer);
    const dir = mkdtempSync(join(tmpdir(), "di-tpl-"));
    try {
      tpl.renderMarkdownTemplateWithOverride(
        "github/pull-request/body.md",
        "nope.md",
        { ISSUE_NUMBER: 1, BASE_BRANCH_NOTE: "" },
        { repoRoot: dir },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    assert.equal(lines.length, 1);
    assert.equal(parseWorkflowLogLine(lines[0] ?? "").level, "WARN");

    const http = base.get<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient);
    assert.ok(http);

    const failContainer = createContainer({});
    failContainer.rebind<ILogger>(DI_TYPES.Logger).toConstantValue(logger);
    failContainer
      .rebind<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
      .toConstantValue({
        run: async () => fail(ErrorCode.ExternalServiceError, "boom"),
      });
    const exits: number[] = [];
    const res = await runWorkflowStage("sync-kanban", {
      container: failContainer,
      exitFn: (code) => exits.push(code),
    });
    assert.equal(res.success, false);
    assert.deepEqual(exits, [1]);
    assert.equal(lines.length, 2);
    const errRec = parseWorkflowLogLine(lines[1] ?? "");
    assert.equal(errRec.level, "ERROR");
    assert.equal(errRec.message, "[sync-kanban] boom");
    assert.equal(errRec.error?.code, ErrorCode.ExternalServiceError);
  });
});
