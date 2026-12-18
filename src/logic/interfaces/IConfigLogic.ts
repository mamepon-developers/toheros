import type {
  AiLoopConfigDto,
  GuardrailsConfigDto,
  RepositoryHierarchyConfigDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BranchPatternsVo,
  DisplayLocale,
  PromptRepoConfigPlain,
  PullRequestTemplatesVo,
  RepositoryHierarchyRoleValue,
  RepositoryHierarchyRoleVo,
  RepositorySlug,
  RiskMatrixPlain,
  TrackerProvider,
} from "../../../core/entities/vo/index.ts";

/** 設定正規化の任意オプション。`src/logic/` は環境変数を読めないため呼び出し側から渡す。 */
export interface NormalizeConfigOptions {
  /** 自リポジトリの slug。指定時のみ親子設定の自己参照を除外する。 */
  readonly selfRepository?: RepositorySlug | string;
}

export interface IConfigLogic {
  parseConfigJson(
    text: string,
    sourcePath: string,
  ): Readonly<Record<string, unknown>>;
  normalizeTrackerProvider(raw: unknown): TrackerProvider;
  normalizeConfig(
    raw?: Readonly<Record<string, unknown>>,
    options?: NormalizeConfigOptions,
  ): AiLoopConfigDto;
  /**
   * `repositories`（children / parents）を正規化する。`owner/name` 形式でない slug・重複・自己参照は除外し、
   * 有効な要素が無ければ `undefined`（階層無効）を返す。
   */
  normalizeRepositoryHierarchy(
    raw: unknown,
    options?: NormalizeConfigOptions,
  ): RepositoryHierarchyConfigDto | undefined;
  /** `repositories` 設定からリポジトリ役割（`parent` | `child`）を解決する（未設定・単一リポジトリは `child`）。 */
  resolveRepositoryRole(
    repositories?: RepositoryHierarchyConfigDto,
  ): RepositoryHierarchyRoleVo;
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
    role?: RepositoryHierarchyRoleValue | RepositoryHierarchyRoleVo,
  ): PullRequestTemplatesVo;
  buildPromptConfig(config: AiLoopConfigDto): PromptRepoConfigPlain;
  buildPromptRepoConfigJson(config: AiLoopConfigDto): string;
}
