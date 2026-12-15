import type {
  MergeEligibleOptionsDto,
  PatchArtifactDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { PromoteReleaseContextDto } from "./IPromoteReleaseHandler.ts";
import type { AnyPromoteContext } from "./IPromoteReleaseSupport.ts";

/** finishPrepared が prepare 後に呼び出す think / apply 段階。 */
export type PromoteReleaseFinishStages = {
  readonly think: (
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ) => Promise<LogicResult<PatchArtifactDto | null>>;
  readonly apply: (
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ) => Promise<LogicResult<PromoteReleaseResultDto>>;
};

/** PromoteReleaseHandler の prepare 段階。 */
export interface IPromoteReleasePrepareHandler {
  /** 昇格判定・rebase 試行と競合判定（外部書き込みは一切しない）。 */
  prepare(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>>;
  prepareEligible(
    ctx: PromoteReleaseContextDto,
    opts?: MergeEligibleOptionsDto,
    readOnly?: boolean,
  ): Promise<LogicResult<PromoteReleasePrepareDto>>;
  finishPrepared(
    ctx: PromoteReleaseContextDto,
    prep: LogicResult<PromoteReleasePrepareDto>,
    stages: PromoteReleaseFinishStages,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
}
