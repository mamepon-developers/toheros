import type {
  AutoMergeGate3ResultDto,
  ClientPullRequestFileDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { PromoteReleaseContextDto } from "./IPromoteReleaseHandler.ts";

export type AutoMergeGate3ContextDto = PromoteReleaseContextDto & {
  readonly changedFiles: number;
  readonly changedLines: number;
  readonly changedFileStats?: readonly ClientPullRequestFileDto[];
  readonly protectedPathChanged: boolean;
  readonly ciSucceeded: boolean;
  readonly ciPending?: boolean;
  readonly isCiCompletionTrigger?: boolean;
  readonly unresolvedReviewComments: number;
  readonly isParentProjectPr: boolean;
  readonly isProjectChildPr: boolean;
};
export interface IAutoMergeGate3Handler {
  handle(
    context: AutoMergeGate3ContextDto,
  ): Promise<LogicResult<AutoMergeGate3ResultDto>>;
}
