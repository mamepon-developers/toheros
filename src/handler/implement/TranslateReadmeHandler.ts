import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_EFFORT_LEVELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_LIGHT_AGENT,
  CLAUDE_TOOLS_AGENT_WRITE,
} from "../../../core/entities/constants/index.ts";
import type {
  TranslateReadmeContextDto,
  TranslateReadmeResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import type { IShellExecutor } from "../../../core/entities/utility/index.ts";
import {
  CommitSha,
  FlagVo,
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
  TranslateReadmeOutcomeVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IExecutionProfileLogic } from "../../logic/interfaces/IExecutionProfileLogic.ts";
import type { IReadmeTranslationLogic } from "../../logic/interfaces/IReadmeTranslationLogic.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { ITranslateReadmeHandler } from "../interfaces/ITranslateReadmeHandler.ts";

const MAX_RANGE_TEXT_LENGTH = 2000;

@injectable()
export class TranslateReadmeHandler implements ITranslateReadmeHandler {
  constructor(
    @inject(DI_TYPES.ReadmeTranslationLogic)
    private readonly logic: IReadmeTranslationLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.ExecutionProfileLogic)
    private readonly executionProfileLogic?: IExecutionProfileLogic,
  ) {}

  async handle(
    ctx: TranslateReadmeContextDto,
  ): Promise<LogicResult<TranslateReadmeResultDto>> {
    const { config } = ctx,
      readmePath = ctx.readmePath.getValue(),
      englishReadmePath = ctx.englishReadmePath.getValue();
    const enExists = existsSync(englishReadmePath);
    let diff = "";
    if (enExists) {
      if (
        !ctx.beforeSha.isValid() ||
        !ctx.headSha.isValid() ||
        ctx.headSha.isZero()
      )
        return fail(
          ErrorCode.ValidationError,
          `Invalid before/sha for README diff: "${ctx.beforeSha.getValue()}" / "${ctx.headSha.getValue()}"`,
        );
      try {
        // 前回の翻訳が失敗していても取りこぼさないよう、README.en.md を最後に更新したコミット
        // （= 最後に成功した翻訳）を差分の起点にする。取得できなければ beforeSha（zero-SHA 時は空ツリー）にフォールバック。
        let baseSha: CommitSha = ctx.beforeSha.isZero()
          ? CommitSha.EMPTY_TREE
          : ctx.beforeSha;
        try {
          const lastEn = CommitSha.of(
            this.shell
              .capture(`git log -1 --format=%H -- ${englishReadmePath}`)
              .trim(),
          );
          if (lastEn.isValid() && !lastEn.isZero()) baseSha = lastEn;
        } catch {
          // フォールバック: beforeSha（zero-SHA 時は EMPTY_TREE）を使用
        }
        diff = this.shell.capture(
          `git diff --unified=0 ${baseSha.getValue()} ${ctx.headSha.getValue()} -- ${readmePath}`,
        );
      } catch (err) {
        return fail(
          ErrorCode.ValidationError,
          `Failed to obtain README diff: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const changed = this.logic.extractChangedRanges(diff, enExists);
    if (
      !changed.fullTranslation.getValue() &&
      changed.ranges.length === 0 &&
      changed.deletedAt.length === 0
    )
      return ok(ErrorCode.Success, {
        outcome: TranslateReadmeOutcomeVo.Unchanged,
        fullTranslation: new FlagVo(false),
      });

    const source = readFileSync(readmePath, "utf8");
    const current = enExists ? readFileSync(englishReadmePath, "utf8") : "";
    const rangeText = [
      ...changed.ranges.map((r) => `${r.start}-${r.end}`),
      ...changed.deletedAt.map((n) => `deleted-after:${n.getValue()}`),
    ].join(", ");

    const workDir = mkdtempSync(join(tmpdir(), "translate-readme-"));
    try {
      const outputPath = join(workDir, "README.en.md");
      // argv 上限 (E2BIG) 回避のため、巨大な本文はプロンプトに埋め込まずファイル経由で渡す
      const jaPath = join(workDir, "README.ja.md");
      const enPath = join(workDir, "README.current.en.md");
      const diffPath = join(workDir, "README.diff");
      writeFileSync(jaPath, source, "utf8");
      writeFileSync(enPath, current, "utf8");
      writeFileSync(diffPath, diff, "utf8");
      const rangesForPrompt =
        rangeText.length > MAX_RANGE_TEXT_LENGTH
          ? `${rangeText.slice(0, MAX_RANGE_TEXT_LENGTH)} ... (truncated; see README_DIFF_PATH)`
          : rangeText;
      const profile = this.executionProfileLogic
          ? this.executionProfileLogic.resolveTranslateReadmeProfile({
              fullTranslation: changed.fullTranslation,
              configuredModel: config.anthropic?.models?.implementer ?? null,
              configuredEffort: config.anthropic?.efforts?.implementer ?? null,
            })
          : null,
        isFull = changed.fullTranslation.getValue(),
        explicitEffort =
          config.anthropic?.efforts?.implementer?.getValue().trim() ?? "",
        fallbackEffort =
          explicitEffort ||
          (isFull ? CLAUDE_EFFORT_LEVELS.STANDARD : CLAUDE_EFFORT_LEVELS.LOW),
        resolvedMaxTurns = profile
          ? profile.maxTurns
          : new PositiveIntVo(
              isFull
                ? CLAUDE_MAX_TURNS.IMPLEMENTER
                : CLAUDE_MAX_TURNS_LIGHT_AGENT,
            ),
        resolvedModel = profile
          ? new TextVo(profile.model.getValue())
          : new TextVo(
              config.anthropic?.models?.implementer?.getValue() ??
                CLAUDE_DEFAULT_MODELS.implementer,
            ),
        resolvedEffort = profile
          ? profile.effort.getValue()
            ? profile.effort
            : config.anthropic?.efforts?.implementer
          : fallbackEffort
            ? new TextVo(fallbackEffort)
            : config.anthropic?.efforts?.implementer;
      await this.claudeRepo.runAgent({
        promptFileName: new TextVo("translate-readme.md"),
        allowedTools: new TextVo(CLAUDE_TOOLS_AGENT_WRITE),
        maxTurns: resolvedMaxTurns,
        model: resolvedModel,
        effort: resolvedEffort,
        maxBudgetUsd: config.anthropic?.maxBudgetUsd?.implementer,
        oidcConfig: config.anthropic?.oidc,
        variables: TemplateVariablesVo.fromPlain({
          FULL_TRANSLATION: String(changed.fullTranslation.getValue()),
          CHANGED_RANGES: rangesForPrompt || "(none)",
          README_DIFF_PATH: diffPath,
          README_JA_PATH: jaPath,
          README_EN_PATH: enPath,
          OUTPUT_PATH: outputPath,
          OUTPUT_LANGUAGE: config.language.getValue(),
        }),
      });
      if (!existsSync(outputPath))
        return fail(
          ErrorCode.ValidationError,
          "Translation output was not produced; README.en.md was left unchanged.",
        );
      const translated = readFileSync(outputPath, "utf8");
      const verdict = this.logic.validateTranslation(source, translated);
      if (!verdict.ok.getValue())
        return fail(
          ErrorCode.ValidationError,
          `Translation validation failed: ${verdict.errors.map((e) => e.getValue()).join("; ")}`,
        );
      writeFileSync(englishReadmePath, translated, "utf8");
      return ok(ErrorCode.Success, {
        outcome: TranslateReadmeOutcomeVo.Translated,
        fullTranslation: changed.fullTranslation,
      });
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
}
