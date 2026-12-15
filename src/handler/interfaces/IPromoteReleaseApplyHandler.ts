import type {
  PatchArtifactDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  CommitSha,
  GitAuthorVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { AnyPromoteContext } from "./IPromoteReleaseSupport.ts";

/** PromoteReleaseApplyHandler が利用する Git 反映ポート（IGitPublisher と構造互換）。 */
export interface PromoteReleasePublisher {
  applyVerified(
    patch: PatchArtifactDto,
    expectedBase: CommitSha,
    options?: {
      readonly cwd?: TextVo | string;
      readonly message?: string;
      readonly author?: GitAuthorVo;
    },
  ): CommitSha;
  push(
    branch: BranchName,
    expectedRemote: CommitSha | null,
    options?: {
      readonly cwd?: TextVo | string;
      readonly expectNewBranch?: boolean;
    },
  ): void;
}

export interface IPromoteReleaseApplyHandler {
  apply(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  failThink(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
}
