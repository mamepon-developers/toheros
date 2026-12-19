import { execSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  COREPACK_NPM_PACKAGE,
  SHELL_CAPTURE_MAX_BUFFER_BYTES,
  SHELL_RUN_ERROR_TAIL_MAX_BYTES,
} from "../constants/index.ts";
import type { RepoCommandsDto } from "../dto/index.ts";
import { type ILogger, Logger } from "./Logger.ts";
import {
  sanitizeEnvForUntrusted,
  snapshotGitConfig,
  warnRestoredGitPaths,
} from "./UntrustedExecution.ts";

export type ShellOptions = { cwd?: string; env?: NodeJS.ProcessEnv };
export type ShellCaptureOptions = ShellOptions & { trim?: boolean };
export type ShellRunFn = (command: string, options?: ShellOptions) => void;
export type ShellCaptureFn = (
  command: string,
  options?: ShellCaptureOptions,
) => string;
export type PackageManagerSetupInput = {
  packageManager?: string;
  commands: Partial<RepoCommandsDto>;
};

export interface IShellExecutor {
  run(command: string, options?: ShellOptions): void;
  capture(command: string, options?: ShellCaptureOptions): string;
  /**
   * AI が生成・変更したコードを実行し得るコマンド（smoke test / build 等）を、機微な環境変数を除去した
   * 環境で実行し、終了後に Git 設定・フックの改ざんを元に戻す。
   */
  runUntrusted(command: string, options?: { cwd?: string }): void;
  setupPackageManager(
    input: PackageManagerSetupInput,
    options?: { cwd?: string },
  ): void;
  runQualityGates(
    commands: Partial<RepoCommandsDto>,
    options?: { restoreFormatterChanges?: boolean; cwd?: string },
  ): void;
}

const QUALITY_GATE_KEYS = ["lint", "typecheck", "build", "test"] as const;

export function usesCorepack(packageManager?: string): boolean {
  const name =
    String(packageManager ?? "")
      .trim()
      .toLowerCase()
      .split("@")[0] ?? "";
  return name === "pnpm" || name === "yarn";
}

/** POSIX single-quote escaping: disables `$`, backtick and glob expansion in `bash -c`. */
export const shellQuote = (value: string): string =>
  `'${value.replace(/'/g, "'\\''")}'`;

export function buildSetupCommands(input: PackageManagerSetupInput): string[] {
  const cmds: string[] = [];
  const setup = String(input.commands.setup ?? "").trim();
  if (setup) cmds.push(setup);
  if (usesCorepack(input.packageManager))
    cmds.push(
      `npm install -g ${COREPACK_NPM_PACKAGE}`,
      "corepack enable",
      `corepack prepare ${shellQuote(String(input.packageManager))} --activate`,
    );
  const install = String(input.commands.install ?? "").trim();
  if (install) cmds.push(install);
  return cmds;
}

/**
 * リポジトリ（PR ブランチ）のコードを実行する子プロセス向けの環境変数。
 * `sanitizeEnvForUntrusted` に加え、Anthropic / 各種 API キー（`*_API_KEY`, `*_ACCESS_KEY`）も除去する
 * （Claude 起動時のみ必要な `ANTHROPIC_API_KEY` を品質ゲート・install・smoke test へ渡さない）。
 */
const REPO_CODE_EXTRA_SENSITIVE_PATTERN = /(?:^|_)(?:API_KEY|ACCESS_KEY)$/i;
function sanitizeEnvForRepoCode(
  env: NodeJS.ProcessEnv,
  keep: readonly string[] = [],
): NodeJS.ProcessEnv {
  const base = sanitizeEnvForUntrusted(env, keep);
  for (const k of Object.keys(base))
    if (!keep.includes(k) && REPO_CODE_EXTRA_SENSITIVE_PATTERN.test(k))
      delete base[k];
  return base;
}

const INSTALL_ENV_KEEP = ["NPM_TOKEN", "NODE_AUTH_TOKEN"] as const;
const CHANGED_TRACKED_FILES_COMMAND = "git diff --name-only HEAD";
const toPathSet = (output: string): Set<string> =>
  new Set(
    output
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
  );

