import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { inject, injectable } from "inversify";
import type {
  DispatchCrossParentContextDto,
  ResolveDispatchScopeContextDto,
  ResolveTokenScopeInputDto,
  VerifyAppReposContextDto,
} from "../../../../core/entities/dto/index.ts";
import { FlagVo, TextVo } from "../../../../core/entities/vo/index.ts";
import type { IClientRunContext } from "../../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { ITokenScopeContextLoader } from "../../interfaces/ITokenScopeContextLoader.ts";

const DEFAULT_CONFIG_REL_PATH = ".github/toheros.config.json";

function readContainedDefaultBranchConfig(
  cfgDir: string,
  cfgRel: string,
): TextVo | null {
  if (!cfgDir || !cfgRel || isAbsolute(cfgRel)) return null;
  try {
    const realBase = realpathSync(cfgDir),
      candidate = resolve(realBase, cfgRel),
      relCandidate = relative(realBase, candidate);
    if (
      !relCandidate ||
      relCandidate.startsWith("..") ||
      isAbsolute(relCandidate) ||
      !existsSync(candidate)
    ) {
      return null;
    }
    const realCfg = realpathSync(candidate),
      relReal = relative(realBase, realCfg);
    if (
      !relReal ||
      relReal.startsWith("..") ||
      isAbsolute(relReal) ||
      !statSync(realCfg).isFile()
    ) {
      return null;
    }
    return new TextVo(readFileSync(realCfg, "utf8"));
  } catch {
    return null;
  }
}

@injectable()
export class TokenScopeContextLoader implements ITokenScopeContextLoader {
  constructor(
    @inject(DI_TYPES.ClientRunContext)
    private readonly runContext: IClientRunContext,
    @inject(DI_TYPES.ProcessEnv)
    private readonly env: NodeJS.ProcessEnv,
  ) {}

  async loadResolveTokenScopeContext(): Promise<ResolveTokenScopeInputDto> {
    const outcome = (this.env.DEFAULT_CONFIG_OUTCOME ?? "").trim(),
      cfgDir = (this.env.DEFAULT_CONFIG_DIR ?? "").trim(),
      cfgRel = (this.env.CONFIG_PATH ?? DEFAULT_CONFIG_REL_PATH).trim(),
      defaultConfigJson =
        !outcome || outcome === "success"
          ? readContainedDefaultBranchConfig(cfgDir, cfgRel)
          : null;
    return {
      callerOwner: new TextVo(this.env.CALLER_OWNER ?? ""),
      callerRepository: new TextVo(this.env.CALLER_REPOSITORY ?? ""),
      eventRepoName: new TextVo(this.env.EVENT_REPO_NAME ?? ""),
      explicitRepos: new TextVo(this.env.EXPLICIT_REPOS ?? ""),
      defaultConfigJson,
      outputFilePath: this.runContext.outputFilePath(),
    };
  }

  async loadVerifyAppReposContext(): Promise<VerifyAppReposContextDto> {
    const token = (this.env.INSTALLATION_TOKEN ?? "").trim(),
      installedRaw = this.env.INSTALLED_REPOS;
    return {
      callerOwner: new TextVo(this.env.CALLER_OWNER ?? ""),
      requestedRepos: new TextVo(this.env.REQUESTED_REPOS ?? ""),
      hasRelated: new TextVo(this.env.HAS_RELATED ?? ""),
      configPath: new TextVo(this.env.CONFIG_PATH ?? DEFAULT_CONFIG_REL_PATH),
      installedReposOverride:
        installedRaw !== undefined ? new TextVo(installedRaw) : null,
      hasInstallationToken: new FlagVo(token.length > 0),
      summaryFilePath: this.runContext.stepSummaryFilePath?.() ?? null,
    };
  }

  async loadResolveDispatchScopeContext(): Promise<ResolveDispatchScopeContextDto> {
    return {
      callerOwner: new TextVo(this.env.CALLER_OWNER ?? ""),
      crossRepos: new TextVo(this.env.CROSS_REPOS ?? ""),
      outputFilePath: this.runContext.outputFilePath(),
    };
  }

  async loadDispatchCrossParentContext(): Promise<DispatchCrossParentContextDto> {
    const token = (
      this.env.DISPATCH_TOKEN ||
      this.env.GH_TOKEN ||
      this.env.PROJECT_PAT ||
      ""
    ).trim();
    return {
      hasToken: new FlagVo(token.length > 0),
      crossRepos: new TextVo(this.env.CROSS_REPOS ?? ""),
      crossIssues: new TextVo(this.env.CROSS_ISSUES ?? ""),
    };
  }
}
