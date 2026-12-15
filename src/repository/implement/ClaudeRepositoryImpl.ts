import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_NONE,
  CLAUDE_TOOLS_READONLY,
} from "../../../core/entities/constants/index.ts";
import type {
  ClaudeInvocationRequestDto,
  ClaudeProcessResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  type ClaudeCliSetupFn,
  type ClaudeProcessRunnerFn,
  type ClaudeProcessRunOptions,
  formatClaudeUsageLine,
  type ITemplateRenderer,
  StreamJsonParser,
  snapshotGitConfig,
  warnRestoredGitPaths,
} from "../../../core/entities/utility/index.ts";
import { ExitCodeVo, TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClaudeRepository } from "../interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../interfaces/IOidcAuthProvider.ts";

const MAX_PREVIEW_CHARS = 300;
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

function findResultEnvelope(
  outer: unknown,
): Record<string, unknown> | undefined {
  if (Array.isArray(outer)) {
    for (let i = outer.length - 1; i >= 0; i--) {
      const ev: unknown = outer[i];
      if (isPlainObject(ev) && ev.type === "result") return ev;
    }
    return undefined;
  }
  return isPlainObject(outer) && outer.type === "result" ? outer : undefined;
}

function defaultProcessRunner(
  command: string,
  args: readonly string[],
  options: ClaudeProcessRunOptions,
): Promise<ClaudeProcessResultDto> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env,
      stdio: options.inheritStdio ? "inherit" : ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      stderr = "",
      lineBuffer = "";
    const onStdoutLine = options.onStdoutLine;
    if (!options.inheritStdio) {
      child.stdout?.setEncoding("utf8");
      child.stderr?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        if (onStdoutLine) {
          lineBuffer += chunk;
          const lines = lineBuffer.split("\n");
          lineBuffer = lines.pop() ?? "";
          for (const line of lines) {
            onStdoutLine(line);
          }
        } else {
          stdout += chunk;
        }
      });
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk;
      });
    }
    child.on("error", reject);
    child.on("close", (code) => {
      if (!options.inheritStdio && onStdoutLine && lineBuffer.length > 0) {
        onStdoutLine(lineBuffer);
        lineBuffer = "";
      }
      resolve({
        code: code === null ? null : new ExitCodeVo(code),
        stdout: new TextVo(stdout),
        stderr: new TextVo(stderr),
      });
    });
  });
}

@injectable()
export class ClaudeRepositoryImpl implements IClaudeRepository {
  private readonly runProcess: ClaudeProcessRunnerFn;
  private cliReady = false;

  constructor(
    @inject(DI_TYPES.OidcAuthProvider)
    private readonly oidcAuth: IOidcAuthProvider,
    @inject(DI_TYPES.TemplateRenderer)
    private readonly templateRenderer: ITemplateRenderer,
    @inject(DI_TYPES.ClaudeProcessRunner)
    @optional()
    processRunner?: ClaudeProcessRunnerFn,
    @inject(DI_TYPES.ClaudeCliSetup)
    @optional()
    private readonly cliSetup?: ClaudeCliSetupFn,
  ) {
    this.runProcess = processRunner ?? defaultProcessRunner;
  }

  /** Runs the injected CLI setup at most once per process, before auth env (and its PATH) is built. */
  private ensureCliReady(): void {
    if (this.cliReady) return;
    this.cliSetup?.();
    this.cliReady = true;
  }

  private resolvePromptText(req: ClaudeInvocationRequestDto): string {
    const vars = req.variables?.toPlain();
    const promptFileName = req.promptFileName?.getValue();
    if (promptFileName)
      return this.templateRenderer.renderPrompt(promptFileName, vars);
    const direct =
      req.prompt !== undefined
        ? this.templateRenderer.renderTemplateString(
            req.prompt.getValue(),
            vars,
          )
        : "";
    if (!direct.trim())
      throw new Error(
        "Claude invocation requires either promptFileName or a non-empty prompt.",
      );
    return direct;
  }

