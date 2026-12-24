import "reflect-metadata";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import { ErrorCode, fail, ok } from "../core/entities/errors/index.ts";
import {
  type IGitHubHttpClient,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import { KanbanStatus } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildBaseContainer,
  buildDecideContainer,
  buildFullContainer,
  buildThinkContainer,
  createContainer,
  DECIDE_STAGES,
  runWorkflowStage,
} from "../src/di.config.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
} from "../src/router/interfaces/IWorkflowRouter.ts";
import { createMockWorkflowContextLoader } from "./helpers/mocks.ts";

const collectTsFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? collectTsFiles(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );
const extractImports = (src: string): string[] =>
  [
    ...src.matchAll(
      /(?:from|import)\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
    ),
  ]
    .map((m) => (m[1] ?? m[2] ?? "").trim())
    .filter(Boolean);

describe("Inversify DI Composition Root (di.config.ts) & 6-layer architecture constraints", () => {
  it("resolves IWorkflowRouter and all Handler / Logic / Repository / Presenter / Core tokens in singleton scope", () => {
    const container = createContainer({});
    const tokens = [
      DI_TYPES.TemplateRenderer,
      DI_TYPES.GitHubHttpClient,
      DI_TYPES.ShellExecutor,
      DI_TYPES.ConfigLogic,
      DI_TYPES.BranchLogic,
      DI_TYPES.CacheLogic,
      DI_TYPES.TokenScopeLogic,
      DI_TYPES.DiffGuardrailLogic,
      DI_TYPES.ExecutionProfileLogic,
      DI_TYPES.FileBundleLogic,
      DI_TYPES.WorkspaceFileReader,
      DI_TYPES.RiskLogic,
      DI_TYPES.KanbanLogic,
      DI_TYPES.DiscoveryLogic,
      DI_TYPES.RevisionLogic,
      DI_TYPES.ReleasePromotionLogic,
      DI_TYPES.ProtectedPathLogic,
      DI_TYPES.BranchNamingLogic,
      DI_TYPES.DecompositionLogic,
      DI_TYPES.SyncLogic,
      DI_TYPES.ParentAggregationLogic,
      DI_TYPES.ParentSplitLogic,
      DI_TYPES.OidcAuthProvider,
      DI_TYPES.ClaudeRepository,
      DI_TYPES.ClientLabelApi,
      DI_TYPES.ClientIssueApi,
      DI_TYPES.ClientPullRequestApi,
      DI_TYPES.ClientBoardApi,
      DI_TYPES.ClientWorkflowDispatchApi,
      DI_TYPES.ClientRunContext,
      DI_TYPES.IssuePresenter,
      DI_TYPES.PullRequestPresenter,
      DI_TYPES.KanbanPresenter,
      DI_TYPES.ActionOutputPresenter,
      DI_TYPES.CrossRepoDispatchPresenter,
      DI_TYPES.AdvanceParentProjectHandler,
      DI_TYPES.SyncKanbanHandler,
      DI_TYPES.ResolveCacheHandler,
      DI_TYPES.TokenScopeHandler,
      DI_TYPES.DecomposeProjectHandler,
      DI_TYPES.WriteSpecHandler,
      DI_TYPES.EvaluateGateHandler,
      DI_TYPES.ImplementHandler,
      DI_TYPES.RevisePrHandler,
      DI_TYPES.PromoteReleaseHandler,
      DI_TYPES.DeployAndDiscoverHandler,
      DI_TYPES.WorkflowContextLoader,
      DI_TYPES.WorkflowRouter,
    ] as const;
    for (const token of tokens) {
      const a = container.get<unknown>(token),
        b = container.get<unknown>(token);
      assert.ok(a, `Expected binding for ${String(token)}`);
      assert.equal(a, b, `Expected singleton scope for ${String(token)}`);
    }
  });

  it("dispatches all workflow stages via IWorkflowRouter and rejects unknown stages", async () => {
    const container = createContainer({}),
      dispatched: string[] = [];
    container
      .rebind<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
      .toConstantValue(
        createMockWorkflowContextLoader({
          rejectUntrustedLabelTrigger: async () => null,
          resolveAcceptance: async () => {
            dispatched.push("resolve-lock");
            return "resolve-lock" as never;
          },
          loadAdvanceParentContext: async () =>
            ({ tag: "advance-parent" }) as never,
          loadAutoMergeGate3Context: async () =>
            ({ tag: "auto-merge-gate3" }) as never,
          loadSyncKanbanContext: async () => ({ tag: "sync-kanban" }) as never,
          loadResolveCacheContext: async () =>
            ({ tag: "resolve-cache" }) as never,
          loadResolveTokenScopeContext: async () =>
            ({ tag: "resolve-token-scope" }) as never,
          loadVerifyAppReposContext: async () =>
            ({ tag: "verify-app-repos" }) as never,
          loadResolveDispatchScopeContext: async () =>
            ({ tag: "resolve-dispatch-scope" }) as never,
          loadDispatchCrossParentContext: async () =>
            ({ tag: "dispatch-cross-parent" }) as never,
          loadDecomposeProjectContext: async () =>
            ({ tag: "decompose-project" }) as never,
          loadWriteSpecContext: async () => ({ tag: "write-spec" }) as never,
          loadImplementContext: async () => ({ tag: "implement" }) as never,
          loadImplementThinkInput: async () =>
            ({
              context: { tag: "implement-think" },
              prepared: { baseSha: null, workingBranch: null },
            }) as never,
          loadImplementDecideInput: async () =>
            ({
              context: { tag: "implement-decide" },
              prepared: {},
            }) as never,
          loadReviseDecideInput: async () =>
            ({
              context: { tag: "revise-pr-decide" },
              prepared: {},
            }) as never,
          loadImplementApplyInput: async () =>
            ({
              context: { tag: "implement-apply" },
              prepared: {},
              thought: {},
            }) as never,
          loadEvaluateGateThinkInput: async () =>
            ({ tag: "evaluate-gate-think" }) as never,
          loadEvaluateGateApplyInput: async () =>
            ({
              context: { tag: "evaluate-gate-apply" },
              artifact: {},
            }) as never,
          loadRevisePrContext: async () => ({ tag: "revise-pr" }) as never,
          loadRevisePrThinkInput: async () =>
            ({
              context: {
                tag: "revise-pr-think",
                pullRequest: { headBranch: { getValue: () => "feature/x" } },
              },
              prepared: { expectedRemote: null },
            }) as never,
          loadRevisePrApplyInput: async () =>
            ({
              context: { tag: "revise-pr-apply" },
              prepared: {},
              patch: {},
            }) as never,
          loadPromoteReleaseContext: async () =>
            ({ tag: "promote-release" }) as never,
          loadPromoteReleaseThinkInput: async () =>
            ({
              context: { tag: "promote-release-think" },
              prepared: {},
            }) as never,
          loadPromoteReleaseApplyInput: async () =>
            ({
              context: { tag: "promote-release-apply" },
              prepared: {},
              patch: {},
            }) as never,
          loadDeployAndDiscoverContext: async () =>
            ({ tag: "deploy-and-discover" }) as never,
          persistEvaluateGateContextBundle: async () => {},
          persistEvaluateGateThinkResult: () => {},
          persistDirectApplyBundle: () => {},
        }),
      );
    for (const token of [
      DI_TYPES.SyncKanbanHandler,
      DI_TYPES.ResolveCacheHandler,
      DI_TYPES.AdvanceParentProjectHandler,
      DI_TYPES.WriteSpecHandler,
      DI_TYPES.AutoMergeGate3Handler,
      DI_TYPES.DeployAndDiscoverHandler,
    ] as const) {
      container.rebind(token).toConstantValue({
        handle: async (ctx: { tag: string }) => {
          dispatched.push(ctx.tag);
          return ok(ErrorCode.Success, ctx.tag);
        },
      });
    }
    container.rebind(DI_TYPES.DecomposeProjectHandler).toConstantValue({
      handle: async (ctx: { tag: string }) => {
        dispatched.push(ctx.tag);
        return ok(ErrorCode.Success, ctx.tag);
      },
      splitParent: async () => {
        dispatched.push("split-parent-project");
        return ok(ErrorCode.Success, "split-parent-project");
      },
    });
    container.rebind(DI_TYPES.TokenScopeHandler).toConstantValue({
      resolveTokenScope: async (ctx: { tag: string }) => {
        dispatched.push(ctx.tag);
        return ok(ErrorCode.Success, ctx.tag);
      },
      verifyAppRepos: async (ctx: { tag: string }) => {
        dispatched.push(ctx.tag);
        return ok(ErrorCode.Success, ctx.tag);
      },
      resolveDispatchScope: async (ctx: { tag: string }) => {
        dispatched.push(ctx.tag);
        return ok(ErrorCode.Success, ctx.tag);
      },
      dispatchCrossParent: async (ctx: { tag: string }) => {
        dispatched.push(ctx.tag);
        return ok(ErrorCode.Success, ctx.tag);
      },
    });
    container.rebind(DI_TYPES.EvaluateGateHandler).toConstantValue({
      handle: async (ctx: { tag: string }) => {
        dispatched.push(ctx.tag);
        return ok(ErrorCode.Success, ctx.tag);
      },
      think: async () => {
        dispatched.push("evaluate-gate-think");
        return ok(ErrorCode.Success, "evaluate-gate-think");
      },
      apply: async () => {
        dispatched.push("evaluate-gate-apply");
        return ok(ErrorCode.Success, "evaluate-gate-apply");
      },
    });
    for (const [token, baseName] of [
      [DI_TYPES.ImplementHandler, "implement"],
      [DI_TYPES.RevisePrHandler, "revise-pr"],
      [DI_TYPES.PromoteReleaseHandler, "promote-release"],
    ] as const) {
      container.rebind(token).toConstantValue({
        prepare: async () => {
          const tag = `${baseName}-prepare`;
          dispatched.push(tag);
          return ok(ErrorCode.Success, tag);
        },
        think: async () => {
          const tag = `${baseName}-think`;
          dispatched.push(tag);
          return ok(ErrorCode.Success, tag);
        },
        apply: async () => {
          const tag = `${baseName}-apply`;
          dispatched.push(tag);
          return ok(ErrorCode.Success, tag);
        },
      });
    }
    for (const [token, stageName] of [
      [DI_TYPES.ImplementDecideHandler, "implement-decide"],
      [DI_TYPES.ReviseDecideHandler, "revise-pr-decide"],
    ] as const) {
      container.rebind(token).toConstantValue({
        decide: async () => {
          dispatched.push(stageName);
          return ok(ErrorCode.Success, stageName);
        },
      });
    }
    const router = container.get<IWorkflowRouter>(DI_TYPES.WorkflowRouter);
    for (const stage of WORKFLOW_STAGES) {
      const res = await router.run(stage);
      assert.equal(res.success && res.data === stage, true);
    }
    assert.deepEqual(dispatched, [...WORKFLOW_STAGES]);
    const unknown = await router.run("non-existent-stage");
    assert.equal(
      !unknown.success && unknown.code === ErrorCode.ValidationError,
      true,
    );
  });

  it("enforces layer import direction and forbids direct concrete implement/* imports outside di.config.ts", () => {
    const repoRoot = resolve(import.meta.dirname, ".."),
      coreRoot = join(repoRoot, "core"),
      srcRoot = join(repoRoot, "src");
    for (const file of collectTsFiles(coreRoot))
      for (const spec of extractImports(readFileSync(file, "utf8"))) {
        if (spec.startsWith("."))
          assert.equal(
            resolve(dirname(file), spec).startsWith(`${srcRoot}/`),
            false,
            `core -> src forbidden: ${file} -> ${spec}`,
          );
      }
    for (const file of collectTsFiles(join(srcRoot, "logic")))
      for (const spec of extractImports(readFileSync(file, "utf8"))) {
        assert.doesNotMatch(
          spec,
          /^(?:node:|fs$|child_process$|http$|https$|net$|os$)/,
          `I/O import forbidden in logic: ${file} -> ${spec}`,
        );
        assert.doesNotMatch(
          spec,
          /\/(?:router|handler|presenter|repository|client|stages|policies|types)\//,
          `Cross-layer import forbidden in logic: ${file} -> ${spec}`,
        );
      }
    for (const layer of [
      "router",
      "handler",
      "presenter",
      "repository",
      "client",
    ] as const)
      for (const file of collectTsFiles(join(srcRoot, layer))) {
        for (const spec of extractImports(readFileSync(file, "utf8"))) {
          assert.doesNotMatch(
            spec,
            /\/implement\//,
            `Direct concrete implement/* import forbidden in ${layer}: ${file} -> ${spec}`,
          );
          assert.doesNotMatch(
            spec,
            /\/(?:stages|policies|types)\//,
            `Legacy import forbidden in ${layer}: ${file} -> ${spec}`,
          );
        }
      }
  });

  it("uses GITHUB_EVENT_PATH in WorkflowContextLoader to skip redundant Issue / PR / default_branch API calls", async () => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-event-"));
    try {
      const eventPath = join(dir, "event.json");
      writeFileSync(
        eventPath,
        JSON.stringify({
          action: "opened",
          label: { name: "status:ready" },
          issue: {
            number: 233,
            node_id: "I_233",
            state: "open",
            title: "Use GITHUB_EVENT_PATH",
            body: "",
            labels: [
              { name: "AI" },
              { name: "status:backlog" },
              { name: "status:ready" },
            ],
            parent_issue_url: null,
            sub_issues_summary: { total: 0 },
          },
          pull_request: {
            number: 235,
            state: "open",
            title: "feat: #233",
            body: "Refs #233",
            mergeable: true,
            mergeable_state: "clean",
            head: { ref: "feature/issue-233" },
            base: { ref: "develop" },
            labels: [{ name: "AI" }],
          },
          repository: { default_branch: "develop" },
        }),
      );
      const restPaths: string[] = [],
        gqlQueries: string[] = [];
      const container = createContainer({
        GITHUB_REPOSITORY: "mamepon-developers/toheros",
        GITHUB_EVENT_PATH: eventPath,
        STAGE_ISSUE_NUMBER: "233",
        STAGE_PR_NUMBER: "235",
        STAGE_EVENT_ACTION: "opened",
        STAGE_TRIGGER_LABEL: "status:ready",
      });
      container
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          async rest<T>(path: string): Promise<T> {
            restPaths.push(path);
            if (path.endsWith("/issues/233"))
              return {
                number: 233,
                state: "open",
                title: "Linked",
                body: "Spec",
                labels: [{ name: "AI" }],
              } as T;
            return [] as T;
          },
          async graphql<T>(q: string): Promise<T> {
            gqlQueries.push(q);
            return {} as T;
          },
        });
      container.rebind(DI_TYPES.ShellExecutor).toConstantValue(
        new ShellExecutor({
          runFn: () => {},
          captureFn: () => "/usr/bin/claude",
        }),
      );

      const loader = container.get<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      );
      const syncCtx = await loader.loadSyncKanbanContext();
      assert.equal(syncCtx.issue.status?.equals(KanbanStatus.Ready), true);
      const specCtx = await loader.loadWriteSpecContext();
      assert.equal(specCtx.issue.issueNumber.getValue(), 233);
      assert.deepEqual(restPaths, []);
      assert.deepEqual(gqlQueries, []);

      const promoCtx = await loader.loadPromoteReleaseContext();
      assert.equal(promoCtx.defaultBranch.getValue(), "develop");
      assert.equal(promoCtx.linkedIssue?.issueNumber.getValue(), 233);
      assert.deepEqual(restPaths, [
        "/repos/mamepon-developers/toheros/issues/233",
      ]);
      assert.deepEqual(gqlQueries, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("executes stages through Composition Root runWorkflowStage and logs/exits on failure", async () => {
    const okContainer = createContainer({});
    okContainer
      .rebind<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
      .toConstantValue({
        run: async (stage) => ok(ErrorCode.Success, { stage }),
      });
    const okLogs: string[] = [];
    const okExits: number[] = [];
    const okRes = await runWorkflowStage("implement-prepare", {
      container: okContainer,
      logError: (msg) => okLogs.push(msg),
      exitFn: (code) => okExits.push(code),
    });
    assert.equal(okRes.success, true);
    assert.deepEqual(okRes.data, { stage: "implement-prepare" });
    assert.deepEqual(okLogs, []);
    assert.deepEqual(okExits, []);

    const defaultContainerLogs: string[] = [];
    const defaultContainerExits: number[] = [];
    const unknownRes = await runWorkflowStage("invalid-stage" as never, {
      env: {},
      logError: (msg) => defaultContainerLogs.push(msg),
      exitFn: (code) => defaultContainerExits.push(code),
    });
    assert.equal(unknownRes.success, false);
    assert.deepEqual(defaultContainerLogs, [
      '[invalid-stage] Unknown workflow stage: "invalid-stage"',
    ]);
    assert.deepEqual(defaultContainerExits, [1]);

    const codeOnlyContainer = createContainer({});
    codeOnlyContainer
      .rebind<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
      .toConstantValue({
        run: async () => ({
          success: false,
          code: ErrorCode.InternalError,
        }),
      });
    const codeOnlyLogs: string[] = [];
    const codeOnlyExits: number[] = [];
    const codeOnlyRes = await runWorkflowStage("write-spec", {
      container: codeOnlyContainer,
      logError: (msg) => codeOnlyLogs.push(msg),
      exitFn: (code) => codeOnlyExits.push(code),
    });
    assert.equal(codeOnlyRes.success, false);
    assert.deepEqual(codeOnlyLogs, [`[write-spec] ${ErrorCode.InternalError}`]);
    assert.deepEqual(codeOnlyExits, [1]);

    const msgFailContainer = createContainer({});
    msgFailContainer
      .rebind<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
      .toConstantValue({
        run: async () =>
          fail(ErrorCode.ExternalServiceError, "rate limit exceeded"),
      });
    const msgLogs: string[] = [];
    const msgExits: number[] = [];
    await runWorkflowStage("sync-kanban", {
      container: msgFailContainer,
      logError: (msg) => msgLogs.push(msg),
      exitFn: (code) => msgExits.push(code),
    });
    assert.deepEqual(msgLogs, ["[sync-kanban] rate limit exceeded"]);
    assert.deepEqual(msgExits, [1]);
  });

  it("enforces src/stages/*.ts entrypoints delegate solely to Composition Root runWorkflowStage after ensureEngineTsconfig", () => {
    const stagesDir = resolve(import.meta.dirname, "..", "src", "stages");
    const files = readdirSync(stagesDir)
      .filter((f) => f.endsWith(".ts"))
      .sort();
    assert.deepEqual(
      files,
      [...new Set([...WORKFLOW_STAGES, ...DECIDE_STAGES, "translate-readme"])]
        .map((s) => `${s}.ts`)
        .sort(),
    );
    for (const file of files) {
      const stageName = file.replace(/\.ts$/, "");
      const src = readFileSync(join(stagesDir, file), "utf8");
      const specs = extractImports(src);
      assert.deepEqual(
        specs,
        ["../../core/entities/utility/Paths.ts", "../di.config.ts"],
        `Stage ${file} must only import Paths.ts and ../di.config.ts`,
      );
      const bootstrapIdx = src.indexOf(
        "ensureEngineTsconfig(import.meta.filename)",
      );
      const dynamicDiIdx = src.indexOf('await import("../di.config.ts")');
      assert.ok(
        bootstrapIdx >= 0 && dynamicDiIdx > bootstrapIdx,
        `Stage ${file} must dynamically import ../di.config.ts after ensureEngineTsconfig`,
      );
      assert.doesNotMatch(
        src,
        /\b(?:createContainer|DI_TYPES|WorkflowRouter|IWorkflowRouter|process\.exit)\b/,
        `Stage ${file} must not assemble DI container or exit directly`,
      );
      assert.match(
        src,
        new RegExp(`await\\s+runWorkflowStage\\("${stageName}"\\)`),
        `Stage ${file} must delegate to runWorkflowStage("${stageName}")`,
      );
    }
  });

  it("keeps src/router/** and src/presenter/** completely free of GitHub-specific strings and process.env", () => {
    const srcRoot = resolve(import.meta.dirname, "..", "src");
    for (const layer of ["router", "presenter"] as const) {
      for (const file of collectTsFiles(join(srcRoot, layer))) {
        const src = readFileSync(file, "utf8");
        for (const forbidden of [
          "/repos/",
          "graphql",
          "GITHUB_",
          "GitHubHttp",
          "process.env",
        ]) {
          assert.equal(
            src.includes(forbidden),
            false,
            `${layer} file ${file} must not contain "${forbidden}"`,
          );
        }
      }
    }
  });

  it("restricts GitHubHttpClient / IGitHubHttpClient / GitHubHttpError imports to src/client/implement/** and src/di.config.ts", () => {
    const repoRoot = resolve(import.meta.dirname, ".."),
      utilityDir = join(repoRoot, "core", "entities", "utility"),
      clientImplDir = join(repoRoot, "src", "client", "implement"),
      diConfigFile = join(repoRoot, "src", "di.config.ts");
    const candidates = [
      ...collectTsFiles(join(repoRoot, "core")),
      ...collectTsFiles(join(repoRoot, "src")),
    ];
    for (const file of candidates) {
      if (
        file.startsWith(`${utilityDir}/`) ||
        file.startsWith(`${clientImplDir}/`) ||
        file === diConfigFile
      )
        continue;
      const src = readFileSync(file, "utf8");
      for (const spec of extractImports(src)) {
        assert.doesNotMatch(
          spec,
          /GitHubHttpClient\.ts$/,
          `Direct GitHubHttpClient.ts import forbidden in ${file}`,
        );
      }
      assert.doesNotMatch(
        src,
        /\bimport\b[\s\S]*?\b(?:GitHubHttpClient|IGitHubHttpClient|GitHubHttpError)\b[\s\S]*?\bfrom\b/,
        `GitHubHttpClient symbol import forbidden in ${file}`,
      );
    }
  });

  it("enforces client layer naming and interface purity (IClient* interfaces without GitHub imports, GitHub* concrete classes)", () => {
    const clientRoot = resolve(import.meta.dirname, "..", "src", "client"),
      ifaceFiles = readdirSync(join(clientRoot, "interfaces")).filter((f) =>
        f.endsWith(".ts"),
      ),
      implFiles = readdirSync(join(clientRoot, "implement")).filter((f) =>
        f.endsWith(".ts"),
      );
    assert.ok(ifaceFiles.length >= 5);
    assert.ok(implFiles.length >= 5);
    for (const f of ifaceFiles) {
      assert.match(f, /^IClient[A-Za-z]+\.ts$/, f);
      const src = readFileSync(join(clientRoot, "interfaces", f), "utf8");
      assert.doesNotMatch(src, /\bGitHub[A-Za-z0-9_]*\b/, f);
    }
    for (const f of implFiles) {
      assert.match(f, /^GitHub[A-Za-z]+\.ts$/, f);
      const className = f.replace(/\.ts$/, ""),
        src = readFileSync(join(clientRoot, "implement", f), "utf8");
      assert.match(src, new RegExp(`export\\s+class\\s+${className}\\b`), f);
    }
  });

  it("resolves all DI_TYPES.Client* tokens and DI_TYPES.WorkflowContextLoader as singletons", () => {
    const container = createContainer({});
    for (const token of [
      DI_TYPES.ClientIssueApi,
      DI_TYPES.ClientPullRequestApi,
      DI_TYPES.ClientLabelApi,
      DI_TYPES.ClientBoardApi,
      DI_TYPES.ClientRunContext,
      DI_TYPES.WorkflowContextLoader,
    ] as const) {
      const first = container.get<unknown>(token),
        second = container.get<unknown>(token);
      assert.ok(first, `Expected instance for ${String(token)}`);
      assert.equal(first, second, `Expected singleton for ${String(token)}`);
    }
  });
});

