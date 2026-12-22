import type {
  PromoteReleaseLatestStateDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
  PromoteReleaseStageContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  GitAuthorVo,
  IssueNumber,
  KanbanStatus,
} from "../../../core/entities/vo/index.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { PromoteReleaseContextDto } from "./IPromoteReleaseHandler.ts";

export type AnyPromoteContext =
  | PromoteReleaseContextDto
  | PromoteReleaseStageContextDto;

/** Wait 退避を実行する関数（PromoteReleaseHandler.escalateWait）。 */
export type PromoteEscalateWaitFn = (
  ctx: AnyPromoteContext,
  reason: string,
) => Promise<LogicResult<PromoteReleaseResultDto>>;

/** PromoteReleaseHandler の prepare / think / apply で共有する状態判定・結果組み立てヘルパー。 */
export interface IPromoteReleaseSupport {
  targetStatus(
    from?: KanbanStatus | null,
    isProjectIntegration?: boolean,
  ): ReturnType<IStateTransitionLogic["resolveTargetStatus"]>;
  failureStatus(): ReturnType<IStateTransitionLogic["resolveFailureStatus"]>;
  /** 親 Project 統合 PR（`branches.projectBase` -> ベースブランチ）か判定する。 */
  isProjectIntegrationPr(ctx: AnyPromoteContext): boolean;
  /** 既に人間が手動マージした非デフォルトブランチ向け PR（単体->tag / 子->projectBase / 親統合->tag）か判定する。 */
  isMergedNonDefaultBranchPr?(
    ctx: AnyPromoteContext,
    latest?: PromoteReleaseLatestStateDto | null,
  ): boolean;
  /** 既に人間が手動マージした親 Project 統合 PR（feature/base-issue-* -> feature/tag-<x.y.z>）か判定する。 */
  isMergedProjectIntegrationOnTag(
    ctx: AnyPromoteContext,
    latest?: PromoteReleaseLatestStateDto | null,
  ): boolean;
  unwrap(r: LogicResult<PromoteReleaseResultDto>): PromoteReleaseResultDto;
  commitAuthorOf(ctx: AnyPromoteContext): GitAuthorVo;
  abortRebase(ctx: AnyPromoteContext): void;
  withDirectError(prepared: PromoteReleasePrepareDto, msg: string): string;
  failWithWait(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    err: unknown,
    escalateWait: PromoteEscalateWaitFn,
  ): Promise<LogicResult<never>>;
  terminal(
    result: PromoteReleaseResultDto,
    extra?: Partial<PromoteReleasePrepareDto>,
  ): LogicResult<PromoteReleasePrepareDto>;
  /** readOnly 時は Wait 書き込みを行わず escalated_wait + 理由を返す（書き込みは apply が担う）。 */
  hold(
    ctx: AnyPromoteContext,
    reason: string,
    readOnly: boolean,
    escalateWait: PromoteEscalateWaitFn,
    extra?: Partial<PromoteReleasePrepareDto>,
  ): Promise<LogicResult<PromoteReleasePrepareDto>>;
  keysOf(ctx: AnyPromoteContext): {
    readonly lockKey: ReturnType<IStateTransitionLogic["resolveLockKey"]>;
    readonly parentIssueNumber: IssueNumber | null;
  };
}
