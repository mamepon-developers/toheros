import type {
  ClaudeCliInstallActionVo,
  Nullable,
  PackageManagerNameVo,
  TextVo,
} from "../vo/index.ts";

/** パッケージマネージャのキャッシュ判定結果（対象なしは `PackageManagerNameVo.None` と空文字）。 */
export interface PackageManagerCacheDecisionDto {
  readonly cache: PackageManagerNameVo;
  readonly cacheDependencyPath: TextVo;
}

/** Claude CLI のインストール計画。該当しない `command` / `binDir` は空文字。 */
export interface ClaudeCliInstallPlanDto {
  readonly action: ClaudeCliInstallActionVo;
  readonly command: TextVo;
  readonly binDir: TextVo;
}

/** パッケージストアのパス解決オプション。未指定の項目は `null`（`platform` 未指定は `linux` 扱い）。 */
export interface StorePathsOptionsDto {
  readonly homeDir: TextVo;
  readonly platform: Nullable<TextVo>;
  readonly npmCacheDir: Nullable<TextVo>;
  readonly pnpmHome: Nullable<TextVo>;
}

/** キャッシュ計画の入力。`date` は ISO 8601 文字列（未指定は現在時刻）。 */
export interface CachePlanInputDto {
  readonly homeDir: TextVo;
  readonly platform: TextVo;
  readonly npmCacheDir: Nullable<TextVo>;
  readonly pnpmHome: Nullable<TextVo>;
  readonly existingLockfiles: readonly TextVo[];
  readonly packageManager: Nullable<TextVo>;
  readonly lockfileHash: Nullable<TextVo>;
  readonly arch: TextVo;
  readonly nodeMajor: TextVo;
  readonly date: Nullable<TextVo>;
}