  /** 結果エンベロープのコスト・トークン情報を 1 行の `[claude-usage]` サマリとして出力する（欠落時は存在する項目のみ、全欠落時は無出力）。 */
  private logUsage(
    envelope: Record<string, unknown>,
    label: string,
    req?: ClaudeInvocationRequestDto,
  ): void {
    try {
      const usage = isPlainObject(envelope.usage) ? envelope.usage : undefined;
      const metrics: Record<string, unknown> = {
        total_cost_usd: envelope.total_cost_usd,
        num_turns: envelope.num_turns,
        duration_ms: envelope.duration_ms,
        input_tokens: usage?.input_tokens,
        output_tokens: usage?.output_tokens,
        cache_creation_input_tokens: usage?.cache_creation_input_tokens,
        cache_read_input_tokens: usage?.cache_read_input_tokens,
      };
      const hasMetric = Object.values(metrics).some(
        (v) => typeof v === "number" && Number.isFinite(v),
      );
      if (!hasMetric) return;
      console.log(
        formatClaudeUsageLine({
          label,
          metrics,
          model: req?.model?.getValue().trim() || undefined,
          effort: req?.effort?.getValue().trim() || undefined,
          context: req?.usageContext,
        }),
      );
    } catch {
      // 観測ログの失敗は本処理に影響させない
    }
  }

  private throwIfEnvelopeError(envelope: Record<string, unknown>): string {
    const subtype =
      typeof envelope.subtype === "string" ? envelope.subtype : "unknown";
    if (envelope.is_error === true) {
      const preview =
        typeof envelope.result === "string"
          ? envelope.result.slice(0, MAX_PREVIEW_CHARS)
          : "";
      if (subtype === "error_max_budget_usd")
        throw new Error(
          `Claude Code exceeded the session budget limit (--max-budget-usd, subtype: ${subtype}): ${preview}`,
        );
      throw new Error(
        `Claude Code reported an error (subtype: ${subtype}): ${preview}`,
      );
    }
    return subtype;
  }

