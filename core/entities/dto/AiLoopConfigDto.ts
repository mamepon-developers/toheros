import type { ClaudeRoleKey } from "../constants/index.ts";
import type {
  AnthropicConfigVo,
  AnthropicEffortsVo,
  AnthropicMaxBudgetUsdVo,
  AnthropicModelsVo,
  BoardFieldsVo,
  BranchPatternsVo,
  BranchPatternVo,
  CountVo,
  DisplayLocale,
  FlagVo,
  Gate1ConfigVo,
  Gate2ConfigVo,
  Gate3ConfigVo,
  LabelName,
  Nullable,
  PositiveIntVo,
  PullRequestTemplatesVo,
  PullRequestTemplateVo,
  RepoCommandsVo,
  RepositoryHierarchyRoleVo,
  RepositorySlug,
  RiskFloorVo,
  RiskMatrixVo,
  StatusOptionMapVo,
  TagBranchPatternVo,
  TemplatePathVo,
  TextVo,
  TitleVo,
  TrackerProviderVo,
} from "../vo/index.ts";

export type { ClaudeRoleKey };

export type RiskMatrixDto = RiskMatrixVo;

/** Board 設定 DTO。`projectNumber` が `null` のときは自動検出。 */
export interface BoardConfigDto {
  readonly owner: TextVo;
  readonly projectNumber: CountVo | null;
  readonly fields: BoardFieldsVo;
  readonly statuses: StatusOptionMapVo;
}

/** リポジトリコマンド設定 DTO。各コマンドは {@link TextVo}（空文字は未設定）。 */
export interface RepoCommandsDto {
  readonly setup: TextVo;
  readonly install: TextVo;
  readonly lint: TextVo;
  readonly typecheck: TextVo;
  readonly build: TextVo;
  readonly test: TextVo;
  readonly smokeTest: TextVo;
}

/** レイヤー 3（Decision）設定 DTO。`enabled=false` で従来挙動へ戻す。 */
export interface DecisionGuardrailsConfigDto {
  readonly enabled: FlagVo;
}

export interface GuardrailsConfigDto {
  readonly gate1: Gate1ConfigVo;
  readonly gate2: Gate2ConfigVo;
  readonly gate3: Gate3ConfigVo;
  readonly maxChangedFiles: Nullable<PositiveIntVo>;
  readonly maxChangedLines: Nullable<PositiveIntVo>;
  readonly maxReviewIterations: PositiveIntVo;
  readonly autoRebaseOnConflict: FlagVo;
  readonly protectedGlobs: readonly TextVo[];
  readonly testDirs: readonly TextVo[];
  readonly riskFloors: readonly RiskFloorVo[];
  readonly forbidTestDeletion: FlagVo;
  readonly decision: DecisionGuardrailsConfigDto;
}

export type AnthropicModelsConfigDto = AnthropicModelsVo;
export type AnthropicEffortsConfigDto = AnthropicEffortsVo;
/** ロール別の --max-budget-usd 上限（USD）。null は上限なし。 */
export type AnthropicMaxBudgetUsdConfigDto = AnthropicMaxBudgetUsdVo;

export interface DiscoveredFromChildrenConfigDto {
  /** 子リポジトリから起票された Issue に `AI` ラベルを付けるか。 */
  readonly aiLabel: FlagVo;
  /** 子 1 つあたりの、親で open な起票件数の上限（未指定時は制限なし）。 */
  readonly maxOpenPerChild?: CountVo;
  /** すべての子から起票され、親で open な件数の合計の上限（未指定時は制限なし）。 */
  readonly maxOpenTotal?: CountVo;
}

export interface LoopConfigDto {
  readonly enabled: FlagVo;
  readonly maxOpenAiBacklogIssues: CountVo;
  /** push（通常デプロイ）ごとに探索するか。`false` 時は `discoverOnly` 実行時のみ探索（既定 `true`）。 */
  readonly discoverOnPush?: FlagVo;
  /** 子リポジトリからの起票の扱い。未指定時は `aiLabel: true` とみなす。 */
  readonly discoveredFromChildren?: DiscoveredFromChildrenConfigDto;
  readonly focusAreas: readonly TextVo[];
}

/** Branch name patterns for project, issue, child issue, and tag branches. */
export interface BranchPatternsDto {
  readonly projectBase: BranchPatternVo;
  readonly issue: BranchPatternVo;
  readonly childIssue: BranchPatternVo;
  readonly tag: TagBranchPatternVo;
}

export interface PullRequestTemplateDto {
  readonly titleTemplate: TitleVo;
  readonly bodyTemplatePath: TemplatePathVo;
}

export interface PullRequestTemplatesDto {
  readonly issue: PullRequestTemplateVo;
  readonly projectIntegration: PullRequestTemplateVo;
}

/** 親子リポジトリ階層の 1 要素。`slug` のみ必須。 */
export interface RepositoryLinkDto {
  readonly slug: RepositorySlug;
  readonly role?: TextVo;
  readonly description?: TextVo;
}

/** 親子リポジトリ階層（多対多）。いずれも未指定なら階層無効（役割の既定は子リポジトリ扱い）。 */
export interface RepositoryHierarchyConfigDto {
  readonly role?: RepositoryHierarchyRoleVo;
  readonly children: readonly RepositoryLinkDto[];
  readonly parents: readonly RepositoryLinkDto[];
}

/** Fully-resolved `toheros.json` passed between layers. */
export interface AiLoopConfigDto {
  readonly aiLabel: LabelName;
  readonly language: TitleVo;
  /** 外部チケットキー接頭辞（例: `PROJ`）。空文字は従来の `#123` 形式。 */
  readonly issueKeyPrefix: TextVo;
  /** チケット管理基盤（設定 JSON の `tracker.provider`）。未指定・空・不正値は `github`。 */
  readonly trackerProvider: TrackerProviderVo;
  readonly locale: DisplayLocale;
  readonly anthropic: AnthropicConfigVo;
  readonly board: BoardConfigDto;
  readonly packageManager: TextVo;
  readonly commands: RepoCommandsVo;
  readonly guardrails: GuardrailsConfigDto;
  readonly reviewers: readonly TextVo[];
  readonly loop: LoopConfigDto;
  readonly branches: BranchPatternsVo;
  readonly pullRequest: PullRequestTemplatesVo;
  /** 親子リポジトリ階層。有効な要素が 1 件も無い場合は未設定。 */
  readonly repositories?: RepositoryHierarchyConfigDto;
}
