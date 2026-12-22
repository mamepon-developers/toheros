import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  CrossRepoParentTargetDto,
  DeployAndDiscoverResultDto,
  IssueContextDto,
  ReleaseTargetInputDto,
  SshDeployConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  IssueNumber,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type { LoopMergeTriggerKind } from "../../logic/interfaces/IPrMergeLogic.ts";

export type DeployAndDiscoverContextDto = {
  readonly repository: RepositorySlug;
  readonly config: AiLoopConfigDto;
  readonly discoverOnly?: boolean;
  readonly releaseTargets: readonly ReleaseTargetInputDto[];
  readonly openAiBacklogCount: number;
  readonly recentIssueTitles: readonly string[];
  readonly mergeTriggerMatched?: boolean;
  readonly mergeTriggerKind?: LoopMergeTriggerKind | null;
  readonly mergedPrSummary?: string;
  readonly skipDeployVerification?: boolean;
  readonly sshDeploy?: SshDeployConfigDto | null;
  readonly loadParentAdvanceContext?: (
    issueNumber: IssueNumber,
  ) => Promise<AdvanceParentProjectContextDto | null>;
  readonly loadCrossRepoParentTarget?: (
    issueNumber: IssueNumber,
  ) => Promise<CrossRepoParentTargetDto | null>;
  /** 書き込み直前に対象 Issue の最新状態を再読込する。 */
  readonly loadLatestIssue?: (
    issueNumber: IssueNumber,
  ) => Promise<IssueContextDto>;
  readonly runUrl?: string;
  readonly cwd?: string;
};
export interface IDeployAndDiscoverHandler {
  handle(
    context: DeployAndDiscoverContextDto,
  ): Promise<LogicResult<DeployAndDiscoverResultDto>>;
}
