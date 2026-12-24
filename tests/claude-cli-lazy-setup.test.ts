import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import {
  type ClaudeCliSetupFn,
  type ClaudeProcessRunnerFn,
  type IGitHubHttpClient,
  type ILogger,
  type ITemplateRenderer,
  Logger,
  ShellExecutor,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  AnthropicAuthModeVo,
  ExitCodeVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createClaudeCliSetup, createContainer } from "../src/di.config.ts";
import { CacheLogic } from "../src/logic/implement/CacheLogic.ts";
import { ClaudeRepositoryImpl } from "../src/repository/implement/ClaudeRepositoryImpl.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../src/repository/interfaces/IOidcAuthProvider.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";

const buildRepoContainer = (
  order: string[],
  setup?: ClaudeCliSetupFn,
): Container => {
  const c = new Container();
  c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
    new TemplateRenderer(),
  );
  c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
  c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider).toConstantValue({
    resolveAuth: () => ({
      mode: AnthropicAuthModeVo.ApiKey,
      oidc: null,
      apiKey: new TextVo("k"),
    }),
    prepareAuthEnv: async () => {
      order.push("auth");
      return { env: { PATH: "/x" }, cleanup: () => {} };
    },
  } as unknown as IOidcAuthProvider);
  const runner: ClaudeProcessRunnerFn = async (_cmd, _args, opts) => {
    order.push("spawn");
    const envelope = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: '{"ok":true}',
    });
    return {
      code: new ExitCodeVo(0),
      stdout: new TextVo(opts.inheritStdio ? "" : envelope),
      stderr: new TextVo(""),
    };
  };
  c.bind<ClaudeProcessRunnerFn>(DI_TYPES.ClaudeProcessRunner).toConstantValue(
    runner,
  );
  if (setup)
    c.bind<ClaudeCliSetupFn>(DI_TYPES.ClaudeCliSetup).toConstantValue(setup);
  c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
    .to(ClaudeRepositoryImpl)
    .inSingletonScope();
  return c;
};

