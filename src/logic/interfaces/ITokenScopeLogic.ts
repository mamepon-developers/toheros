import type {
  AppInstallationCheckResultDto,
  CrossRepoDispatchTargetDto,
  ResolveTokenScopeInputDto,
  TokenRepositoriesScopeDto,
  VerifyInstallationReposEvaluationDto,
} from "../../../core/entities/dto/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";

export interface ITokenScopeLogic {
  resolveTokenRepositories(
    input: ResolveTokenScopeInputDto,
  ): TokenRepositoriesScopeDto;
  evaluateInstallationRepositories(
    input: VerifyInstallationReposEvaluationDto,
  ): AppInstallationCheckResultDto;
  resolveOwnerDispatchRepositories(
    callerOwner: TextVo,
    crossRepos: TextVo,
  ): readonly TextVo[];
  resolveCrossRepoDispatchTargets(
    crossRepos: TextVo,
    crossIssues: TextVo,
  ): readonly CrossRepoDispatchTargetDto[];
}
