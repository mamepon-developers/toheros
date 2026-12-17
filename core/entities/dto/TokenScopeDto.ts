import type {
  FlagVo,
  IssueNumber,
  RepositorySlug,
  TextVo,
} from "../vo/index.ts";

export interface ResolveTokenScopeInputDto {
  readonly callerOwner: TextVo;
  readonly callerRepository: TextVo;
  readonly eventRepoName: TextVo;
  readonly explicitRepos: TextVo;
  readonly defaultConfigJson: TextVo | null;
  readonly outputFilePath: TextVo | null;
}

export interface TokenRepositoriesScopeDto {
  readonly repositories: readonly TextVo[];
  readonly selfRepository: TextVo;
  readonly hasRelated: FlagVo;
}

export interface VerifyInstallationReposEvaluationDto {
  readonly callerOwner: TextVo;
  readonly requestedRepos: TextVo;
  readonly hasRelated: TextVo;
  readonly configPath: TextVo;
  readonly installedEntries: readonly TextVo[];
}

export interface AppInstallationCheckResultDto {
  readonly requested: readonly TextVo[];
  readonly missing: readonly TextVo[];
  readonly summaryMarkdown: TextVo;
  readonly errorMessage: TextVo;
}

export interface VerifyAppReposContextDto {
  readonly callerOwner: TextVo;
  readonly requestedRepos: TextVo;
  readonly hasRelated: TextVo;
  readonly configPath: TextVo;
  readonly installedReposOverride: TextVo | null;
  readonly hasInstallationToken: FlagVo;
  readonly summaryFilePath: TextVo | null;
}

export interface ResolveDispatchScopeContextDto {
  readonly callerOwner: TextVo;
  readonly crossRepos: TextVo;
  readonly outputFilePath: TextVo | null;
}

export interface CrossRepoDispatchTargetDto {
  readonly repository: RepositorySlug;
  readonly parentIssueNumber: IssueNumber;
}

export interface DispatchCrossParentContextDto {
  readonly hasToken: FlagVo;
  readonly crossRepos: TextVo;
  readonly crossIssues: TextVo;
}
