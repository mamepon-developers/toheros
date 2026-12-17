import { inject, injectable } from "inversify";
import type { CrossRepoDispatchTargetDto } from "../../../core/entities/dto/index.ts";
import type { BranchName, TextVo } from "../../../core/entities/vo/index.ts";
import type { IClientWorkflowDispatchApi } from "../../client/interfaces/IClientWorkflowDispatchApi.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { ICrossRepoDispatchPresenter } from "../interfaces/ICrossRepoDispatchPresenter.ts";

@injectable()
export class CrossRepoDispatchPresenter implements ICrossRepoDispatchPresenter {
  constructor(
    @inject(DI_TYPES.ClientWorkflowDispatchApi)
    private readonly dispatchApi: IClientWorkflowDispatchApi,
  ) {}

  async dispatchParentAdvance(
    targets: readonly CrossRepoDispatchTargetDto[],
  ): Promise<readonly BranchName[]> {
    const refs: BranchName[] = [];
    for (const target of targets) {
      refs.push(await this.dispatchApi.dispatchParentAdvance(target));
    }
    return refs;
  }

  listInstallationRepositories(): Promise<readonly TextVo[]> {
    return this.dispatchApi.listInstallationRepositories();
  }
}
