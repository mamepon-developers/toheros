import "reflect-metadata";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container, injectable } from "inversify";
import {
  CLAUDE_TOOLS_NONE,
  CLAUDE_TOOLS_READONLY,
} from "../core/entities/constants/index.ts";
import type {
  OidcConfigDto,
  ResolvedAnthropicAuthDto,
} from "../core/entities/dto/index.ts";
import type {
  ClaudeProcessRunnerFn,
  ITemplateRenderer,
  PreparedClaudeAuthEnv,
} from "../core/entities/utility/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import {
  AnthropicAuthModeVo,
  AnthropicOidcVo,
  ExitCodeVo,
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
  UsdBudgetVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { ClaudeRepositoryImpl } from "../src/repository/implement/ClaudeRepositoryImpl.ts";
import { OidcAuthProviderImpl } from "../src/repository/implement/OidcAuthProviderImpl.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../src/repository/interfaces/IOidcAuthProvider.ts";

describe("Repository layer (IOidcAuthProvider + IClaudeRepository)", () => {
  it("keeps src/repository/ free of dto/ subdirectory and router / handler / presenter / logic / legacy dependencies", () => {
    const repoRoot = join(import.meta.dirname, "..", "src", "repository");
    assert.equal(existsSync(join(repoRoot, "dto")), false);
    for (const sub of ["interfaces", "implement"]) {
      for (const file of readdirSync(join(repoRoot, sub))) {
        const src = readFileSync(join(repoRoot, sub, file), "utf8");
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(router|handler|presenter|logic|stages|policies|types)\//,
          file,
        );
      }
    }
    const implSrc = readFileSync(
      join(repoRoot, "implement", "ClaudeRepositoryImpl.ts"),
      "utf8",
    );
    assert.doesNotMatch(
      implSrc,
      /OidcAuthProviderImpl/,
      "ClaudeRepositoryImpl must not import concrete OidcAuthProviderImpl",
    );
  });

  it("validates ExitCodeVo, TemplateVariablesVo, and AnthropicOidcVo.fromPartial value objects", () => {
    assert.equal(new ExitCodeVo(0).isValid(), true);
    assert.equal(new ExitCodeVo(1).isValid(), true);
    assert.equal(new ExitCodeVo(-1).isValid(), true);
    assert.equal(new ExitCodeVo(1.5).isValid(), false);
    assert.equal(new ExitCodeVo(Number.NaN).isValid(), false);
    assert.equal(new ExitCodeVo(0).equals(new ExitCodeVo(0)), true);

    const varsA = TemplateVariablesVo.fromPlain({
      TARGET: "issue-830",
      COUNT: 3,
      FLAG: true,
      EMPTY: null,
    });
    const varsB = TemplateVariablesVo.fromPlain({
      TARGET: "issue-830",
      COUNT: "3",
      FLAG: "true",
      EMPTY: "",
    });
    assert.equal(varsA.isValid(), true);
    assert.equal(varsA.equals(varsB), true);
    assert.equal(varsA.get("TARGET")?.getValue(), "issue-830");
    assert.deepEqual(varsA.toPlain(), {
      TARGET: "issue-830",
      COUNT: "3",
      FLAG: "true",
      EMPTY: "",
    });

    const partialOidc = AnthropicOidcVo.fromPartial({
      federationRuleId: "fdrl_x",
      organizationId: "org_x",
    });
    assert.equal(partialOidc.isValid(), true);
    assert.equal(partialOidc.audience.getValue(), "https://api.anthropic.com");
    assert.equal(partialOidc.serviceAccountId.getValue(), "");
  });

  it("resolves OidcAuthProviderImpl via Inversify and handles OIDC / ANTHROPIC_API_KEY fallback & profile writing", async () => {
    const c = new Container();
    c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider)
      .to(OidcAuthProviderImpl)
      .inSingletonScope();
    const oidc = c.get<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider);

    const resolvedOidc = oidc.resolveAuth({
      ANTHROPIC_FEDERATION_RULE_ID: "fdrl_1",
      ANTHROPIC_ORGANIZATION_ID: "org_1",
    });
    assert.equal(resolvedOidc.mode.equals(AnthropicAuthModeVo.Oidc), true);
    assert.equal(
      resolvedOidc.oidc?.audience.getValue(),
      "https://api.anthropic.com",
    );
    assert.equal(resolvedOidc.apiKey, null);

    const resolvedKey = oidc.resolveAuth({ ANTHROPIC_API_KEY: "sk-ant-key" });
    assert.equal(resolvedKey.mode.equals(AnthropicAuthModeVo.ApiKey), true);
    assert.equal(resolvedKey.oidc, null);
    assert.equal(resolvedKey.apiKey?.getValue(), "sk-ant-key");
    assert.equal(
      oidc.hasConfiguredAuth({ ANTHROPIC_API_KEY: "sk-ant-key" }),
      true,
    );
    assert.equal(oidc.hasConfiguredAuth({}), false);
    assert.throws(
      () => oidc.resolveAuth({ ANTHROPIC_FEDERATION_RULE_ID: "fdrl_only" }),
      /requires both/,
    );

    const preparedKey = await oidc.prepareAuthEnv(undefined, {
      ANTHROPIC_API_KEY: "sk-ant-fallback",
    });
    assert.equal(preparedKey.env.ANTHROPIC_API_KEY, "sk-ant-fallback");
    preparedKey.cleanup();

    const dir = mkdtempSync(join(tmpdir(), "repo-oidc-"));
    try {
      const profileDir = oidc.writeFederationProfile(
        dir,
        AnthropicOidcVo.fromPlain({
          federationRuleId: "f",
          organizationId: "o",
          serviceAccountId: "s",
          workspaceId: "w",
          audience: "https://api.anthropic.com",
        }),
      );
      const profilePath = join(profileDir, "configs", "default.json");
      assert.equal(existsSync(profilePath), true);
      assert.deepEqual(JSON.parse(readFileSync(profilePath, "utf8")), {
        version: "1.0",
        authentication: { type: "oidc_federation" },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves ClaudeRepositoryImpl with mocked IOidcAuthProvider & processRunner for runJson and runAgent", async () => {
    let cleanedUp = 0;
    const calls: Array<{
      cmd: string;
      args: readonly string[];
      inheritStdio: boolean;
      token?: string;
    }> = [];

    @injectable()
    class MockOidcAuth implements IOidcAuthProvider {
      resolveAuth(): ResolvedAnthropicAuthDto {
        return {
          mode: AnthropicAuthModeVo.ApiKey,
          oidc: null,
          apiKey: new TextVo("mock-key"),
        };
      }
      hasConfiguredAuth(): boolean {
        return true;
      }
      async fetchGitHubOidcToken(): Promise<string> {
        return "jwt";
      }
      writeFederationProfile(baseDir: string, _o: OidcConfigDto): string {
        return baseDir;
      }
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnv> {
        return {
          env: { MOCK_TOKEN: "oidc-ok" },
          cleanup: () => {
            cleanedUp += 1;
          },
        };
      }
    }

    const fakeRunner: ClaudeProcessRunnerFn = async (cmd, args, opts) => {
      calls.push({
        cmd,
        args,
        inheritStdio: opts.inheritStdio,
        token: opts.env.MOCK_TOKEN,
      });
      const envelope = JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: '```json\n{"impact":"Low","ok":true}\n```',
      });
      return {
        code: new ExitCodeVo(0),
        stdout: new TextVo(envelope),
        stderr: new TextVo(""),
      };
    };

    const c = new Container();
    c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider)
      .to(MockOidcAuth)
      .inSingletonScope();
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<ClaudeProcessRunnerFn>(DI_TYPES.ClaudeProcessRunner).toConstantValue(
      fakeRunner,
    );
    c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
      .to(ClaudeRepositoryImpl)
      .inSingletonScope();

    const repo = c.get<IClaudeRepository>(DI_TYPES.ClaudeRepository);
    const jsonRes = await repo.runJson<{ impact: string; ok: boolean }>({
      prompt: new TextVo("Evaluate {{TARGET}}"),
      variables: TemplateVariablesVo.fromPlain({ TARGET: "issue-159" }),
      maxTurns: new PositiveIntVo(8),
    });
    assert.deepEqual(jsonRes, { impact: "Low", ok: true });
    assert.equal(calls[0]?.args[1], "Evaluate issue-159");
    assert.equal(calls[0]?.inheritStdio, false);
    assert.equal(calls[0]?.token, "oidc-ok");

    await repo.runAgent({
      promptFileName: new TextVo("review-judge.md"),
      variables: TemplateVariablesVo.fromPlain({
        OUTPUT_LANGUAGE: "Japanese",
      }),
      maxTurns: new PositiveIntVo(5),
    });
    assert.equal(calls[1]?.inheritStdio, true);
    assert.equal(cleanedUp, 2);

    assert.throws(
      () =>
        repo.extractJson(
          JSON.stringify({
            type: "result",
            subtype: "err",
            is_error: true,
            result: "boom",
          }),
        ),
      /Claude Code reported an error/,
    );
    assert.throws(() => repo.extractJson(""), /empty output/);
  });

  it("結果エンベロープのコスト・トークン情報を [claude-usage] 1 行で出力し、欠落時も結果に影響しない", () => {
    const repo = new ClaudeRepositoryImpl(
      {} as IOidcAuthProvider,
      new TemplateRenderer(),
    );
    const logs: string[] = [];
    const original = console.log;
    console.log = (...a: unknown[]) => {
      logs.push(a.join(" "));
    };
    try {
      const full = repo.extractJson(
        JSON.stringify({
          type: "result",
          result: '{"ok":true}',
          total_cost_usd: 0.0123,
          num_turns: 3,
          duration_ms: 4567,
          usage: {
            input_tokens: 10,
            output_tokens: 20,
            cache_read_input_tokens: 5,
          },
        }),
        "spec.md",
      );
      assert.deepEqual(full, { ok: true });
      assert.equal(logs.length, 1);
      assert.match(logs[0] ?? "", /^\[claude-usage\] prompt=spec\.md /);
      assert.match(logs[0] ?? "", /total_cost_usd=0\.0123/);
      assert.match(logs[0] ?? "", /num_turns=3/);
      assert.match(logs[0] ?? "", /duration_ms=4567/);
      assert.match(logs[0] ?? "", /cache_read_input_tokens=5/);

      logs.length = 0;
      const partial = repo.extractJson(
        JSON.stringify({ type: "result", result: '{"a":1}', usage: "bad" }),
      );
      assert.deepEqual(partial, { a: 1 });
      assert.equal(logs.length, 0);
    } finally {
      console.log = original;
    }
  });

  it("passes --model and --effort to runJson and runAgent only when non-empty", async () => {
    const recordedArgs: Array<readonly string[]> = [];

    @injectable()
    class StubOidcAuth implements IOidcAuthProvider {
      resolveAuth(): ResolvedAnthropicAuthDto {
        return {
          mode: AnthropicAuthModeVo.ApiKey,
          oidc: null,
          apiKey: new TextVo("mock-key"),
        };
      }
      hasConfiguredAuth(): boolean {
        return true;
      }
      async fetchGitHubOidcToken(): Promise<string> {
        return "jwt";
      }
      writeFederationProfile(baseDir: string, _o: OidcConfigDto): string {
        return baseDir;
      }
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnv> {
        return { env: {}, cleanup: () => {} };
      }
    }

    const fakeRunner: ClaudeProcessRunnerFn = async (_cmd, args) => {
      recordedArgs.push(args);
      return {
        code: new ExitCodeVo(0),
        stdout: new TextVo('{"ok":true}'),
        stderr: new TextVo(""),
      };
    };

    const c = new Container();
    c.bind<IOidcAuthProvider>(DI_TYPES.OidcAuthProvider)
      .to(StubOidcAuth)
      .inSingletonScope();
    c.bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer).toConstantValue(
      new TemplateRenderer(),
    );
    c.bind<ClaudeProcessRunnerFn>(DI_TYPES.ClaudeProcessRunner).toConstantValue(
      fakeRunner,
    );
    c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
      .to(ClaudeRepositoryImpl)
      .inSingletonScope();

    const repo = c.get<IClaudeRepository>(DI_TYPES.ClaudeRepository);

    await repo.runJson({
      prompt: new TextVo("No tools"),
      tools: new TextVo(""),
      maxTurns: new PositiveIntVo(1),
    });
    assert.deepEqual(recordedArgs[0], [
      "-p",
      "No tools",
      "--tools",
      "",
      "--max-turns",
      "1",
      "--output-format",
      "json",
    ]);

    await repo.runJson({
      prompt: new TextVo("Strict"),
      tools: new TextVo("Read"),
      maxTurns: new PositiveIntVo(2),
    });
    assert.deepEqual(recordedArgs[1]?.slice(2, 6), [
      "--tools",
      "Read",
      "--allowedTools",
      "Read",
    ]);

    await repo.runJson({
      prompt: new TextVo("Check JSON"),
      allowedTools: new TextVo("Read"),
      maxTurns: new PositiveIntVo(6),
      model: new TextVo("  haiku  "),
      effort: new TextVo(" low "),
    });
    assert.deepEqual(recordedArgs[2], [
      "-p",
      "Check JSON",
      "--allowedTools",
      "Read",
      "--max-turns",
      "6",
      "--model",
      "haiku",
      "--effort",
      "low",
      "--output-format",
      "json",
    ]);

    await repo.runJson({
      prompt: new TextVo("Check JSON default"),
      allowedTools: new TextVo("Read"),
      maxTurns: new PositiveIntVo(6),
      model: new TextVo("   "),
      effort: new TextVo(""),
    });
    assert.deepEqual(recordedArgs[3], [
      "-p",
      "Check JSON default",
      "--allowedTools",
      "Read",
      "--max-turns",
      "6",
      "--output-format",
      "json",
    ]);

    await repo.runAgent({
      prompt: new TextVo("Run agent"),
      allowedTools: new TextVo("Read,Edit"),
      maxTurns: new PositiveIntVo(10),
      model: new TextVo("sonnet"),
      effort: new TextVo("high"),
    });
    assert.deepEqual(recordedArgs[4], [
      "-p",
      "Run agent",
      "--allowedTools",
      "Read,Edit",
      "--max-turns",
      "10",
      "--model",
      "sonnet",
      "--effort",
      "high",
    ]);

    await repo.runAgent({
      prompt: new TextVo("Run agent default"),
      allowedTools: new TextVo("Read,Edit"),
      maxTurns: new PositiveIntVo(10),
    });
    assert.deepEqual(recordedArgs[5], [
      "-p",
      "Run agent default",
      "--allowedTools",
      "Read,Edit",
      "--max-turns",
      "10",
    ]);
  });

  it("maxBudgetUsd が正の有限数のときのみ --max-budget-usd を付与し、予算超過エラーを明瞭に送出する", async () => {
    const recorded: (readonly string[])[] = [];
    let stdout = '{"ok":true}';
    let code: number | null = 0;
    const stubAuth = {
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnv> {
        return { env: {}, cleanup: () => {} };
      },
    } as unknown as IOidcAuthProvider;
    const runner: ClaudeProcessRunnerFn = async (_cmd, args) => {
      recorded.push(args);
      return {
        code: code === null ? null : new ExitCodeVo(code),
        stdout: new TextVo(stdout),
        stderr: new TextVo(""),
      };
    };
    const repo = new ClaudeRepositoryImpl(
      stubAuth,
      new TemplateRenderer(),
      runner,
    );

    await repo.runJson({
      prompt: new TextVo("p"),
      maxBudgetUsd: new UsdBudgetVo(1.5),
    });
    await repo.runAgent({
      prompt: new TextVo("p"),
      maxBudgetUsd: new UsdBudgetVo(2),
    });
    await repo.runJson({ prompt: new TextVo("p") });
    await repo.runJson({ prompt: new TextVo("p"), maxBudgetUsd: null });
    await repo.runAgent({
      prompt: new TextVo("p"),
      maxBudgetUsd: new UsdBudgetVo(0),
    });
    const idx = (a: readonly string[]) => a.indexOf("--max-budget-usd");
    assert.equal(recorded[0]?.[idx(recorded[0]) + 1], "1.5");
    assert.equal(recorded[1]?.[idx(recorded[1]) + 1], "2");
    assert.equal(idx(recorded[2] ?? []), -1);
    assert.equal(idx(recorded[3] ?? []), -1);
    assert.equal(idx(recorded[4] ?? []), -1);

    stdout = JSON.stringify({
      type: "result",
      subtype: "error_max_budget_usd",
      is_error: true,
      result: "budget",
    });
    await assert.rejects(
      repo.runJson({
        prompt: new TextVo("p"),
        maxBudgetUsd: new UsdBudgetVo(1),
      }),
      /budget limit.*error_max_budget_usd/,
    );
    code = 1;
    await assert.rejects(
      repo.runAgent({
        prompt: new TextVo("p"),
        maxBudgetUsd: new UsdBudgetVo(1),
      }),
    );
  });

  it("tools が空文字（CLAUDE_TOOLS_NONE）の runJson のみ os.tmpdir() 配下の空ディレクトリを cwd とし、成功・失敗双方で削除する (#979)", async () => {
    let authCleanups = 0;
    const stubAuth = {
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnv> {
        return {
          env: {},
          cleanup: () => {
            authCleanups += 1;
          },
        };
      },
    } as unknown as IOidcAuthProvider;

    const observed: Array<{
      args: readonly string[];
      cwd: string;
      existsDuringRun: boolean;
      entriesDuringRun: string[];
      hasClaudeMdDuringRun: boolean;
    }> = [];
    let nextBehavior: "ok" | "nonzero" | "reject" = "ok";

    const runner: ClaudeProcessRunnerFn = async (_cmd, args, options) => {
      const existsDuringRun = existsSync(options.cwd);
      const entriesDuringRun = existsDuringRun ? readdirSync(options.cwd) : [];
      const hasClaudeMdDuringRun = existsSync(join(options.cwd, "CLAUDE.md"));
      observed.push({
        args,
        cwd: options.cwd,
        existsDuringRun,
        entriesDuringRun,
        hasClaudeMdDuringRun,
      });
      if (nextBehavior === "reject") {
        throw new Error("spawn failure");
      }
      if (nextBehavior === "nonzero") {
        return {
          code: new ExitCodeVo(1),
          stdout: new TextVo(""),
          stderr: new TextVo("cli error"),
        };
      }
      return {
        code: new ExitCodeVo(0),
        stdout: new TextVo('{"ok":true}'),
        stderr: new TextVo(""),
      };
    };

    const repo = new ClaudeRepositoryImpl(
      stubAuth,
      new TemplateRenderer(),
      runner,
    );
    const customWorkspaceDir = mkdtempSync(join(tmpdir(), "caller-workspace-"));
    try {
      // 1. tools: ""（正常系・req.cwd 指定ありでも無視して空の一時ディレクトリを使う）
      const res = await repo.runJson<{ ok: boolean }>({
        prompt: new TextVo("Decide JSON"),
        tools: new TextVo(CLAUDE_TOOLS_NONE),
        maxTurns: new PositiveIntVo(1),
        cwd: new TextVo(customWorkspaceDir),
      });
      assert.deepEqual(res, { ok: true });
      const first = observed[0];
      assert.ok(first);
      assert.ok(
        first.cwd.startsWith(tmpdir()),
        `expected tmpdir prefix (${tmpdir()}), got ${first.cwd}`,
      );
      assert.notEqual(first.cwd, process.cwd());
      assert.notEqual(first.cwd, customWorkspaceDir);
      assert.equal(first.existsDuringRun, true);
      assert.deepEqual(first.entriesDuringRun, []);
      assert.equal(first.hasClaudeMdDuringRun, false);
      assert.deepEqual(first.args, [
        "-p",
        "Decide JSON",
        "--tools",
        "",
        "--max-turns",
        "1",
        "--output-format",
        "json",
      ]);
      assert.equal(
        existsSync(first.cwd),
        false,
        "isolated temp cwd must be removed after successful runJson",
      );
      assert.equal(authCleanups, 1);

      // 2. tools: ""（非 0 終了時も一時ディレクトリが削除される）
      nextBehavior = "nonzero";
      await assert.rejects(
        repo.runJson({
          prompt: new TextVo("Decide nonzero"),
          tools: new TextVo(CLAUDE_TOOLS_NONE),
        }),
        /Claude Code CLI failed \(exit 1\)/,
      );
      const second = observed[1];
      assert.ok(second);
      assert.equal(second.existsDuringRun, true);
      assert.equal(
        existsSync(second.cwd),
        false,
        "isolated temp cwd must be removed when CLI exits non-zero",
      );
      assert.equal(authCleanups, 2);

      // 3. tools: ""（runner が reject した場合も一時ディレクトリが削除される）
      nextBehavior = "reject";
      await assert.rejects(
        repo.runJson({
          prompt: new TextVo("Decide reject"),
          tools: new TextVo(CLAUDE_TOOLS_NONE),
        }),
        /spawn failure/,
      );
      const third = observed[2];
      assert.ok(third);
      assert.equal(third.existsDuringRun, true);
      assert.equal(
        existsSync(third.cwd),
        false,
        "isolated temp cwd must be removed when runner rejects",
      );
      assert.equal(authCleanups, 3);

      // 4. 回帰確認: tools が空でない値 / 未指定の runJson および runAgent は req.cwd ?? process.cwd() を使う
      nextBehavior = "ok";
      await repo.runJson({
        prompt: new TextVo("Readonly with custom cwd"),
        tools: new TextVo(CLAUDE_TOOLS_READONLY),
        cwd: new TextVo(customWorkspaceDir),
      });
      assert.equal(observed[3]?.cwd, customWorkspaceDir);
      assert.equal(existsSync(customWorkspaceDir), true);

      await repo.runJson({
        prompt: new TextVo("Default tools with default cwd"),
      });
      assert.equal(observed[4]?.cwd, process.cwd());

      await repo.runAgent({
        prompt: new TextVo("Agent with custom cwd"),
        cwd: new TextVo(customWorkspaceDir),
      });
      assert.equal(observed[5]?.cwd, customWorkspaceDir);

      await repo.runAgent({
        prompt: new TextVo("Agent with default cwd"),
      });
      assert.equal(observed[6]?.cwd, process.cwd());
    } finally {
      rmSync(customWorkspaceDir, { recursive: true, force: true });
    }
  });
});
