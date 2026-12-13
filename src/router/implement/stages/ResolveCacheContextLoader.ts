import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { inject, injectable, optional } from "inversify";
import { LOCKFILES } from "../../../../core/entities/constants/index.ts";
import type { ResolveCacheContextDto } from "../../../../core/entities/dto/index.ts";
import type { IShellExecutor } from "../../../../core/entities/utility/index.ts";
import { TextVo } from "../../../../core/entities/vo/index.ts";
import type { IClientRunContext } from "../../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { ICacheLogic } from "../../../logic/interfaces/ICacheLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";

/** resolve-cache ステージのコンテキストを組み立てる（Read-Only）。 */
@injectable()
export class ResolveCacheContextLoader
  implements IStageContextLoader<ResolveCacheContextDto>
{
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.CacheLogic) private readonly cacheLogic: ICacheLogic,
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.ClientRunContext)
    private readonly runContext: IClientRunContext,
    @inject(DI_TYPES.ProcessEnv) @optional() env?: NodeJS.ProcessEnv,
  ) {
    this.env = env ?? {};
  }
  async load(): Promise<ResolveCacheContextDto> {
    let packageManager: string | undefined;
    try {
      packageManager = this.configSource.loadConfig().packageManager.getValue();
    } catch {
      packageManager = undefined;
    }
    const existingLockfiles = LOCKFILES.filter((f) => existsSync(f)),
      dec = this.cacheLogic.resolvePackageManagerCache(
        existingLockfiles.map((f) => new TextVo(f)),
        packageManager ? new TextVo(packageManager) : null,
      );
    const cacheDependencyPath = dec.cacheDependencyPath.getValue();
    const lockfileHash =
      cacheDependencyPath && existsSync(cacheDependencyPath)
        ? createHash("sha256")
            .update(readFileSync(cacheDependencyPath))
            .digest("hex")
        : undefined;
    let npmCacheDir: string | undefined;
    if (dec.cache.getValue() === "npm") {
      try {
        npmCacheDir = this.shell.capture("npm config get cache");
      } catch {
        npmCacheDir = undefined;
      }
    }
    return {
      homeDir: new TextVo(homedir()),
      platform: new TextVo(process.platform),
      arch: new TextVo(process.arch),
      nodeMajor: new TextVo(process.versions.node.split(".")[0] || "24"),
      existingLockfiles: existingLockfiles.map((f) => new TextVo(f)),
      packageManager: packageManager ? new TextVo(packageManager) : null,
      lockfileHash: lockfileHash ? new TextVo(lockfileHash) : null,
      npmCacheDir: npmCacheDir ? new TextVo(npmCacheDir) : null,
      pnpmHome: this.env.PNPM_HOME ? new TextVo(this.env.PNPM_HOME) : null,
      date: null,
      outputFilePath: this.runContext.outputFilePath() ?? undefined,
    };
  }
}
