import type {
  AdvanceParentProjectContextDto,
  CrossRepoParentTargetDto,
  DeployAndDiscoverResultDto,
  IssueContextDto,
  ParentDiscoveryStateDto,
  ReleaseTargetInputDto,
  SshDeployConfigDto,
  ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  IssueNumber,
  RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { LoopMergeTriggerKind } from "../../logic/interfaces/IReleasePromotionLogic.ts";

export type DeployAndDiscoverContextDto = {
  readonly repository: RepositorySlug;
  readonly config: ToherosConfigDto;
  readonly discoverOnly?: boolean;
  readonly releaseTargets: readonly ReleaseTargetInputDto[];
  readonly openAiBacklogCount: number;
  readonly recentIssueTitles: readonly string[];
  readonly mergeTriggerMatched?: boolean;
  readonly mergeTriggerKind?: LoopMergeTriggerKind | null;
  readonly mergedPrSummary?: string;
  readonly skipDeployVerification?: boolean;
  readonly sshDeploy?: SshDeployConfigDto | null;
  readonly loadParentAdvanceContext:
    | ((
        issueNumber: IssueNumber,
      ) => Promise<AdvanceParentProjectContextDto | null>)
    | null;
  readonly loadCrossRepoParentTarget:
    | ((issueNumber: IssueNumber) => Promise<CrossRepoParentTargetDto | null>)
    | null;
  /** 書き込み直前に対象 Issue の最新状態を再読込する。 */
  readonly loadLatestIssue:
    | ((issueNumber: IssueNumber) => Promise<IssueContextDto>)
    | null;
  /** 起票先が親リポジトリの場合に、親の設定を読み込む（読めない場合は `null`）。 */
  readonly loadParentConfig: (() => Promise<ToherosConfigDto | null>) | null;
  /** 起票先が親リポジトリの場合に、親の open な Issue の状態を読み込む。 */
  readonly loadParentDiscoveryState:
    | (() => Promise<ParentDiscoveryStateDto>)
    | null;
  /** Job Summary の出力先。 */
  readonly stepSummaryFilePath?: TextVo | null;
  readonly runUrl?: string;
  readonly cwd?: string;
};
export interface IDeployAndDiscoverHandler {
  handle(
    context: DeployAndDiscoverContextDto,
  ): Promise<LogicResult<DeployAndDiscoverResultDto>>;
}