describe("Lazy Claude CLI setup (ClaudeRepositoryImpl + DI_TYPES.ClaudeCliSetup)", () => {
  it("runs the injected setup exactly once, before auth env is prepared, across runJson / runAgent", async () => {
    const order: string[] = [];
    let calls = 0;
    const repo = buildRepoContainer(order, () => {
      calls++;
      order.push("setup");
    }).get<IClaudeRepository>(DI_TYPES.ClaudeRepository);

    assert.deepEqual(await repo.runJson({ prompt: new TextVo("a") }), {
      ok: true,
    });
    assert.deepEqual(await repo.runJson({ prompt: new TextVo("b") }), {
      ok: true,
    });
    await repo.runAgent({ prompt: new TextVo("c") });
    assert.equal(calls, 1);
    assert.deepEqual(order.slice(0, 3), ["setup", "auth", "spawn"]);
  });

  it("works unchanged when no setup function is bound", async () => {
    const order: string[] = [];
    const repo = buildRepoContainer(order).get<IClaudeRepository>(
      DI_TYPES.ClaudeRepository,
    );
    assert.deepEqual(await repo.runJson({ prompt: new TextVo("a") }), {
      ok: true,
    });
    await repo.runAgent({ prompt: new TextVo("b") });
    assert.deepEqual(order, ["auth", "spawn", "auth", "spawn"]);
  });

  it("does not run setup (nor `command -v claude`) when only Contexts are loaded", async () => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-lazy-cli-"));
    try {
      const eventPath = join(dir, "event.json");
      writeFileSync(
        eventPath,
        JSON.stringify({
          action: "opened",
          issue: {
            number: 242,
            state: "open",
            title: "Lazy CLI",
            body: "",
            labels: [{ name: "AI" }],
            parent_issue_url: null,
            sub_issues_summary: { total: 0 },
          },
          pull_request: {
            number: 300,
            state: "open",
            title: "feat: #242",
            body: "Refs #242",
            mergeable: true,
            mergeable_state: "clean",
            head: { ref: "feature/issue-242" },
            base: { ref: "develop" },
            labels: [{ name: "AI" }],
          },
          repository: { default_branch: "develop" },
        }),
      );
      const container = createContainer({
        GITHUB_REPOSITORY: "mamepon-developers/toheros",
        GITHUB_EVENT_PATH: eventPath,
        STAGE_ISSUE_NUMBER: "242",
        STAGE_PR_NUMBER: "300",
        STAGE_EVENT_ACTION: "opened",
      });
      container
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          rest: async <T>(path: string): Promise<T> =>
            (path.endsWith("/issues/242")
              ? { number: 242, state: "open", title: "t", body: "", labels: [] }
              : []) as T,
          graphql: async <T>(): Promise<T> => ({}) as T,
        });
      const shellCmds: string[] = [];
      container.rebind(DI_TYPES.ShellExecutor).toConstantValue(
        new ShellExecutor({
          runFn: (cmd) => {
            shellCmds.push(cmd);
          },
          captureFn: (cmd) => {
            shellCmds.push(cmd);
            return "";
          },
        }),
      );
      let calls = 0;
      container
        .rebind<ClaudeCliSetupFn>(DI_TYPES.ClaudeCliSetup)
        .toConstantValue(() => {
          calls++;
        });
      const loader = container.get<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      );
      await loader.loadWriteSpecContext();
      await loader.loadPromoteReleaseContext();
      assert.equal(calls, 0);
      assert.equal(
        shellCmds.some((c) => /command -v claude|claude-code/.test(c)),
        false,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("binds a real setup in createContainer that follows planClaudeCliInstall (skip / use-cache / install)", () => {
    const run = (claudePath: string, cached: boolean, prefix?: string) => {
      const cmds: string[] = [];
      const pathEnv: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
      createClaudeCliSetup(
        new CacheLogic(),
        new ShellExecutor({
          runFn: (c) => {
            cmds.push(c);
          },
          captureFn: (c) => {
            cmds.push(c);
            return claudePath;
          },
        }),
        { TOHEROS_CLAUDE_CLI_PREFIX: prefix ?? "/cache/cli" },
        () => cached,
        pathEnv,
      )();
      return { cmds, path: pathEnv.PATH };
    };
    assert.deepEqual(run("/usr/bin/claude", false), {
      cmds: ["command -v claude"],
      path: "/usr/bin",
    });
    assert.deepEqual(run("", true), {
      cmds: ["command -v claude"],
      path: "/cache/cli/bin:/usr/bin",
    });
    assert.deepEqual(run("", false), {
      cmds: [
        "command -v claude",
        'npm install -g --prefix "/cache/cli" @anthropic-ai/claude-code',
      ],
      path: "/cache/cli/bin:/usr/bin",
    });

    const setup = createContainer({}).get<ClaudeCliSetupFn>(
      DI_TYPES.ClaudeCliSetup,
    );
    assert.equal(typeof setup, "function");
  });

  it("prefers TOHEROS_CLAUDE_CLI_PREFIX (set by reusable-*.yml) and ignores legacy CLAUDE_CLI_CACHE_PREFIX", () => {
    const run = (env: NodeJS.ProcessEnv) => {
      const pathEnv: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
      const shell = new ShellExecutor({ runFn: () => {}, captureFn: () => "" });
      createClaudeCliSetup(new CacheLogic(), shell, env, () => true, pathEnv)();
      return pathEnv.PATH;
    };
    const legacy = { CLAUDE_CLI_CACHE_PREFIX: "/legacy/cli" };
    assert.equal((run(legacy) ?? "").includes("/legacy/cli/bin"), false);
    assert.equal(
      run({ ...legacy, TOHEROS_CLAUDE_CLI_PREFIX: "/wf/cli" }),
      "/wf/cli/bin:/usr/bin",
    );
  });

  it("runs the real createContainer setup once end-to-end through IClaudeRepository.runJson", async () => {
    const container = createContainer({});
    const shellCmds: string[] = [];
    container.rebind(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: (cmd) => {
          shellCmds.push(cmd);
        },
        captureFn: (cmd) => {
          shellCmds.push(cmd);
          return "/usr/bin/claude";
        },
      }),
    );
    container
      .rebind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider)
      .toConstantValue({
        resolveAuth: () => ({
          mode: AnthropicAuthModeVo.ApiKey,
          oidc: null,
          apiKey: new TextVo("k"),
        }),
        prepareAuthEnv: async () => ({ env: {}, cleanup: () => {} }),
      } as unknown as IOidcAuthProvider);
    const runner: ClaudeProcessRunnerFn = async () => ({
      code: new ExitCodeVo(0),
      stdout: new TextVo('{"ok":true}'),
      stderr: new TextVo(""),
    });
    container
      .bind<ClaudeProcessRunnerFn>(DI_TYPES.ClaudeProcessRunner)
      .toConstantValue(runner);
    const repo = container.get<IClaudeRepository>(DI_TYPES.ClaudeRepository);
    assert.deepEqual(shellCmds, []);
    assert.deepEqual(await repo.runJson({ prompt: new TextVo("a") }), {
      ok: true,
    });
    assert.deepEqual(await repo.runJson({ prompt: new TextVo("b") }), {
      ok: true,
    });
    assert.deepEqual(shellCmds, ["command -v claude"]);
  });

  it("retries the setup on the next call when it throws (cliReady is not set)", async () => {
    const order: string[] = [];
    let calls = 0;
    const repo = buildRepoContainer(order, () => {
      calls++;
      if (calls === 1) throw new Error("npm install failed");
    }).get<IClaudeRepository>(DI_TYPES.ClaudeRepository);

    await assert.rejects(
      repo.runJson({ prompt: new TextVo("a") }),
      /npm install failed/,
    );
    assert.deepEqual(order, []);
    assert.deepEqual(await repo.runJson({ prompt: new TextVo("b") }), {
      ok: true,
    });
    assert.deepEqual(await repo.runJson({ prompt: new TextVo("c") }), {
      ok: true,
    });
    assert.equal(calls, 2);
  });
});
