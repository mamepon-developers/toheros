import type { CrossRepoDispatchTargetDto } from "../../../core/entities/dto/index.ts";
import type { BranchName, TextVo } from "../../../core/entities/vo/index.ts";

export interface ICrossRepoDispatchPresenter {
  dispatchParentAdvance(
    targets: readonly CrossRepoDispatchTargetDto[],
  ): Promise<readonly BranchName[]>;
  listInstallationRepositories(): Promise<readonly TextVo[]>;
}
