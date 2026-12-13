import type {
  CachePlanInputDto,
  ClaudeCliInstallPlanDto,
  PackageManagerCacheDecisionDto,
  StorePathsOptionsDto,
} from "../../../core/entities/dto/index.ts";
import type {
  PackageManagerNameVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";

export interface ICacheLogic {
  resolvePackageManagerCache(
    existingLockfiles: readonly TextVo[],
    packageManager?: TextVo | null,
  ): PackageManagerCacheDecisionDto;
  planClaudeCliInstall(input: {
    readonly claudeOnPath: boolean;
    readonly prefix?: string;
    readonly cachedBinaryExists: boolean;
    readonly packageName: string;
  }): ClaudeCliInstallPlanDto;
  formatIsoWeekBucket(date?: Date): string;
  resolvePackageManagerStorePaths(
    manager: PackageManagerNameVo,
    options: StorePathsOptionsDto,
  ): readonly TextVo[];
  computeCacheOutputs(
    input: CachePlanInputDto,
  ): Readonly<Record<string, string>>;
}
