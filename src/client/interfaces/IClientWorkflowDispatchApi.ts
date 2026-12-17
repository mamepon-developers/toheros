import type { CrossRepoDispatchTargetDto } from "../../../core/entities/dto/index.ts";
import type { BranchName, TextVo } from "../../../core/entities/vo/index.ts";

export interface IClientWorkflowDispatchApi {
  dispatchParentAdvance(
    target: CrossRepoDispatchTargetDto,
  ): Promise<BranchName>;
  listInstallationRepositories(): Promise<readonly TextVo[]>;
}
