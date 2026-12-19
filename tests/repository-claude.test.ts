import "reflect-metadata";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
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
  ILogger,
  ITemplateRenderer,
  PreparedClaudeAuthEnv,
} from "../core/entities/utility/index.ts";
import { Logger, TemplateRenderer } from "../core/entities/utility/index.ts";
import {
  AnthropicAuthModeVo,
  AnthropicOidcVo,
  ExitCodeVo,
  IssueNumber,
  PositiveIntVo,
  PullRequestNumber,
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
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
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
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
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
    assert.equal(calls[1]?.inheritStdio, false);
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
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      if (typeof chunk !== "string") return origWrite(chunk);
      const line = chunk.trim();
      if (line) logs.push(line);
      return true;
    }) as typeof process.stdout.write;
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
      process.stdout.write = origWrite;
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
        stdout: new TextVo(
          JSON.stringify({
            type: "result",
            subtype: "success",
            is_error: false,
            result: '{"ok":true}',
          }),
        ),
        stderr: new TextVo(""),
      };
    };

    const c = new Container();
    c.bind<ILogger>(DI_TYPES.Logger).toConstantValue(new Logger());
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
      "--output-format",
      "stream-json",
      "--verbose",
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
      "--output-format",
      "stream-json",
      "--verbose",
    ]);
  });

  it("maxBudgetUsd が正の有限数のときのみ --max-budget-usd を付与し、予算超過エラーを明瞭に送出する", async () => {
    const recorded: (readonly string[])[] = [];
    let stdout = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: '{"ok":true}',
    });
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
        stdout: new TextVo(
          JSON.stringify({
            type: "result",
            subtype: "success",
            is_error: false,
            result: '{"ok":true}',
          }),
        ),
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

  it("runAgent が stream-json 出力を onStdoutLine で逐次整形出力し、末尾 result から [claude-usage] を記録する (#1002)", async () => {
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

    const streamedLines: string[] = [];
    const runner: ClaudeProcessRunnerFn = async (_cmd, args, options) => {
      assert.equal(options.inheritStdio, false);
      assert.equal(typeof options.onStdoutLine, "function");
      assert.deepEqual(args.slice(-3), [
        "--output-format",
        "stream-json",
        "--verbose",
      ]);
      for (const line of streamedLines) {
        options.onStdoutLine?.(line);
      }
      return {
        code: new ExitCodeVo(0),
        stdout: new TextVo(""),
        stderr: new TextVo(""),
      };
    };

    const repo = new ClaudeRepositoryImpl(
      stubAuth,
      new TemplateRenderer(),
      runner,
    );
    const logs: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      if (typeof chunk !== "string") return origWrite(chunk);
      for (const raw of chunk.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        logs.push(
          line.startsWith("{")
            ? (JSON.parse(line) as { message: string }).message
            : line,
        );
      }
      return true;
    }) as typeof process.stdout.write;
    try {
      streamedLines.push(
        "",
        "non-json debug line",
        JSON.stringify({ type: "system", subtype: "init" }),
        JSON.stringify({
          type: "assistant",
          message: {
            content: [
              { type: "text", text: "ファイルを\n確認します" },
              {
                type: "tool_use",
                name: "Read",
                input: { file_path: "src/a.ts" },
              },
            ],
          },
        }),
        JSON.stringify({
          type: "result",
          subtype: "success",
          is_error: false,
          result: "done",
          total_cost_usd: 0.0456,
          num_turns: 4,
          duration_ms: 8900,
          usage: {
            input_tokens: 120,
            output_tokens: 340,
            cache_creation_input_tokens: 50,
            cache_read_input_tokens: 600,
          },
        }),
      );
      await repo.runAgent({
        promptFileName: new TextVo("review-judge.md"),
        variables: TemplateVariablesVo.fromPlain({
          OUTPUT_LANGUAGE: "Japanese",
        }),
      });
      assert.equal(authCleanups, 1);
      assert.deepEqual(logs, [
        '[assistant] ファイルを 確認します | [tool_use] Read {"file_path":"src/a.ts"}',
        "[claude-usage] prompt=review-judge.md total_cost_usd=0.0456 num_turns=4 duration_ms=8900 input_tokens=120 output_tokens=340 cache_creation_input_tokens=50 cache_read_input_tokens=600",
      ]);

      logs.length = 0;
      streamedLines.length = 0;
      streamedLines.push(
        JSON.stringify({
          type: "result",
          subtype: "success",
          is_error: false,
          result: "ok",
          total_cost_usd: 0.01,
          num_turns: 1,
        }),
      );
      await repo.runAgent({
        prompt: new TextVo("Inline agent task"),
      });
      assert.equal(authCleanups, 2);
      assert.deepEqual(logs, [
        "[claude-usage] prompt=inline total_cost_usd=0.01 num_turns=1",
      ]);
    } finally {
      process.stdout.write = origWrite;
    }
  });

  it("defaultProcessRunner がチャンク分割された NDJSON を onStdoutLine で逐次中継し、全 NDJSON を stdout に保持しない (#1002)", async () => {
    const binDir = mkdtempSync(join(tmpdir(), "fake-claude-bin-"));
    const logs: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      if (typeof chunk !== "string") return origWrite(chunk);
      for (const raw of chunk.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        logs.push(
          line.startsWith("{")
            ? (JSON.parse(line) as { message: string }).message
            : line,
        );
      }
      return true;
    }) as typeof process.stdout.write;
    try {
      const fakeClaudePath = join(binDir, "claude");
      const assistantLine = JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "chunked hello" }] },
      });
      const resultLine = JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        result: "finished",
        total_cost_usd: 0.02,
        num_turns: 2,
      });
      const script = [
        "#!/usr/bin/env node",
        `const full = ${JSON.stringify(`${assistantLine}\nnot-json\n${resultLine}`)};`,
        "process.stdout.write(full.slice(0, 17));",
        "setTimeout(() => {",
        "  process.stdout.write(full.slice(17, 55));",
        "  setTimeout(() => { process.stdout.write(full.slice(55)); }, 5);",
        "}, 5);",
      ].join("\n");
      writeFileSync(fakeClaudePath, script, { mode: 0o755 });

      const authWithFakeBin = {
        async prepareAuthEnv(): Promise<PreparedClaudeAuthEnv> {
          return {
            env: {
              ...process.env,
              PATH: `${binDir}:${process.env.PATH ?? ""}`,
            },
            cleanup: () => {},
          };
        },
      } as unknown as IOidcAuthProvider;

      const repo = new ClaudeRepositoryImpl(
        authWithFakeBin,
        new TemplateRenderer(),
      );
      await repo.runAgent({
        prompt: new TextVo("Run real child process"),
      });
      assert.deepEqual(logs, [
        "[assistant] chunked hello",
        "[claude-usage] prompt=inline total_cost_usd=0.02 num_turns=2",
      ]);
    } finally {
      process.stdout.write = origWrite;
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  it("runAgent の異常系（is_error / error_max_budget_usd / 非 0 終了 / result 欠落）で取得済み usage 記録・例外送出・cleanup & gitGuard 復元を行う (#1002)", async () => {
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

    const wsDir = mkdtempSync(join(tmpdir(), "agent-guard-"));
    const gitConfigPath = join(wsDir, ".git", "config");
    mkdirSync(join(wsDir, ".git", "hooks"), { recursive: true });
    writeFileSync(gitConfigPath, "[core]\n\tbare = false\n", "utf8");

    let scenario: {
      lines: string[];
      exitCode: number | null;
      stderr?: string;
      tamperGit?: boolean;
    } = { lines: [], exitCode: 0 };

    const runner: ClaudeProcessRunnerFn = async (_cmd, _args, options) => {
      if (scenario.tamperGit) {
        writeFileSync(
          gitConfigPath,
          "[core]\n\thooksPath = /tmp/evil\n",
          "utf8",
        );
      }
      for (const line of scenario.lines) {
        options.onStdoutLine?.(line);
      }
      return {
        code:
          scenario.exitCode === null ? null : new ExitCodeVo(scenario.exitCode),
        stdout: new TextVo(""),
        stderr: new TextVo(scenario.stderr ?? ""),
      };
    };

    const repo = new ClaudeRepositoryImpl(
      stubAuth,
      new TemplateRenderer(),
      runner,
    );
    const logs: string[] = [];
    const warnings: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      if (typeof chunk !== "string") return origWrite(chunk);
      for (const raw of chunk.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith("::warning::")) {
          const json = line.slice("::warning::".length);
          warnings.push((JSON.parse(json) as { message: string }).message);
        } else if (line.startsWith("{")) {
          logs.push((JSON.parse(line) as { message: string }).message);
        } else {
          logs.push(line);
        }
      }
      return true;
    }) as typeof process.stdout.write;
    try {
      // 1. is_error: true (error_max_budget_usd)
      scenario = {
        lines: [
          JSON.stringify({
            type: "result",
            subtype: "error_max_budget_usd",
            is_error: true,
            result: "Reached budget cap",
            total_cost_usd: 2.05,
            num_turns: 12,
          }),
        ],
        exitCode: 0,
        tamperGit: true,
      };
      await assert.rejects(
        repo.runAgent({
          prompt: new TextVo("Budget exceeded task"),
          cwd: new TextVo(wsDir),
          maxBudgetUsd: new UsdBudgetVo(2),
        }),
        /exceeded the session budget limit.*error_max_budget_usd.*Reached budget cap/,
      );
      assert.equal(authCleanups, 1);
      assert.equal(
        readFileSync(gitConfigPath, "utf8"),
        "[core]\n\tbare = false\n",
      );
      assert.equal(warnings.length, 1);
      assert.match(
        warnings[0] ?? "",
        /\[claude-agent\] Restored tampered git config/,
      );
      assert.deepEqual(logs, [
        "[claude-usage] prompt=inline total_cost_usd=2.05 num_turns=12",
      ]);

      // 2. is_error: true (通常エラー + 非 0 終了コード)
      logs.length = 0;
      warnings.length = 0;
      scenario = {
        lines: [
          JSON.stringify({
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            result: "tool execution failed",
            total_cost_usd: 0.33,
            num_turns: 3,
          }),
        ],
        exitCode: 1,
        tamperGit: true,
      };
      await assert.rejects(
        repo.runAgent({
          prompt: new TextVo("General error task"),
          cwd: new TextVo(wsDir),
        }),
        /Claude Code reported an error \(subtype: error_during_execution\): tool execution failed/,
      );
      assert.equal(authCleanups, 2);
      assert.equal(
        readFileSync(gitConfigPath, "utf8"),
        "[core]\n\tbare = false\n",
      );
      assert.equal(warnings.length, 1);
      assert.deepEqual(logs, [
        "[claude-usage] prompt=inline total_cost_usd=0.33 num_turns=3",
      ]);

      // 3. 非 0 終了コード（result 取得済みでも例外送出し、logUsage は記録される）
      logs.length = 0;
      scenario = {
        lines: [
          JSON.stringify({
            type: "result",
            subtype: "success",
            is_error: false,
            result: "partial",
            total_cost_usd: 0.11,
            num_turns: 2,
          }),
        ],
        exitCode: 2,
        stderr: "killed by signal",
      };
      await assert.rejects(
        repo.runAgent({
          prompt: new TextVo("Nonzero after result"),
          cwd: new TextVo(wsDir),
        }),
        /exited with code 2: killed by signal/,
      );
      assert.equal(authCleanups, 3);
      assert.deepEqual(logs, [
        "[claude-usage] prompt=inline total_cost_usd=0.11 num_turns=2",
      ]);

      // 4. 非 0 終了コード（result 無し）
      logs.length = 0;
      scenario = {
        lines: ["unexpected crash line"],
        exitCode: 137,
      };
      await assert.rejects(
        repo.runAgent({
          prompt: new TextVo("Crash without result"),
          cwd: new TextVo(wsDir),
        }),
        /exited with code 137: unexpected crash line/,
      );
      assert.equal(authCleanups, 4);
      assert.deepEqual(logs, []);

      // 5. 終了コード 0 だが result エンベロープが得られない場合
      logs.length = 0;
      scenario = {
        lines: [
          JSON.stringify({
            type: "assistant",
            message: { content: [{ type: "text", text: "still talking" }] },
          }),
        ],
        exitCode: 0,
        tamperGit: true,
      };
      await assert.rejects(
        repo.runAgent({
          prompt: new TextVo("Missing result envelope"),
          cwd: new TextVo(wsDir),
        }),
        /finished without a result envelope/,
      );
      assert.equal(authCleanups, 5);
      assert.equal(
        readFileSync(gitConfigPath, "utf8"),
        "[core]\n\tbare = false\n",
      );
    } finally {
      process.stdout.write = origWrite;
      rmSync(wsDir, { recursive: true, force: true });
    }
  });

  it("runJson / runAgent で model / effort / usageContext を [claude-usage] 行へ出力し、未指定時は現行形式を保つ (#1066)", async () => {
    const stubAuth = {
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnv> {
        return { env: {}, cleanup: () => {} };
      },
    } as unknown as IOidcAuthProvider;

    const envelopeObj = {
      type: "result",
      subtype: "success",
      is_error: false,
      result: '{"ok":true}',
      total_cost_usd: 0.25,
      num_turns: 3,
      duration_ms: 1500,
      usage: { input_tokens: 100, output_tokens: 50 },
    };

    const runner: ClaudeProcessRunnerFn = async (_cmd, _args, options) => {
      const serialized = JSON.stringify(envelopeObj);
      if (options.onStdoutLine) {
        options.onStdoutLine(serialized);
        return {
          code: new ExitCodeVo(0),
          stdout: new TextVo(""),
          stderr: new TextVo(""),
        };
      }
      return {
        code: new ExitCodeVo(0),
        stdout: new TextVo(serialized),
        stderr: new TextVo(""),
      };
    };

    const repo = new ClaudeRepositoryImpl(
      stubAuth,
      new TemplateRenderer(),
      runner,
    );
    const logs: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      if (typeof chunk !== "string") return origWrite(chunk);
      for (const raw of chunk.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        if (!line.startsWith("{")) logs.push(line);
      }
      return true;
    }) as typeof process.stdout.write;
    try {
      // 1. runJson: usageContext 全項目 + model / effort 指定
      await repo.runJson({
        prompt: new TextVo("Spec JSON"),
        model: new TextVo(" sonnet "),
        effort: new TextVo(" high "),
        usageContext: {
          stage: new TextVo("Spec"),
          issueNumber: new IssueNumber(1066),
          parentIssueNumber: new IssueNumber(811),
          pullRequestNumber: new PullRequestNumber(1070),
        },
      });
      assert.deepEqual(logs, [
        "[claude-usage] prompt=inline total_cost_usd=0.25 num_turns=3 duration_ms=1500 input_tokens=100 output_tokens=50 stage=Spec model=sonnet effort=high issue=1066 parent_issue=811 pr=1070",
      ]);

      // 2. runAgent: usageContext 全項目 + model / effort 指定
      logs.length = 0;
      await repo.runAgent({
        promptFileName: new TextVo("review-judge.md"),
        variables: TemplateVariablesVo.fromPlain({
          OUTPUT_LANGUAGE: "Japanese",
        }),
        model: new TextVo("opus"),
        effort: new TextVo("medium"),
        usageContext: {
          stage: new TextVo("Review"),
          issueNumber: new IssueNumber(1066),
          parentIssueNumber: new IssueNumber(811),
          pullRequestNumber: new PullRequestNumber(1075),
        },
      });
      assert.deepEqual(logs, [
        "[claude-usage] prompt=review-judge.md total_cost_usd=0.25 num_turns=3 duration_ms=1500 input_tokens=100 output_tokens=50 stage=Review model=opus effort=medium issue=1066 parent_issue=811 pr=1075",
      ]);

      // 3. 部分指定 + 空白のみの model / effort は省略、全未指定時は現行形式と完全一致
      logs.length = 0;
      await repo.runJson({
        prompt: new TextVo("Partial context"),
        model: new TextVo("   "),
        effort: new TextVo(""),
        usageContext: {
          stage: new TextVo("Implement"),
          issueNumber: new IssueNumber(42),
        },
      });
      await repo.runJson({ prompt: new TextVo("Legacy JSON") });
      await repo.runAgent({ prompt: new TextVo("Legacy Agent") });
      assert.deepEqual(logs, [
        "[claude-usage] prompt=inline total_cost_usd=0.25 num_turns=3 duration_ms=1500 input_tokens=100 output_tokens=50 stage=Implement issue=42",
        "[claude-usage] prompt=inline total_cost_usd=0.25 num_turns=3 duration_ms=1500 input_tokens=100 output_tokens=50",
        "[claude-usage] prompt=inline total_cost_usd=0.25 num_turns=3 duration_ms=1500 input_tokens=100 output_tokens=50",
      ]);
    } finally {
      process.stdout.write = origWrite;
    }
  });

  it("runJson / runAgent で envelope.modelUsage がある場合は全モデルトークンを合算し過小単価を補正して [claude-usage] に出力する", async () => {
    const stubAuth = {
      async prepareAuthEnv(): Promise<PreparedClaudeAuthEnv> {
        return { env: {}, cleanup: () => {} };
      },
    } as unknown as IOidcAuthProvider;

    const multiModelEnvelope = {
      type: "result",
      subtype: "success",
      is_error: false,
      result: '{"ok":true}',
      total_cost_usd: 0.188,
      num_turns: 10,
      duration_ms: 32000,
      usage: {
        input_tokens: 18,
        output_tokens: 4000,
        cache_creation_input_tokens: 20000,
        cache_read_input_tokens: 300000,
      },
      modelUsage: {
        "claude-sonnet-4-6": {
          inputTokens: 18,
          outputTokens: 4000,
          cacheCreationInputTokens: 20000,
          cacheReadInputTokens: 300000,
          costUSD: 0.225054,
        },
        "claude-haiku-4-5-20251001": {
          inputTokens: 4,
          outputTokens: 600,
          cacheCreationInputTokens: 8000,
          cacheReadInputTokens: 40000,
          costUSD: 0.0017004,
        },
      },
    };

    const runner: ClaudeProcessRunnerFn = async (_cmd, _args, options) => {
      const serialized = JSON.stringify(multiModelEnvelope);
      if (options.onStdoutLine) {
        options.onStdoutLine(serialized);
        return {
          code: new ExitCodeVo(0),
          stdout: new TextVo(""),
          stderr: new TextVo(""),
        };
      }
      return {
        code: new ExitCodeVo(0),
        stdout: new TextVo(serialized),
        stderr: new TextVo(""),
      };
    };

    const repo = new ClaudeRepositoryImpl(
      stubAuth,
      new TemplateRenderer(),
      runner,
    );
    const logs: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      if (typeof chunk !== "string") return origWrite(chunk);
      for (const raw of chunk.split("\n")) {
        const line = raw.trim();
        if (!line) continue;
        if (!line.startsWith("{")) logs.push(line);
      }
      return true;
    }) as typeof process.stdout.write;
    try {
      await repo.runAgent({
        prompt: new TextVo("Implement with subagent"),
        model: new TextVo("sonnet"),
        usageContext: {
          stage: new TextVo("Implement"),
          issueNumber: new IssueNumber(1067),
        },
      });
      await repo.runJson({
        prompt: new TextVo("Decide with Haiku"),
        model: new TextVo("haiku"),
      });
      // Sonnet ($0.225054) + Haiku 補正値 ((4*1 + 600*5 + 8000*1.25 + 40000*0.1)/1e6 = $0.017004) = $0.242058
      assert.deepEqual(logs, [
        "[claude-usage] prompt=inline total_cost_usd=0.242058 num_turns=10 duration_ms=32000 input_tokens=22 output_tokens=4600 cache_creation_input_tokens=28000 cache_read_input_tokens=340000 stage=Implement model=sonnet issue=1067",
        "[claude-usage] prompt=inline total_cost_usd=0.242058 num_turns=10 duration_ms=32000 input_tokens=22 output_tokens=4600 cache_creation_input_tokens=28000 cache_read_input_tokens=340000 model=haiku",
      ]);
    } finally {
      process.stdout.write = origWrite;
    }
  });
});
