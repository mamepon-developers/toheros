import "reflect-metadata";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { LogLevel } from "../core/entities/constants/LogLevelConst.ts";
import {
  type ILogger,
  Logger,
  ShellExecutor,
  warnRestoredGitPaths,
} from "../core/entities/utility/index.ts";
import { AnthropicOidcVo } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { OidcAuthProviderImpl } from "../src/repository/implement/OidcAuthProviderImpl.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import type { IWorkflowRouter } from "../src/router/interfaces/IWorkflowRouter.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");

const collectTsFiles = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
};

const parseLogLine = (line: string) => {
  const json = line
    .replace(/^::(?:warning|error|debug)::/, "")
    .replace(/%0A/g, "\n")
    .replace(/%0D/g, "\r")
    .replace(/%25/g, "%");
  return JSON.parse(json) as {
    level: string;
    message: string;
    error?: { code?: string; message?: string; stack?: string; cause?: string };
  };
};

describe("保護パス console.* 置換・機密非出力・CLAUDE.md / ワークフロー整合 (#1244)", () => {
  it("core/ と src/ 全体から console.* が排除されている", () => {
    const files = [
      ...collectTsFiles(join(REPO_ROOT, "core")),
      ...collectTsFiles(join(REPO_ROOT, "src")),
    ];
    const offenders = files
      .filter((f) => /\bconsole\./.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(REPO_ROOT.length + 1));
    assert.deepEqual(offenders, []);
  });

  it("ShellExecutor と warnRestoredGitPaths は実行ログ・改ざん復元警告を Logger へ出力する", () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });

    warnRestoredGitPaths("guard-test", ["/tmp/a", "/tmp/b"], logger);
    assert.equal(lines.length, 1);
    const warnRec = parseLogLine(lines[0] ?? "");
    assert.equal(warnRec.level, "WARN");
    assert.match(
      warnRec.message,
      /\[guard-test\] Restored tampered git config\/hooks.*\/tmp\/a, \/tmp\/b/,
    );

    const shell = new ShellExecutor({ logger });
    shell.run("true");
    assert.equal(lines.length, 2);
    const runRec = parseLogLine(lines[1] ?? "");
    assert.equal(runRec.level, "INFO");
    assert.equal(runRec.message, "[shell] $ true");

    const ws = mkdtempSync(join(tmpdir(), "shell-guard-log-"));
    try {
      mkdirSync(join(ws, ".git", "hooks"), { recursive: true });
      writeFileSync(join(ws, ".git", "config"), "[core]\n\tbare = false\n");
      const tamperShell = new ShellExecutor({
        logger,
        runFn: () => {
          writeFileSync(join(ws, ".git", "hooks", "pre-commit"), "evil");
        },
        captureFn: () => "",
      });
      tamperShell.runUntrusted("noop", { cwd: ws });
      assert.equal(lines.length, 3);
      assert.equal(parseLogLine(lines[2] ?? "").level, "WARN");
      assert.match(
        parseLogLine(lines[2] ?? "").message,
        /\[shell\] Restored tampered git config\/hooks/,
      );
    } finally {
      rmSync(ws, { recursive: true, force: true });
    }
  });

  it("OidcAuthProviderImpl のトークン更新失敗ログは Logger 経由で出力され、OIDC JWT やトークン機密値を漏洩しない", async () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    const secretJwt =
      "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJzZWNyZXQtdXNlciJ9.sig_secret_12345";
    const secretReqToken = "oidc_req_token_SUPER_SECRET_98765";
    const secretBearer = "ghs_SUPER_SECRET_INSTALL_TOKEN_11111";

    let capturedCallback: (() => void) | null = null;
    const origSetInterval = globalThis.setInterval;
    const origFetch = globalThis.fetch;
    let callCount = 0;

    globalThis.setInterval = ((cb: () => void) => {
      capturedCallback = cb;
      return { unref: () => {} } as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval;
    globalThis.fetch = (async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(JSON.stringify({ value: secretJwt }), {
          status: 200,
        });
      }
      return new Response(
        `error body leaking jwt=${secretJwt} req=${secretReqToken} Authorization: Bearer ${secretBearer}`,
        { status: 500 },
      );
    }) as typeof fetch;

    const tempBase = mkdtempSync(join(tmpdir(), "oidc-refresh-log-"));
    try {
      const provider = new OidcAuthProviderImpl(logger);
      const prepared = await provider.prepareAuthEnv(
        AnthropicOidcVo.fromPlain({
          federationRuleId: "fdrl_test",
          organizationId: "org_test",
          serviceAccountId: "",
          workspaceId: "",
          audience: "https://api.anthropic.com",
        }),
        {
          RUNNER_TEMP: tempBase,
          ACTIONS_ID_TOKEN_REQUEST_URL: "https://oidc.example.test/token",
          ACTIONS_ID_TOKEN_REQUEST_TOKEN: secretReqToken,
        },
      );
      try {
        assert.ok(capturedCallback, "refresh timer callback must be scheduled");
        (capturedCallback as () => void)();
        await new Promise((r) => setTimeout(r, 30));

        assert.equal(lines.length, 1);
        const rawLine = lines[0] ?? "";
        assert.equal(rawLine.includes(secretJwt), false, "JWT leaked in log");
        assert.equal(
          rawLine.includes(secretReqToken),
          false,
          "ACTIONS_ID_TOKEN_REQUEST_TOKEN leaked in log",
        );
        assert.equal(
          rawLine.includes(secretBearer),
          false,
          "Bearer token leaked in log",
        );
        const rec = parseLogLine(rawLine);
        assert.equal(rec.level, "WARN");
        assert.match(rec.message, /\[oidc-auth\] Failed to refresh/);
        assert.equal(rec.error?.code, "UNAUTHORIZED");
      } finally {
        prepared.cleanup();
      }
    } finally {
      globalThis.setInterval = origSetInterval;
      globalThis.fetch = origFetch;
      rmSync(tempBase, { recursive: true, force: true });
    }
  });

  it("WorkflowRouter.skipUntrusted は未信頼ユーザーのレビュー無視を Logger 経由で WARN 出力する", async () => {
    const lines: string[] = [];
    const logger = new Logger(LogLevel.TRACE, {
      writer: (l) => lines.push(l),
    });
    const c = createContainer({});
    c.rebind<ILogger>(DI_TYPES.Logger).toConstantValue(logger);
    c.rebind<IWorkflowContextLoader>(
      DI_TYPES.WorkflowContextLoader,
    ).toConstantValue({
      loadRevisePrContext: async () => {
        throw new Error('Ignored review by untrusted author "mallory"');
      },
    } as unknown as IWorkflowContextLoader);

    const router = c.get<IWorkflowRouter>(DI_TYPES.WorkflowRouter);
    const res = await router.run("revise-pr-prepare");
    assert.equal(res.success, true);
    assert.equal(lines.length, 1);
    const rec = parseLogLine(lines[0] ?? "");
    assert.equal(rec.level, "WARN");
    assert.equal(
      rec.message,
      '[revise-pr-prepare] Ignored review by untrusted author "mallory"',
    );
  });

  it("CLAUDE.md §2 に Logger・依存規則・LOG_LEVEL が記載され、全 reusable-*.yml と translate-readme.yml に LOG_LEVEL が配線されている", () => {
    const claudeMd = readFileSync(join(REPO_ROOT, "CLAUDE.md"), "utf8");
    const sec2 = claudeMd.split("## 2.")[1]?.split("## 3.")[0] ?? "";
    assert.match(sec2, /Logger/);
    assert.match(sec2, /core\/entities\/utility\//);
    assert.match(sec2, /LOG_LEVEL/);
    assert.match(sec2, /src\/di\.config\.ts/);

    const wfDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(wfDir).filter(
      (f) => f.startsWith("reusable-") && f.endsWith(".yml"),
    );
    assert.equal(reusableFiles.length, 10);
    for (const f of reusableFiles) {
      const yml = readFileSync(join(wfDir, f), "utf8");
      assert.match(yml, /LOG_LEVEL:\s*"?\$\{\{\s*vars\.LOG_LEVEL\s*\}\}"?/, f);
    }
    const translateYml = readFileSync(
      join(wfDir, "translate-readme.yml"),
      "utf8",
    );
    assert.match(translateYml, /LOG_LEVEL:\s*\$\{\{\s*vars\.LOG_LEVEL\s*\}\}/);
  });
});
