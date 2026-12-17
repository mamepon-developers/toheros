import type {
  AppInstallationCheckResultDto,
  DispatchCrossParentContextDto,
  ResolveDispatchScopeContextDto,
  ResolveTokenScopeInputDto,
  VerifyAppReposContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { BranchName } from "../../../core/entities/vo/index.ts";

export interface ITokenScopeHandler {
  resolveTokenScope(
    ctx: ResolveTokenScopeInputDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>>;
  verifyAppRepos(
    ctx: VerifyAppReposContextDto,
  ): Promise<LogicResult<AppInstallationCheckResultDto>>;
  resolveDispatchScope(
    ctx: ResolveDispatchScopeContextDto,
  ): Promise<LogicResult<Readonly<Record<string, string>>>>;
  dispatchCrossParent(
    ctx: DispatchCrossParentContextDto,
  ): Promise<LogicResult<readonly BranchName[]>>;
}