describe("Think / Apply コンテナ分離（Think で push できないことの保証）", () => {
  const root = resolve(dirname(new URL(import.meta.url).pathname), "..");

  it("buildDecideContainer では IGitPublisher / IGitWorkspace / PatchVerificationLogic が非バインドで外部書き込み不可", () => {
    const c = buildDecideContainer({});
    assert.equal(c.isBound(DI_TYPES.GitPublisher), false);
    assert.equal(c.isBound(DI_TYPES.GitWorkspace), false);
    assert.equal(c.isBound(DI_TYPES.WorkspaceFileReader), false);
    assert.equal(c.isBound(DI_TYPES.PatchVerificationLogic), false);
    assert.equal(c.isBound(DI_TYPES.ImplementApplyHandler), false);
    assert.throws(() => c.get(DI_TYPES.GitPublisher));
    assert.throws(() => c.get(DI_TYPES.GitWorkspace));
    assert.ok(c.get(DI_TYPES.ImplementDecideHandler));
    assert.ok(c.get(DI_TYPES.ReviseDecideHandler));
    assert.ok(c.get<IWorkflowRouter>(DI_TYPES.WorkflowRouter));
    for (const rel of [
      "src/handler/implement/ImplementDecideHandler.ts",
      "src/handler/implement/ReviseDecideHandler.ts",
    ]) {
      const src = readFileSync(join(root, rel), "utf8");
      assert.doesNotMatch(
        src,
        /\b(?:GitPublisher|GitWorkspace|IssuePresenter|PullRequestPresenter|KanbanPresenter)\b/,
      );
    }
  });

  it("buildDecideContainer の WorkflowRouter で implement-decide / revise-pr-decide の outcome 出力・外部レビュー拒否・未知ステージ失敗が動作する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "decide-router-"));
    try {
      const outputPath = join(dir, "github-output.txt");
      writeFileSync(outputPath, "", "utf8");
      const c = buildDecideContainer({ GITHUB_OUTPUT: outputPath });
      assert.equal(c.isBound(DI_TYPES.GitPublisher), false);
      assert.equal(c.isBound(DI_TYPES.GitWorkspace), false);

      let untrustedReason: string | null = null;
      const calls: string[] = [];
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue({
        loadImplementDecideInput: async () =>
          ({
            context: { id: "impl-ctx" },
            prepared: { id: "impl-prep" },
          }) as never,
        loadReviseDecideInput: async () => {
          if (untrustedReason) throw new Error(untrustedReason);
          return {
            context: { id: "rev-ctx" },
            prepared: { id: "rev-prep" },
          } as never;
        },
      } as unknown as IWorkflowContextLoader);

      let implOutcome: "proceed" | "wait" = "proceed";
      c.rebind(DI_TYPES.ImplementDecideHandler).toConstantValue({
        decide: async (ctx: { id: string }, prep: { id: string }) => {
          calls.push(`impl:${ctx.id}:${prep.id}`);
          return ok(ErrorCode.Success, { outcome: implOutcome });
        },
      });
      c.rebind(DI_TYPES.ReviseDecideHandler).toConstantValue({
        decide: async (ctx: { id: string }, prep: { id: string }) => {
          calls.push(`rev:${ctx.id}:${prep.id}`);
          return ok(ErrorCode.Success, { outcome: "wait" as const });
        },
      });

      const router = c.get<IWorkflowRouter>(DI_TYPES.WorkflowRouter);

      const r1 = await router.run("implement-decide");
      assert.equal(r1.success, true);
      assert.match(readFileSync(outputPath, "utf8"), /outcome=proceed\n$/);

      writeFileSync(outputPath, "", "utf8");
      implOutcome = "wait";
      const r2 = await router.run("implement-decide");
      assert.equal(r2.success, true);
      assert.match(readFileSync(outputPath, "utf8"), /outcome=wait\n$/);

      writeFileSync(outputPath, "", "utf8");
      const r3 = await router.run("revise-pr-decide");
      assert.equal(r3.success, true);
      assert.match(readFileSync(outputPath, "utf8"), /outcome=wait\n$/);

      writeFileSync(outputPath, "", "utf8");
      untrustedReason = 'Ignored review by untrusted author "outsider"';
      const r4 = await router.run("revise-pr-decide");
      assert.equal(r4.success, true);
      assert.deepEqual(r4.data, {
        outcome: "skipped_untrusted",
        reason: untrustedReason,
      });
      assert.match(
        readFileSync(outputPath, "utf8"),
        /outcome=skipped_untrusted\n$/,
      );
      assert.deepEqual(calls, [
        "impl:impl-ctx:impl-prep",
        "impl:impl-ctx:impl-prep",
        "rev:rev-ctx:rev-prep",
      ]);

      const r5 = await router.run("unknown-stage");
      assert.equal(r5.success, false);
      assert.equal(r5.code, ErrorCode.ValidationError);
      assert.match(r5.message ?? "", /Unknown workflow stage: "unknown-stage"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("buildThinkContainer では IGitPublisher の解決が例外になる", () => {
    const c = buildThinkContainer({});
    assert.throws(() => c.get(DI_TYPES.GitPublisher));
    assert.ok(c.get(DI_TYPES.GitWorkspace));
    assert.throws(() => c.get(DI_TYPES.PatchVerificationLogic));
  });

  it("buildApplyContainer では IGitPublisher と PatchVerificationLogic が解決できる", () => {
    const c = buildApplyContainer({});
    assert.ok(c.get(DI_TYPES.GitPublisher));
    assert.ok(c.get(DI_TYPES.PatchVerificationLogic));
    assert.ok(c.get(DI_TYPES.GitWorkspace));
  });

  it("base / full コンテナのバインド定義: base に IGitPublisher はなく full / createContainer にはある", () => {
    assert.equal(buildBaseContainer({}).isBound(DI_TYPES.GitPublisher), false);
    assert.equal(buildThinkContainer({}).isBound(DI_TYPES.GitPublisher), false);
    assert.equal(buildFullContainer({}).isBound(DI_TYPES.GitPublisher), true);
    assert.equal(createContainer({}).isBound(DI_TYPES.GitPublisher), true);
  });

  it("IGitPublisher を import してよいのは workspace / di.config / Apply 系 Handler / stages の apply 入口のみ", () => {
    const allowed = [
      /^src\/workspace\//,
      /^src\/di\.config\.ts$/,
      /^src\/handler\/implement\/(Implement|ImplementApply|RevisePr|PromoteRelease)Handler\.ts$/,
      /^src\/stages\/apply-[^/]+\.ts$/,
    ];
    const offenders = collectTsFiles(join(root, "src"))
      .map((f) => f.slice(root.length + 1).replaceAll("\\", "/"))
      .filter((rel) =>
        extractImports(readFileSync(join(root, rel), "utf8")).some((i) =>
          /IGitPublisher(\.ts)?$|GitPublisher(\.ts)?$/.test(i),
        ),
      )
      .filter((rel) => !allowed.some((re) => re.test(rel)));
    assert.deepEqual(offenders, []);

    // Think 系クラス（ImplementThinkHandler）は IGitPublisher を一切 import / 注入せず、buildThinkContainer で解決できる。
    const thinkSrc = readFileSync(
      join(root, "src/handler/implement/ImplementThinkHandler.ts"),
      "utf8",
    );
    assert.doesNotMatch(thinkSrc, /GitPublisher/);
    const thinkContainer = buildThinkContainer({});
    assert.equal(thinkContainer.isBound(DI_TYPES.GitPublisher), false);
    assert.ok(thinkContainer.get(DI_TYPES.ImplementThinkHandler));
    assert.throws(() => thinkContainer.get(DI_TYPES.ImplementApplyHandler));
    assert.ok(buildApplyContainer({}).get(DI_TYPES.ImplementApplyHandler));
  });
});

describe("Handler / Logic の process.env 直接参照禁止", () => {
  for (const dir of ["src/handler", "src/logic"]) {
    it(`${dir} は process.env / ProcessEnv を直接参照しない`, () => {
      const root = resolve(import.meta.dirname, "..", dir);
      const offenders = collectTsFiles(root).filter((f) =>
        /process\.env|ProcessEnv/.test(readFileSync(f, "utf8")),
      );
      assert.deepEqual(offenders, []);
    });
  }
});

describe("Logger の依存方向と LOG_LEVEL 参照箇所", () => {
  it("process.env.LOG_LEVEL / env.LOG_LEVEL の参照は src/di.config.ts のみ", () => {
    const base = resolve(import.meta.dirname, "..");
    const files = [
      ...collectTsFiles(join(base, "src")),
      ...collectTsFiles(join(base, "core")),
    ];
    const offenders = files
      .filter((f) => /\bLOG_LEVEL\b/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(base.length + 1))
      .filter(
        (f) => f !== "src/di.config.ts" && !f.endsWith("LogLevelConst.ts"),
      )
      .filter((f) =>
        /(process\.env|\benv)\.LOG_LEVEL/.test(
          readFileSync(join(base, f), "utf8"),
        ),
      );
    assert.deepEqual(offenders, []);
  });

  it("core/entities/utility の Logger 関連ファイルは src/ を import しない", () => {
    const dir = resolve(import.meta.dirname, "..", "core/entities/utility");
    const offenders = ["Logger.ts", "LogFormatter.ts", "LogRecord.ts"].filter(
      (name) =>
        /from\s+["'](\.\.\/)+src\//.test(readFileSync(join(dir, name), "utf8")),
    );
    assert.deepEqual(offenders, []);
  });
});

function containsFunctionType(typeNode: ts.TypeNode | undefined): boolean {
  if (!typeNode) return false;
  if (ts.isFunctionTypeNode(typeNode)) return true;
  if (ts.isParenthesizedTypeNode(typeNode)) {
    return containsFunctionType(typeNode.type);
  }
  if (ts.isUnionTypeNode(typeNode) || ts.isIntersectionTypeNode(typeNode)) {
    return typeNode.types.some(containsFunctionType);
  }
  return false;
}

export function findOptionalInterfaceMethodViolations(
  filePath: string,
  sourceText: string,
): string[] {
  const sf = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isMethodSignature(node) && node.questionToken !== undefined) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      violations.push(
        `${filePath}:${line + 1}: optional method "${node.name.getText(sf)}?()"`,
      );
    } else if (
      ts.isPropertySignature(node) &&
      node.questionToken !== undefined &&
      containsFunctionType(node.type)
    ) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      violations.push(
        `${filePath}:${line + 1}: optional function property "${node.name.getText(sf)}?:"`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

describe("interface の任意メソッド禁止と DI 依存への ?.() 呼び出し禁止 (#1362)", () => {
  it("src/**/interfaces/** に任意メソッド宣言（method?() / method?: () => void）が 0 件である", () => {
    const repoRoot = resolve(import.meta.dirname, "..");
    const srcRoot = join(repoRoot, "src");
    const interfaceFiles = collectTsFiles(srcRoot).filter((f) =>
      f.replaceAll("\\", "/").includes("/interfaces/"),
    );
    assert.ok(interfaceFiles.length > 0);
    const violations = interfaceFiles.flatMap((file) => {
      const rel = file.slice(repoRoot.length + 1).replaceAll("\\", "/");
      return findOptionalInterfaceMethodViolations(
        rel,
        readFileSync(file, "utf8"),
      );
    });
    assert.deepEqual(violations, []);
  });

  it("任意メソッド検出は method?(): void と method?: () => void を違反とし、method(): void とデータ用の name?: string を違反としない", () => {
    assert.equal(
      findOptionalInterfaceMethodViolations(
        "src/sample/interfaces/ISample.ts",
        "export interface ISample { method?(): void; }",
      ).length,
      1,
    );
    assert.equal(
      findOptionalInterfaceMethodViolations(
        "src/sample/interfaces/ISample.ts",
        "export interface ISample { method?: () => void; }",
      ).length,
      1,
    );
    assert.equal(
      findOptionalInterfaceMethodViolations(
        "src/sample/interfaces/ISample.ts",
        "export type Ctx = { readonly reload?: (() => Promise<string>) | null; };",
      ).length,
      1,
    );
    assert.deepEqual(
      findOptionalInterfaceMethodViolations(
        "src/sample/interfaces/ISample.ts",
        [
          "export interface ISample {",
          "  method(): void;",
          "  name?: string;",
          "  readonly count?: number | null;",
          "  readonly reload: (() => Promise<string>) | null;",
          "}",
        ].join("\n"),
      ),
      [],
    );
  });

  it("src/ 内に DI で注入した依存を ?.() で呼ぶ箇所がない", () => {
    const repoRoot = resolve(import.meta.dirname, "..");
    const srcFiles = collectTsFiles(join(repoRoot, "src"));
    const offenders: string[] = [];
    for (const file of srcFiles) {
      const rel = file.slice(repoRoot.length + 1).replaceAll("\\", "/");
      const text = readFileSync(file, "utf8");
      const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node)) {
          if (node.questionDotToken !== undefined) {
            const { line } = sf.getLineAndCharacterOfPosition(
              node.getStart(sf),
            );
            offenders.push(`${rel}:${line + 1}: ${node.getText(sf)}`);
          } else if (
            ts.isPropertyAccessChain(node.expression) &&
            ts.isPropertyAccessExpression(node.expression.expression) &&
            node.expression.expression.expression.kind ===
              ts.SyntaxKind.ThisKeyword
          ) {
            const { line } = sf.getLineAndCharacterOfPosition(
              node.getStart(sf),
            );
            offenders.push(`${rel}:${line + 1}: ${node.getText(sf)}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    assert.deepEqual(offenders, []);
  });
});

export const MAX_LOGIC_IMPLEMENT_LINES = 600;

/**
 * #1365 時点で既に 600 行を超えている既存 Logic 実装ファイルの凍結上限マップ。
 * これらが現在行数を 1 行でも超えた場合、または 600 行以下に削減されたのに例外リストに残っている場合は違反とする。
 */
export const FROZEN_LOGIC_LINE_EXCEPTIONS: Readonly<Record<string, number>> = {
  "ConfigLogic.ts": 725,
  "CostDashboardClientAssets.ts": 619,
  "CostDashboardLogic.ts": 692,
  "CostDashboardRenderLogic.ts": 601,
  "FileBundleLogic.ts": 789,
  "RiskLogic.ts": 812,
};

export function findLogicLineLimitViolations(
  filePath: string,
  sourceText: string,
  maxLines: number = MAX_LOGIC_IMPLEMENT_LINES,
  exceptions: Readonly<Record<string, number>> = FROZEN_LOGIC_LINE_EXCEPTIONS,
): string[] {
  const fileName = filePath.split("/").pop() ?? filePath;
  const lines = sourceText.replace(/\n$/, "").split("\n").length;
  const frozenMax = exceptions[fileName];
  if (frozenMax !== undefined) {
    if (lines <= maxLines) {
      return [
        `${filePath}: ${lines} 行は通常上限 ${maxLines} 行以下のため FROZEN_LOGIC_LINE_EXCEPTIONS から削除してください`,
      ];
    }
    return lines > frozenMax
      ? [`${filePath}: ${lines} 行 (凍結上限 ${frozenMax} 行)`]
      : [];
  }
  return lines > maxLines
    ? [`${filePath}: ${lines} 行 (上限 ${maxLines} 行)`]
    : [];
}

function collectInterfaceMethods(filePath: string): string[] {
  const src = readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true);
  const methods: string[] = [];
  for (const stmt of sf.statements) {
    if (ts.isInterfaceDeclaration(stmt) && stmt.name.text.endsWith("Logic")) {
      for (const member of stmt.members) {
        if (ts.isMethodSignature(member)) {
          methods.push(member.name.getText(sf));
        }
      }
    }
  }
  return methods;
}

describe("PrMergeLogic / ProjectLogic ドメイン分割と Logic 行数上限規約 (#1365)", () => {
  const repoRoot = resolve(import.meta.dirname, "..");
  const logicImplDir = join(repoRoot, "src", "logic", "implement");
  const logicIfaceDir = join(repoRoot, "src", "logic", "interfaces");

  const splitLogicTokens = [
    DI_TYPES.DiscoveryLogic,
    DI_TYPES.RevisionLogic,
    DI_TYPES.ReleasePromotionLogic,
    DI_TYPES.ProtectedPathLogic,
    DI_TYPES.BranchNamingLogic,
    DI_TYPES.DecompositionLogic,
    DI_TYPES.SyncLogic,
    DI_TYPES.ParentAggregationLogic,
    DI_TYPES.ParentSplitLogic,
  ] as const;

  it("createContainer / buildDecideContainer / buildThinkContainer で 9 つの新 Logic と関連 Handler・ContextLoader がすべて解決できる", () => {
    for (const [label, container] of [
      ["createContainer", createContainer({})],
      ["buildDecideContainer", buildDecideContainer({})],
      ["buildThinkContainer", buildThinkContainer({})],
    ] as const) {
      for (const token of splitLogicTokens) {
        const a = container.get<unknown>(token);
        const b = container.get<unknown>(token);
        assert.ok(a, `${label}: expected binding for ${String(token)}`);
        assert.equal(a, b, `${label}: expected singleton for ${String(token)}`);
      }
      for (const token of [
        DI_TYPES.AdvanceParentProjectHandler,
        DI_TYPES.SyncKanbanHandler,
        DI_TYPES.DecomposeProjectHandler,
        DI_TYPES.DeployAndDiscoverHandler,
        DI_TYPES.PrBundleLoader,
        DI_TYPES.AutoMergeGate3ContextLoader,
        DI_TYPES.DeployAndDiscoverContextLoader,
        DI_TYPES.EvaluateGateBundleLoader,
        DI_TYPES.ImplementBundleLoader,
        DI_TYPES.ImplementContextLoader,
        DI_TYPES.PromoteReleaseBundleLoader,
        DI_TYPES.PromoteReleaseContextLoader,
        DI_TYPES.RevisePrBundleLoader,
        DI_TYPES.WorkflowContextLoader,
      ] as const) {
        assert.ok(
          container.get<unknown>(token),
          `${label}: expected ${String(token)} to resolve`,
        );
      }
    }
    const decideContainer = buildDecideContainer({});
    assert.ok(decideContainer.get(DI_TYPES.ReviseDecideHandler));

    const thinkContainer = buildThinkContainer({});
    for (const token of [
      DI_TYPES.ImplementThinkHandler,
      DI_TYPES.ImplementHandler,
      DI_TYPES.RevisePrThinkHandler,
      DI_TYPES.RevisePrApplySupport,
      DI_TYPES.RevisePrHandler,
      DI_TYPES.PromoteReleaseEffects,
      DI_TYPES.PromoteReleasePrepareHandler,
      DI_TYPES.PromoteReleaseThinkHandler,
      DI_TYPES.PromoteReleaseHandler,
      DI_TYPES.AutoMergeGate3Handler,
    ] as const) {
      assert.ok(thinkContainer.get(token), `think: ${String(token)}`);
    }

    const fullContainer = createContainer({});
    assert.ok(fullContainer.get(DI_TYPES.ImplementApplySupport));
    assert.ok(fullContainer.get(DI_TYPES.ImplementApplyHandler));
    assert.ok(fullContainer.get(DI_TYPES.PromoteReleaseApplyHandler));
  });

  it("旧 PrMergeLogic / ProjectLogic ファイル・インターフェース・DI トークンが存在せず、旧 55 公開メソッドが 9 つの新 interface のいずれか 1 つだけに存在する", () => {
    const diKeys = Object.keys(DI_TYPES);
    assert.equal(diKeys.includes("PrMergeLogic"), false);
    assert.equal(diKeys.includes("ProjectLogic"), false);
    const implFiles = readdirSync(logicImplDir);
    const ifaceFiles = readdirSync(logicIfaceDir);
    assert.equal(implFiles.includes("PrMergeLogic.ts"), false);
    assert.equal(implFiles.includes("ProjectLogic.ts"), false);
    assert.equal(ifaceFiles.includes("IPrMergeLogic.ts"), false);
    assert.equal(ifaceFiles.includes("IProjectLogic.ts"), false);

    const expectedFormerMethods = [
      // Former PrMergeLogic (28 methods)
      "resolveLatestApprovedCommitId",
      "countHumanChangesRequestedReviews",
      "evaluateGate3AutoMerge",
      "extractLinkedIssueNumber",
      "selectRevisionReplyTargetComments",
      "sanitizeRevisionReplies",
      "selectPendingRevisionReview",
      "buildRevisionSummaryComment",
      "formatCiFailureFeedback",
      "formatReviewFeedback",
      "evaluateReviewRevision",
      "evaluateRevisionDecision",
      "evaluateReleasePromotion",
      "evaluateMergeConflictAction",
      "canAttemptAiConflictResolution",
      "hasUnresolvedConflictMarkers",
      "findProtectedPathChanges",
      "shouldExplicitlyCloseLinkedIssueAfterMerge",
      "classifyLoopMergeTrigger",
      "buildDiscoveredIssueBody",
      "extractDiscoveredFrom",
      "countIssuesDiscoveredFrom",
      "countDiscoveredIssues",
      "isDuplicateIssueTitle",
      "evaluateChildDiscoveryAcceptance",
      "resolveDiscoveryTargetRepository",
      "evaluateDiscoveryQuota",
      "evaluateParentDiscoveryQuota",
      // Former ProjectLogic (27 methods)
      "isProjectIssue",
      "resolveTerminalStatus",
      "evaluateDecompositionEligibility",
      "resolveDecompositionMode",
      "evaluateSyncEligibility",
      "normalizeSyncChildRepositories",
      "extractExistingSyncedIssues",
      "planSyncTargetIssues",
      "normalizeDecomposedChildTask",
      "resolveChildTaskDependencyGraph",
      "resolveTargetRepository",
      "resolveGroupDecompositionTargets",
      "formatIssueReference",
      "buildProjectBaseBranch",
      "buildIssueWorkingBranch",
      "resolveImplementationBaseBranch",
      "aggregateParentStatus",
      "evaluateParentProjectCompletion",
      "isSyncParentIssue",
      "evaluateSyncParentCompletion",
      "evaluateProjectIntegrationAction",
      "parseParentSplitUnits",
      "evaluateParentSplitEligibility",
      "planParentSplit",
      "readParentSplitRecords",
      "writeParentSplitRecords",
      "resolveSyncParentAssessment",
    ];
    assert.equal(expectedFormerMethods.length, 55);

    const splitInterfaces = [
      "IDiscoveryLogic.ts",
      "IRevisionLogic.ts",
      "IReleasePromotionLogic.ts",
      "IProtectedPathLogic.ts",
      "IBranchNamingLogic.ts",
      "IDecompositionLogic.ts",
      "ISyncLogic.ts",
      "IParentAggregationLogic.ts",
      "IParentSplitLogic.ts",
    ];
    const methodOwners = new Map<string, string[]>();
    for (const ifaceFile of splitInterfaces) {
      for (const m of collectInterfaceMethods(join(logicIfaceDir, ifaceFile))) {
        const owners = methodOwners.get(m) ?? [];
        owners.push(ifaceFile);
        methodOwners.set(m, owners);
      }
    }
    assert.equal(methodOwners.size, 55);
    for (const expected of expectedFormerMethods) {
      assert.equal(
        methodOwners.get(expected)?.length,
        1,
        `Method "${expected}" must exist in exactly 1 split interface, found in: ${JSON.stringify(methodOwners.get(expected) ?? [])}`,
      );
    }
  });

  it("ParentAggregationLogic → SyncLogic → DecompositionLogic の単方向依存が守られ、logic 実装間の循環依存が 0 件である", () => {
    const parentAggImports = extractImports(
      readFileSync(join(logicImplDir, "ParentAggregationLogic.ts"), "utf8"),
    );
    const syncImports = extractImports(
      readFileSync(join(logicImplDir, "SyncLogic.ts"), "utf8"),
    );
    const decompImports = extractImports(
      readFileSync(join(logicImplDir, "DecompositionLogic.ts"), "utf8"),
    );

    assert.equal(
      parentAggImports.some((s) => s.endsWith("/ISyncLogic.ts")),
      true,
    );
    assert.equal(
      parentAggImports.some((s) => s.includes("DecompositionLogic")),
      false,
    );
    assert.equal(
      syncImports.some((s) => s.endsWith("/IDecompositionLogic.ts")),
      true,
    );
    assert.equal(
      syncImports.some((s) => s.includes("ParentAggregationLogic")),
      false,
    );
    assert.equal(
      decompImports.some(
        (s) => s.includes("SyncLogic") || s.includes("ParentAggregationLogic"),
      ),
      false,
    );

    // Build adjacency graph among all Logic services (mapping I<Name>Logic -> <Name>Logic)
    const implFiles = readdirSync(logicImplDir).filter((f) =>
      f.endsWith(".ts"),
    );
    const adj = new Map<string, string[]>();
    for (const file of implFiles) {
      const node = file.replace(/\.ts$/, "");
      const specs = extractImports(
        readFileSync(join(logicImplDir, file), "utf8"),
      );
      const deps: string[] = [];
      for (const spec of specs) {
        if (!spec.startsWith(".")) continue;
        const resolvedBase = (spec.split("/").pop() ?? "").replace(/\.ts$/, "");
        const targetNode =
          resolvedBase.startsWith("I") && resolvedBase.endsWith("Logic")
            ? resolvedBase.slice(1)
            : resolvedBase;
        if (targetNode && targetNode !== node) deps.push(targetNode);
      }
      adj.set(node, deps);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycles: string[] = [];
    const dfs = (n: string, stack: string[]): void => {
      if (visiting.has(n)) {
        cycles.push([...stack, n].join(" -> "));
        return;
      }
      if (visited.has(n)) return;
      visiting.add(n);
      for (const next of adj.get(n) ?? []) {
        if (adj.has(next)) dfs(next, [...stack, n]);
      }
      visiting.delete(n);
      visited.add(n);
    };
    for (const node of adj.keys()) dfs(node, []);
    assert.deepEqual(cycles, []);
  });

  it("src/logic/implement/*.ts が 600 行上限（凍結例外を除く）を満たしている", () => {
    const files = readdirSync(logicImplDir)
      .filter((f) => f.endsWith(".ts"))
      .sort();
    assert.ok(files.length >= 25);
    for (const exemptName of Object.keys(FROZEN_LOGIC_LINE_EXCEPTIONS)) {
      assert.equal(
        files.includes(exemptName),
        true,
        `Stale exception entry: ${exemptName}`,
      );
    }
    const violations = files.flatMap((file) =>
      findLogicLineLimitViolations(
        `src/logic/implement/${file}`,
        readFileSync(join(logicImplDir, file), "utf8"),
      ),
    );
    assert.deepEqual(violations, []);
  });

  it("Logic 行数上限検査は上限ちょうど（600 行）で通り、上限 + 1 行（601 行）および凍結上限超過で失敗する", () => {
    assert.deepEqual(
      findLogicLineLimitViolations(
        "src/logic/implement/SampleLogic.ts",
        "x\n".repeat(600),
      ),
      [],
    );
    assert.equal(
      findLogicLineLimitViolations(
        "src/logic/implement/SampleLogic.ts",
        "x\n".repeat(601),
      ).length,
      1,
    );
    assert.deepEqual(
      findLogicLineLimitViolations(
        "src/logic/implement/RiskLogic.ts",
        "x\n".repeat(812),
      ),
      [],
    );
    assert.equal(
      findLogicLineLimitViolations(
        "src/logic/implement/RiskLogic.ts",
        "x\n".repeat(813),
      ).length,
      1,
    );
    assert.equal(
      findLogicLineLimitViolations(
        "src/logic/implement/RiskLogic.ts",
        "x\n".repeat(600),
      ).length,
      1,
    );
  });
});

function collectVoAndDtoSymbolNames(repoRoot: string): ReadonlySet<string> {
  const names = new Set<string>();
  const voDir = join(repoRoot, "core", "entities", "vo");
  for (const entry of readdirSync(voDir)) {
    if (!entry.endsWith(".ts") || entry === "index.ts") continue;
    const src = readFileSync(join(voDir, entry), "utf8");
    const sf = ts.createSourceFile(entry, src, ts.ScriptTarget.Latest, true);
    for (const stmt of sf.statements) {
      if (!ts.isClassDeclaration(stmt) || !stmt.name) continue;
      const isExported = stmt.modifiers?.some(
        (m) => m.kind === ts.SyntaxKind.ExportKeyword,
      );
      if (isExported) names.add(stmt.name.text);
    }
  }
  const dtoDir = join(repoRoot, "core", "entities", "dto");
  for (const entry of readdirSync(dtoDir)) {
    if (!entry.endsWith(".ts") || entry === "index.ts") continue;
    const src = readFileSync(join(dtoDir, entry), "utf8");
    const sf = ts.createSourceFile(entry, src, ts.ScriptTarget.Latest, true);
    for (const stmt of sf.statements) {
      if (
        (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) &&
        stmt.name.text.endsWith("Dto")
      ) {
        names.add(stmt.name.text);
      }
    }
  }
  return names;
}

function collectVoNormalizationExportNames(
  repoRoot: string,
): ReadonlySet<string> {
  const filePath = join(
    repoRoot,
    "core",
    "entities",
    "utility",
    "VoNormalization.ts",
  );
  const src = readFileSync(filePath, "utf8");
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  for (const stmt of sf.statements) {
    const isExported = ts.canHaveModifiers(stmt)
      ? ts
          .getModifiers(stmt)
          ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      : false;
    if (!isExported) continue;
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      names.add(stmt.name.text);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.add(decl.name.text);
      }
    } else if (
      (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) &&
      stmt.name
    ) {
      names.add(stmt.name.text);
    }
  }
  return names;
}

export function findLogicUnwrapAndGetValueViolations(
  filePath: string,
  sourceText: string,
): string[] {
  const sf = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const violations: string[] = [];
  const report = (node: ts.Node, reason: string): void => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    violations.push(`${filePath}:${line + 1}: ${reason}`);
  };
  const isGetValueAccess = (expr: ts.Expression): boolean => {
    const target = ts.isParenthesizedExpression(expr) ? expr.expression : expr;
    if (
      ts.isPropertyAccessExpression(target) &&
      target.name.text === "getValue"
    ) {
      return true;
    }
    if (
      ts.isElementAccessExpression(target) &&
      ts.isStringLiteralLike(target.argumentExpression) &&
      target.argumentExpression.text === "getValue"
    ) {
      return true;
    }
    return false;
  };
  const isTypeofGetValue = (expr: ts.Expression): boolean =>
    ts.isTypeOfExpression(expr) && isGetValueAccess(expr.expression);
  const isFunctionString = (expr: ts.Expression): boolean =>
    ts.isStringLiteralLike(expr) && expr.text === "function";

  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        (op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          op === ts.SyntaxKind.EqualsEqualsToken ||
          op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
          op === ts.SyntaxKind.ExclamationEqualsToken) &&
        ((isTypeofGetValue(node.left) && isFunctionString(node.right)) ||
          (isFunctionString(node.left) && isTypeofGetValue(node.right)))
      ) {
        report(node, `getValue === "function" 判定は禁止: ${node.getText(sf)}`);
      }
      if (
        op === ts.SyntaxKind.InKeyword &&
        ts.isStringLiteralLike(node.left) &&
        node.left.text === "getValue"
      ) {
        report(node, `"getValue" in 判定は禁止: ${node.getText(sf)}`);
      }
    }
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isMethodDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name) &&
      /^unwrap/i.test(node.name.text)
    ) {
      report(
        node.name,
        `ローカル unwrap* ヘルパー定義は禁止: ${node.name.text}`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

export function findLogicMixedVoUnionViolations(
  filePath: string,
  sourceText: string,
  voAndDtoNames: ReadonlySet<string>,
): string[] {
  const sf = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const unwrapParens = (t: ts.TypeNode): ts.TypeNode =>
    ts.isParenthesizedTypeNode(t) ? unwrapParens(t.type) : t;
  const isNullishBranch = (raw: ts.TypeNode): boolean => {
    const t = unwrapParens(raw);
    return (
      t.kind === ts.SyntaxKind.UndefinedKeyword ||
      (ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword)
    );
  };

  // 同一ファイル内の VO/DTO エイリアス（例: `type RiskFloorInput = RiskFloorVo`）も解決する
  const knownVoOrDto = new Set<string>(voAndDtoNames);
  const isVoOrDtoBranch = (raw: ts.TypeNode): boolean => {
    const t = unwrapParens(raw);
    if (ts.isTypeOperatorNode(t)) {
      return isVoOrDtoBranch(t.type);
    }
    if (ts.isArrayTypeNode(t)) {
      return isVoOrDtoBranch(t.elementType);
    }
    if (ts.isIndexedAccessTypeNode(t)) {
      return isVoOrDtoBranch(t.objectType);
    }
    if (ts.isTypeReferenceNode(t)) {
      const name = t.typeName.getText(sf).split(".").pop() ?? "";
      if (knownVoOrDto.has(name)) return true;
      if (
        (name === "Nullable" ||
          name === "NonNullable" ||
          name === "Partial" ||
          name === "Readonly" ||
          name === "Pick" ||
          name === "Omit" ||
          name === "Array" ||
          name === "ReadonlyArray") &&
        t.typeArguments &&
        t.typeArguments.length > 0 &&
        t.typeArguments[0]
      ) {
        return isVoOrDtoBranch(t.typeArguments[0]);
      }
    }
    return false;
  };

  let addedAlias = true;
  while (addedAlias) {
    addedAlias = false;
    for (const stmt of sf.statements) {
      if (
        ts.isTypeAliasDeclaration(stmt) &&
        !knownVoOrDto.has(stmt.name.text)
      ) {
        const rhs = unwrapParens(stmt.type);
        if (ts.isUnionTypeNode(rhs)) {
          const nonNullish = rhs.types.filter((b) => !isNullishBranch(b));
          if (nonNullish.length > 0 && nonNullish.every(isVoOrDtoBranch)) {
            knownVoOrDto.add(stmt.name.text);
            addedAlias = true;
          }
        } else if (isVoOrDtoBranch(rhs)) {
          knownVoOrDto.add(stmt.name.text);
          addedAlias = true;
        }
      }
    }
  }

  const violations: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isUnionTypeNode(node)) {
      const nonNullish = node.types.filter((b) => !isNullishBranch(b));
      if (nonNullish.length >= 2) {
        const hasVo = nonNullish.some(isVoOrDtoBranch);
        const hasNonVo = nonNullish.some((b) => !isVoOrDtoBranch(b));
        if (hasVo && hasNonVo) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          violations.push(`${filePath}:${line + 1}: ${node.getText(sf)}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

export function findLogicVoNormalizationImportViolations(
  filePath: string,
  sourceText: string,
  voNormalizationExportNames: ReadonlySet<string>,
): string[] {
  const sf = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const violations: string[] = [];
  const utilityNamespaceIdents = new Set<string>();
  const report = (node: ts.Node, reason: string): void => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    violations.push(`${filePath}:${line + 1}: ${reason}`);
  };
  const isVoNormPath = (spec: string): boolean =>
    /(?:^|\/)VoNormalization(?:\.[cm]?tsx?)?$/.test(spec);
  const isUtilityBarrelPath = (spec: string): boolean =>
    /(?:^|\/)entities\/utility(?:\/index(?:\.[cm]?tsx?)?)?$/.test(spec);

  for (const stmt of sf.statements) {
    if (
      (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteralLike(stmt.moduleSpecifier)
    ) {
      const spec = stmt.moduleSpecifier.text;
      if (isVoNormPath(spec)) {
        report(stmt, `VoNormalization の直接 import/re-export は禁止: ${spec}`);
        continue;
      }
      if (isUtilityBarrelPath(spec) && ts.isImportDeclaration(stmt)) {
        const bindings = stmt.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            const importedName = (el.propertyName ?? el.name).text;
            if (voNormalizationExportNames.has(importedName)) {
              report(
                el,
                `utility バレル経由での VoNormalization シンボル import は禁止: ${importedName}`,
              );
            }
          }
        } else if (bindings && ts.isNamespaceImport(bindings)) {
          utilityNamespaceIdents.add(bindings.name.text);
        }
      }
    }
  }

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      isVoNormPath(node.arguments[0].text)
    ) {
      report(
        node,
        `VoNormalization の動的 import は禁止: ${node.arguments[0].text}`,
      );
    }
    if (
      utilityNamespaceIdents.size > 0 &&
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      utilityNamespaceIdents.has(node.expression.text) &&
      voNormalizationExportNames.has(node.name.text)
    ) {
      report(
        node,
        `utility 名前空間経由での VoNormalization シンボル参照は禁止: ${node.getText(sf)}`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

describe("Logic VO 専用化・境界変換集約規約 (#1367)", () => {
  const repoRoot = resolve(import.meta.dirname, "..");
  const logicDir = join(repoRoot, "src", "logic");
  const logicIfaceDir = join(logicDir, "interfaces");
  const voAndDtoNames = collectVoAndDtoSymbolNames(repoRoot);
  const voNormExports = collectVoNormalizationExportNames(repoRoot);

  it("src/logic/** および WorkspaceFileReader.ts に getValue === 'function'・'getValue' in・ローカル unwrap* 定義が 0 件である", () => {
    const targets = [
      ...collectTsFiles(logicDir),
      join(repoRoot, "src", "workspace", "implement", "WorkspaceFileReader.ts"),
    ];
    const violations = targets.flatMap((abs) =>
      findLogicUnwrapAndGetValueViolations(
        abs.slice(repoRoot.length + 1),
        readFileSync(abs, "utf8"),
      ),
    );
    assert.deepEqual(violations, []);
  });

  it("unwrap* / getValue 判定検査は違反コードが混入すると確実に失敗する", () => {
    assert.equal(
      findLogicUnwrapAndGetValueViolations(
        "src/logic/implement/Bad.ts",
        'const x = typeof v.getValue === "function" ? v.getValue() : v;',
      ).length,
      1,
    );
    assert.equal(
      findLogicUnwrapAndGetValueViolations(
        "src/logic/implement/Bad.ts",
        'const x = "getValue" in rawPattern ? rawPattern.getValue() : "";',
      ).length,
      1,
    );
    assert.equal(
      findLogicUnwrapAndGetValueViolations(
        "src/logic/implement/Bad.ts",
        "const unwrapLimit = (v: unknown) => v; function unwrapStr(s: string) { return s; }",
      ).length,
      2,
    );
  });

  it("src/logic/interfaces/** に VO とプリミティブ／非 VO の混在ユニオン型が 0 件である", () => {
    assert.ok(voAndDtoNames.has("PositiveIntVo"));
    assert.ok(voAndDtoNames.has("RiskMatrixDto"));
    const ifaceFiles = collectTsFiles(logicIfaceDir);
    assert.ok(ifaceFiles.length >= 25);
    const violations = ifaceFiles.flatMap((abs) =>
      findLogicMixedVoUnionViolations(
        abs.slice(repoRoot.length + 1),
        readFileSync(abs, "utf8"),
        voAndDtoNames,
      ),
    );
    assert.deepEqual(violations, []);
  });

  it("混在ユニオン検査は VO 同士や VO | null | undefined を許可し、VO + プリミティブ／Plain／Value 混在で失敗する", () => {
    assert.deepEqual(
      findLogicMixedVoUnionViolations(
        "src/logic/interfaces/IOkLogic.ts",
        `
        export type Mode = "group" | "sync";
        export interface IOkLogic {
          a(limit?: PositiveIntVo | null): TitleVo | TextVo;
          b(body: BodyVo | null | undefined, deps?: readonly (number | string)[]): void;
        }
        `,
        voAndDtoNames,
      ),
      [],
    );
    for (const badType of [
      "PositiveIntVo | number | null",
      "LabelName | string",
      "FlagVo | boolean",
      "RiskMatrixDto | RiskMatrixPlain",
      "RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue",
      "TextVo | { readonly filePath: TextVo }",
    ]) {
      assert.equal(
        findLogicMixedVoUnionViolations(
          "src/logic/interfaces/IBadLogic.ts",
          `export interface IBadLogic { run(x: ${badType}): void; }`,
          voAndDtoNames,
        ).length,
        1,
        `expected violation for ${badType}`,
      );
    }
  });

  it("src/logic/** から VoNormalization が直接・バレル経由ともに一切 import されていない", () => {
    assert.ok(voNormExports.has("toPositiveIntVoOrNull"));
    assert.ok(voNormExports.has("toLabelNameList"));
    const violations = collectTsFiles(logicDir).flatMap((abs) =>
      findLogicVoNormalizationImportViolations(
        abs.slice(repoRoot.length + 1),
        readFileSync(abs, "utf8"),
        voNormExports,
      ),
    );
    assert.deepEqual(violations, []);
  });

  it("VoNormalization 参照禁止検査は直接 import・バレル named import・名前空間参照で失敗し、他の utility import は許可する", () => {
    assert.deepEqual(
      findLogicVoNormalizationImportViolations(
        "src/logic/implement/OkLogic.ts",
        'import { isAcceptanceCriteriaSatisfied } from "../../../core/entities/utility/index.ts";',
        voNormExports,
      ),
      [],
    );
    assert.equal(
      findLogicVoNormalizationImportViolations(
        "src/logic/implement/Bad1.ts",
        'import { toPositiveIntVoOrNull } from "../../../core/entities/utility/VoNormalization.ts";',
        voNormExports,
      ).length,
      1,
    );
    assert.equal(
      findLogicVoNormalizationImportViolations(
        "src/logic/implement/Bad2.ts",
        'import { toLabelNameList } from "../../../core/entities/utility/index.ts";',
        voNormExports,
      ).length,
      1,
    );
    assert.equal(
      findLogicVoNormalizationImportViolations(
        "src/logic/implement/Bad3.ts",
        'import * as util from "../../../core/entities/utility/index.ts"; const v = util.toCountVo(1);',
        voNormExports,
      ).length,
      1,
    );
  });
});