const readTailUtf8 = (filePath: string, maxBytes: number): string => {
  let fd: number | null = null;
  try {
    fd = openSync(filePath, "r");
    const { size } = fstatSync(fd);
    if (size <= 0) return "";
    const len = Math.min(size, maxBytes);
    const offset = size - len;
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = readSync(fd, buf, 0, len, offset);
    let start = 0;
    if (offset > 0) {
      while (
        start < bytesRead &&
        start < 3 &&
        ((buf[start] ?? 0) & 0xc0) === 0x80
      )
        start += 1;
    }
    return buf.subarray(start, bytesRead).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
};

const createDefaultRun =
  (logger: ILogger): ShellRunFn =>
  (command, { cwd = process.cwd(), env = process.env } = {}) => {
    logger.info(`[shell] $ ${command}`);
    const tempDir = mkdtempSync(join(tmpdir(), "toheros-run-"));
    let tail = "";
    let status: number | null = 0;
    try {
      chmodSync(tempDir, 0o700);
      const logPath = join(tempDir, "output.log");
      const res = spawnSync(
        "bash",
        [
          "-eo",
          "pipefail",
          "-c",
          '"$BASH" -euo pipefail -c "$1" 2>&1 | PATH="$PATH:/usr/bin:/bin" tee "$2"',
          "bash",
          command,
          logPath,
        ],
        {
          cwd,
          env,
          stdio: "inherit",
        },
      );
      status = res.status;
      if (status !== 0) {
        tail = readTailUtf8(logPath, SHELL_RUN_ERROR_TAIL_MAX_BYTES)
          .replace(/^\r?\n/, "")
          .trimEnd();
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
    if (status !== 0) {
      const suffix = tail ? `\n--- output (tail) ---\n${tail}` : "";
      throw new Error(`Command failed (exit ${status}): ${command}${suffix}`);
    }
  };

const defaultCapture: ShellCaptureFn = (
  command,
  { cwd = process.cwd(), env = process.env, trim = true } = {},
) => {
  const output = execSync(command, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: SHELL_CAPTURE_MAX_BUFFER_BYTES,
  });
  return trim ? output.trim() : output;
};

/** Stateless shell execution helper; `runFn` / `captureFn` are injectable for tests. */
export class ShellExecutor implements IShellExecutor {
  private readonly runFn: ShellRunFn;
  private readonly captureFn: ShellCaptureFn;
  private readonly logger: ILogger;

  constructor(
    deps: {
      runFn?: ShellRunFn;
      captureFn?: ShellCaptureFn;
      logger?: ILogger;
    } = {},
  ) {
    this.logger = deps.logger ?? new Logger();
    this.runFn = deps.runFn ?? createDefaultRun(this.logger);
    this.captureFn = deps.captureFn ?? defaultCapture;
  }

  run(command: string, options?: ShellOptions): void {
    this.runFn(command, options);
  }
  capture(command: string, options?: ShellCaptureOptions): string {
    return this.captureFn(command, options);
  }
  runUntrusted(command: string, { cwd }: { cwd?: string } = {}): void {
    const guard = snapshotGitConfig(cwd ?? process.cwd());
    try {
      this.runFn(command, { cwd, env: sanitizeEnvForRepoCode(process.env) });
    } finally {
      warnRestoredGitPaths("shell", guard.restore(), this.logger);
    }
  }
  setupPackageManager(
    input: PackageManagerSetupInput,
    { cwd }: { cwd?: string } = {},
  ): void {
    // `setup` / `install` はリポジトリ（PR ブランチ）のスクリプト等を実行し得るため、
    // GitHub トークン等を除去した環境で実行し、Git 設定・フックの改ざんも元に戻す。
    const env: NodeJS.ProcessEnv = {
      ...sanitizeEnvForRepoCode(process.env, INSTALL_ENV_KEEP),
      COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
    };
    const guard = snapshotGitConfig(cwd ?? process.cwd());
    try {
      for (const cmd of buildSetupCommands(input))
        this.runFn(cmd, { cwd, env });
    } finally {
      warnRestoredGitPaths("setup", guard.restore(), this.logger);
    }
  }

  /** Runs lint/typecheck/build/test; `restoreFormatterChanges` reverts tracked files newly modified by the gates (formatters). */
  runQualityGates(
    commands: Partial<RepoCommandsDto>,
    options: { restoreFormatterChanges?: boolean; cwd?: string } = {},
  ): void {
    const opts: ShellOptions = { cwd: options.cwd };
    const before = options.restoreFormatterChanges
      ? toPathSet(this.captureFn(CHANGED_TRACKED_FILES_COMMAND, opts))
      : null;
    // 品質ゲートは AI が書いたコード（テスト等）を実行するため、トークン類を除去した環境で実行し、
    // 終了後に Git 設定・フックの改ざん（後続の git commit / push での任意コード実行）を元に戻す。
    const gateOpts: ShellOptions = {
      cwd: options.cwd,
      env: sanitizeEnvForRepoCode(process.env),
    };
    const guard = snapshotGitConfig(options.cwd ?? process.cwd());
    try {
      for (const cmd of QUALITY_GATE_KEYS.map((key) =>
        String(commands[key] ?? "").trim(),
      ))
        if (cmd) this.runFn(cmd, gateOpts);
    } finally {
      warnRestoredGitPaths("quality-gates", guard.restore(), this.logger);
    }
    if (!before) return;
    const touched = [
      ...toPathSet(this.captureFn(CHANGED_TRACKED_FILES_COMMAND, opts)),
    ].filter((p) => !before.has(p));
    if (touched.length > 0)
      this.runFn(`git checkout -- ${touched.map(shellQuote).join(" ")}`, opts);
  }
}