  extractJson<T = Record<string, unknown>>(
    rawStdout: string,
    usageLabel = "unknown",
    req?: ClaudeInvocationRequestDto,
  ): T {
    const trimmed = String(rawStdout ?? "").trim();
    if (!trimmed) throw new Error("Claude Code returned empty output.");

    let candidate = trimmed;
    let outer: unknown;
    try {
      outer = JSON.parse(trimmed);
    } catch {
      outer = undefined;
    }

    const envelope = findResultEnvelope(outer);
    if (envelope) {
      this.logUsage(envelope, usageLabel, req);
      const subtype = this.throwIfEnvelopeError(envelope);
      if (typeof envelope.result !== "string") {
        throw new Error(
          `Claude Code envelope did not contain a string result (subtype: ${subtype})`,
        );
      }
      candidate = envelope.result.trim();
    } else if (isPlainObject(outer)) {
      return outer as T;
    }

    const stripped = candidate
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const start = stripped.indexOf("{"),
      end = stripped.lastIndexOf("}");
    if (start === -1 || end === -1 || end < start) {
      throw new Error(
        `Failed to locate JSON object in model output: ${stripped.slice(0, MAX_PREVIEW_CHARS)}`,
      );
    }
    try {
      return JSON.parse(stripped.slice(start, end + 1)) as T;
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Failed to parse JSON object in model output: ${reason}: ${stripped.slice(start, start + MAX_PREVIEW_CHARS)}`,
        { cause: err },
      );
    }
  }

  private buildModelEffortArgs(req: ClaudeInvocationRequestDto): string[] {
    const extra: string[] = [];
    const model = req.model?.getValue().trim();
    if (model) extra.push("--model", model);
    const effort = req.effort?.getValue().trim();
    if (effort) extra.push("--effort", effort);
    const budget = req.maxBudgetUsd;
    if (budget?.isValid())
      extra.push("--max-budget-usd", String(budget.getValue()));
    return extra;
  }

  /** `--tools`（利用可能ツール）と `--allowedTools`（自動承認）の引数を組み立てる。`tools: ""` の場合は `--allowedTools` を付与しない。 */
  private buildToolArgs(
    req: ClaudeInvocationRequestDto,
    defaultAllowed: string,
  ): string[] {
    const tools = req.tools?.getValue();
    if (tools === CLAUDE_TOOLS_NONE) return ["--tools", CLAUDE_TOOLS_NONE];
    const allowed = req.allowedTools?.getValue() ?? tools ?? defaultAllowed;
    const args: string[] = [];
    if (tools !== undefined) args.push("--tools", tools);
    args.push("--allowedTools", allowed);
    return args;
  }

  async runJson<T = Record<string, unknown>>(
    req: ClaudeInvocationRequestDto,
  ): Promise<T> {
    const prompt = this.resolvePromptText(req);
    const maxTurns = req.maxTurns?.getValue() ?? CLAUDE_MAX_TURNS.DEFAULT_JSON;
    const isToolless = req.tools?.getValue() === CLAUDE_TOOLS_NONE;
    this.ensureCliReady();
    const auth = await this.oidcAuth.prepareAuthEnv(req.oidcConfig);
    let isolatedCwd: string | null = null;
    try {
      // ツール無効（Layer 3 / 1 ターン JSON 判定）時は空の一時ディレクトリを cwd にし、
      // リポジトリルートの CLAUDE.md / .claude 設定の自動注入トークンを遮断する。
      if (isToolless) {
        isolatedCwd = mkdtempSync(join(tmpdir(), "toheros-claude-"));
      }
      const cwd = isolatedCwd ?? req.cwd?.getValue() ?? process.cwd();
      const res = await this.runProcess(
        "claude",
        [
          "-p",
          prompt,
          ...this.buildToolArgs(req, CLAUDE_TOOLS_READONLY),
          "--max-turns",
          String(maxTurns),
          ...this.buildModelEffortArgs(req),
          "--output-format",
          "json",
        ],
        { cwd, env: auth.env, inheritStdio: false },
      );
      const exitCode = res.code?.getValue() ?? null;
      if (exitCode !== 0)
        throw new Error(
          `Claude Code CLI failed (exit ${exitCode}): ${res.stderr.getValue() || res.stdout.getValue()}`,
        );
      return this.extractJson<T>(
        res.stdout.getValue(),
        req.promptFileName?.getValue() ?? "inline",
        req,
      );
    } finally {
      try {
        if (isolatedCwd !== null) {
          rmSync(isolatedCwd, { recursive: true, force: true });
        }
      } finally {
        auth.cleanup();
      }
    }
  }

  async runAgent(req: ClaudeInvocationRequestDto): Promise<void> {
    const prompt = this.resolvePromptText(req);
    const maxTurns = req.maxTurns?.getValue() ?? CLAUDE_MAX_TURNS.IMPLEMENTER;
    const cwd = req.cwd?.getValue() ?? process.cwd();
    const usageLabel = req.promptFileName?.getValue() ?? "inline";
    this.ensureCliReady();
    const auth = await this.oidcAuth.prepareAuthEnv(req.oidcConfig);
    // エージェントによる Git 設定・フックの改ざん（後続の git commit / push で GH_TOKEN を持つ
    // 親プロセスに任意コードを実行させる経路）を、終了後に元へ戻す。
    const gitGuard = snapshotGitConfig(cwd);
    const parser = new StreamJsonParser();
    let streamedViaCallback = false;
    const emitFormatted = (lines: readonly string[]): void => {
      for (const formatted of lines) {
        console.log(formatted);
      }
    };
    try {
      const res = await this.runProcess(
        "claude",
        [
          "-p",
          prompt,
          ...this.buildToolArgs(req, CLAUDE_TOOLS_AGENT_WRITE),
          "--max-turns",
          String(maxTurns),
          ...this.buildModelEffortArgs(req),
          "--output-format",
          "stream-json",
          "--verbose",
        ],
        {
          cwd,
          env: auth.env,
          inheritStdio: false,
          onStdoutLine: (line) => {
            streamedViaCallback = true;
            emitFormatted(parser.push(`${line}\n`));
          },
        },
      );
      if (!streamedViaCallback) {
        const fallbackStdout = res.stdout.getValue();
        if (fallbackStdout) {
          emitFormatted(parser.push(fallbackStdout));
        }
      }
      emitFormatted(parser.flush());

      const envelope = parser.getResult();
      if (envelope) {
        this.logUsage(envelope, usageLabel, req);
        this.throwIfEnvelopeError(envelope);
      }
      const exitCode = res.code?.getValue() ?? null;
      if (exitCode !== 0) {
        const detail = (
          res.stderr.getValue().trim() || parser.getTailPreview().trim()
        ).slice(0, MAX_PREVIEW_CHARS);
        throw new Error(
          detail
            ? `Claude Code implementation agent exited with code ${exitCode}: ${detail}`
            : `Claude Code implementation agent exited with code ${exitCode}`,
        );
      }
      if (!envelope) {
        const detail = (
          res.stderr.getValue().trim() || parser.getTailPreview().trim()
        ).slice(0, MAX_PREVIEW_CHARS);
        throw new Error(
          detail
            ? `Claude Code implementation agent finished without a result envelope: ${detail}`
            : "Claude Code implementation agent finished without a result envelope",
        );
      }
    } finally {
      auth.cleanup();
      warnRestoredGitPaths("claude-agent", gitGuard.restore());
    }
  }
}
