import type {
  AiLoopConfigDto,
  GuardrailsConfigDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BranchPatternsVo,
  DisplayLocale,
  PromptRepoConfigPlain,
  PullRequestTemplatesVo,
  RiskMatrixPlain,
  TrackerProvider,
} from "../../../core/entities/vo/index.ts";

export interface IConfigLogic {
  parseConfigJson(
    text: string,
    sourcePath: string,
  ): Readonly<Record<string, unknown>>;
  normalizeTrackerProvider(raw: unknown): TrackerProvider;
  normalizeConfig(raw?: Readonly<Record<string, unknown>>): AiLoopConfigDto;
  normalizeGuardrails(
    raw?: Readonly<Record<string, unknown>>,
  ): GuardrailsConfigDto;
  normalizeRiskMatrix(
    raw?: Readonly<Record<string, unknown>>,
    defaults?: RiskMatrixDto | RiskMatrixPlain,
  ): RiskMatrixDto;
  normalizeMaxReviewIterations(raw: unknown): number;
  /**
   * `guardrails.riskFloors` の不正な impact / severity（解釈不能・非文字列）の警告メッセージ一覧を返す。
   * 引数は設定全体（`guardrails` キーを持つ）またはガードレール単体のどちらでもよい。省略軸と正しい値は対象外。
   */
  collectRiskFloorWarnings(raw?: Readonly<Record<string, unknown>>): string[];
  /**
   * 統合キー `language` を `{{OUTPUT_LANGUAGE}}` 用の自然言語名へ正規化する。
   * 既知のロケール（別名を含む）は英語の自然言語名（例: `zh-TW` -> `Traditional Chinese`）へ導出し、
   * それ以外の自由記述は trim した原文を保持する（空・非文字列は `Japanese`）。
   */
  normalizeOutputLanguage(raw: unknown): string;
  normalizeLocale(explicit: unknown, language?: string): SupportedLocale;
  resolveDisplayLocale(language?: unknown): DisplayLocale;
  normalizeBranches(raw?: Readonly<Record<string, unknown>>): BranchPatternsVo;
  normalizeTemplatePath(raw: unknown): string;
  normalizePullRequest(
    raw?: Readonly<Record<string, unknown>>,
    locale?: SupportedLocale,
  ): PullRequestTemplatesVo;
  buildPromptConfig(config: AiLoopConfigDto): PromptRepoConfigPlain;
  buildPromptRepoConfigJson(config: AiLoopConfigDto): string;
}
