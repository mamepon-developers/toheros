import { injectable } from "inversify";
import {
  CLAUDE_CLI_CACHE_DIR_SUFFIX,
  PACKAGE_MANAGER_LOCKFILES,
} from "../../../core/entities/constants/index.ts";
import type {
  CachePlanInputDto,
  ClaudeCliInstallPlanDto,
  PackageManagerCacheDecisionDto,
  StorePathsOptionsDto,
} from "../../../core/entities/dto/index.ts";
import {
  ClaudeCliInstallActionVo,
  PackageManagerNameVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { ICacheLogic } from "../interfaces/ICacheLogic.ts";

const EMPTY = new TextVo("");

@injectable()
export class CacheLogic implements ICacheLogic {
  resolvePackageManagerCache(
    existingLockfiles: readonly TextVo[],
    packageManager?: TextVo | null,
  ): PackageManagerCacheDecisionDto {
    const present = new Set(existingLockfiles.map((f) => f.getValue()));
    const preferred = String(packageManager?.getValue() ?? "")
      .trim()
      .toLowerCase()
      .split("@")[0];
    const sorted = [...PACKAGE_MANAGER_LOCKFILES].sort(
      (a, b) =>
        Number(b.manager === preferred) - Number(a.manager === preferred),
    );
    const hit = sorted.find((c) => present.has(c.lockfile));
    return hit
      ? {
          cache: new PackageManagerNameVo(hit.manager),
          cacheDependencyPath: new TextVo(hit.lockfile),
        }
      : { cache: PackageManagerNameVo.None, cacheDependencyPath: EMPTY };
  }

  planClaudeCliInstall(input: {
    readonly claudeOnPath: boolean;
    readonly prefix?: string;
    readonly cachedBinaryExists: boolean;
    readonly packageName: string;
  }): ClaudeCliInstallPlanDto {
    if (input.claudeOnPath)
      return {
        action: ClaudeCliInstallActionVo.Skip,
        command: EMPTY,
        binDir: EMPTY,
      };
    const prefix = String(input.prefix ?? "")
      .trim()
      .replace(/\/+$/, "");
    if (!prefix)
      return {
        action: ClaudeCliInstallActionVo.Install,
        command: new TextVo(`npm install -g ${input.packageName}`),
        binDir: EMPTY,
      };
    const binDir = new TextVo(`${prefix}/bin`);
    return input.cachedBinaryExists
      ? { action: ClaudeCliInstallActionVo.UseCache, command: EMPTY, binDir }
      : {
          action: ClaudeCliInstallActionVo.Install,
          command: new TextVo(
            `npm install -g --prefix "${prefix}" ${input.packageName}`,
          ),
          binDir,
        };
  }

  formatIsoWeekBucket(date: Date = new Date()): string {
    const d = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    const week = Math.ceil(
      ((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7,
    );
    return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
  }

  resolvePackageManagerStorePaths(
    manager: PackageManagerNameVo,
    options: StorePathsOptionsDto,
  ): readonly TextVo[] {
    const homeDir = options.homeDir.getValue();
    const platform = options.platform?.getValue() || "linux";
    const npmCacheDir = options.npmCacheDir?.getValue();
    const pnpmHome = options.pnpmHome?.getValue();
    const paths = ((): readonly string[] => {
      if (manager.getValue() === "npm")
        return [npmCacheDir?.trim() || `${homeDir}/.npm`];
      const corepack = `${homeDir}/.cache/node/corepack`;
      if (manager.getValue() === "pnpm") {
        const def =
          platform === "darwin"
            ? `${homeDir}/Library/pnpm/store`
            : `${homeDir}/.local/share/pnpm/store`;
        return [
          ...new Set([
            ...(pnpmHome?.trim()
              ? [`${pnpmHome.trim().replace(/\/+$/, "")}/store`]
              : []),
            def,
            corepack,
          ]),
        ];
      }
      return [
        `${homeDir}/.yarn/berry/cache`,
        `${homeDir}/.cache/yarn`,
        corepack,
      ];
    })();
    return paths.map((p) => new TextVo(p));
  }

  computeCacheOutputs(
    input: CachePlanInputDto,
  ): Readonly<Record<string, string>> {
    const platform = input.platform.getValue();
    const isoDate = input.date?.getValue();
    const base = {
      "claude-enabled": "true",
      "claude-prefix": `${input.homeDir.getValue()}${CLAUDE_CLI_CACHE_DIR_SUFFIX}`,
      "claude-key": `toheros-claude-cli-${platform}-${input.arch.getValue()}-node${input.nodeMajor.getValue() || "24"}-${this.formatIsoWeekBucket(isoDate ? new Date(isoDate) : undefined)}`,
    };
    const pm = this.resolvePackageManagerCache(
      input.existingLockfiles,
      input.packageManager,
    );
    const lockfileHash = input.lockfileHash?.getValue();
    if (
      !pm.cache.getValue() ||
      !pm.cacheDependencyPath.getValue() ||
      !lockfileHash
    )
      return {
        ...base,
        "pm-enabled": "false",
        "pm-paths": "",
        "pm-key": "",
        "pm-restore-key": "",
      };
    return {
      ...base,
      "pm-enabled": "true",
      "pm-paths": this.resolvePackageManagerStorePaths(pm.cache, input)
        .map((p) => p.getValue())
        .join("\n"),
      "pm-key": `toheros-pm-${platform}-${pm.cache.getValue()}-${lockfileHash}`,
      "pm-restore-key": `toheros-pm-${platform}-${pm.cache.getValue()}-`,
    };
  }
}
