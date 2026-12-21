import type {
  CountVo,
  ExecutionProfileTierVo,
  FlagVo,
  Nullable,
  PositiveIntVo,
  RiskImpact,
  RiskSeverity,
  TaskCategoryVo,
  TextVo,
  TitleVo,
} from "../vo/index.ts";

/** Claude エージェント実行時に適用する解決済みモデル・Effort・最大ターン数プロファイル。 */
export interface ExecutionProfileDto {
  readonly tier: ExecutionProfileTierVo;
  readonly model: TitleVo;
  /** `--effort` に渡す値。空文字 `""` は middle effort（CLI 既定）。 */
  readonly effort: TextVo;
  readonly maxTurns: PositiveIntVo;
}

/** `implement-think` 向けの動的プロファイル解決入力。 */
export interface ImplementProfileInputDto {
  readonly taskCategory?: Nullable<TaskCategoryVo>;
  readonly candidatePaths?: readonly TextVo[];
  readonly impact?: Nullable<RiskImpact>;
  readonly severity?: Nullable<RiskSeverity>;
  readonly isRetry?: FlagVo;
  readonly routingEnabled?: FlagVo;
  readonly configuredModel?: Nullable<TitleVo>;
  readonly configuredEffort?: Nullable<TextVo>;
}

/** `revise-pr-think` 向けの動的プロファイル解決入力。 */
export interface ReviseProfileInputDto {
  readonly taskCategory?: Nullable<TaskCategoryVo>;
  readonly candidatePaths?: readonly TextVo[];
  readonly impact?: Nullable<RiskImpact>;
  readonly severity?: Nullable<RiskSeverity>;
  readonly iteration: CountVo;
  readonly routingEnabled?: FlagVo;
  readonly configuredModel?: Nullable<TitleVo>;
  readonly configuredEffort?: Nullable<TextVo>;
}

/** `translate-readme` 向けの動的プロファイル解決入力。 */
export interface TranslateReadmeProfileInputDto {
  readonly fullTranslation: FlagVo;
  readonly configuredModel?: Nullable<TitleVo>;
  readonly configuredEffort?: Nullable<TextVo>;
}
