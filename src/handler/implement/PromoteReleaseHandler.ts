import { inject, injectable, optional } from "inversify";
import type {
  MergeEligibleOptionsDto,
  PatchArtifactDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
} from "../../../core/entities/errors/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IPromoteReleaseApplyHandler } from "../interfaces/IPromoteReleaseApplyHandler.ts";
import type {
  IPromoteReleaseHandler,
  PromoteReleaseContextDto,
} from "../interfaces/IPromoteReleaseHandler.ts";
import type { IPromoteReleasePrepareHandler } from "../interfaces/IPromoteReleasePrepareHandler.ts";
import type { AnyPromoteContext } from "../interfaces/IPromoteReleaseSupport.ts";
import type { IPromoteReleaseThinkHandler } from "../interfaces/IPromoteReleaseThinkHandler.ts";

/** PromoteRelease ステージの委譲ファサード（prepare / think / apply）。 */
@injectable()
export class PromoteReleaseHandler implements IPromoteReleaseHandler {
  constructor(
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.PromoteReleasePrepareHandler)
    private readonly prepareHandler: IPromoteReleasePrepareHandler,
    @inject(DI_TYPES.PromoteReleaseThinkHandler)
    private readonly thinkHandler: IPromoteReleaseThinkHandler,
    @inject(DI_TYPES.PromoteReleaseApplyHandler)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    private readonly applyHandler: IPromoteReleaseApplyHandler | undefined,
  ) {}

  async prepare(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    this.stateTransition.getRulesForStage("approve-release");
    return this.prepareHandler.prepare(ctx);
  }

  /**
   * 昇格可否判定済みの PR をマージして Release へ進める（人間 Approve 経路と Gate 3 自動マージで共有）。
   */
  async mergeEligible(
    ctx: PromoteReleaseContextDto,
    opts: MergeEligibleOptionsDto = {},
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    if (!this.applyHandler)
      return fail(
        ErrorCode.InternalError,
        "IPromoteReleaseApplyHandler is not bound in this container.",
      );
    return this.prepareHandler.finishPrepared(
      ctx,
      await this.prepareHandler.prepareEligible(ctx, opts),
      {
        think: (c, prepared) => this.think(c, prepared),
        apply: (c, prepared, patch) => this.apply(c, prepared, patch),
      },
    );
  }

  /** 競合ファイルの解消のみ Claude で行いパッチ化する（think 段階は PromoteReleaseThinkHandler へ委譲）。 */
  async think(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>> {
    return this.thinkHandler.think(ctx, prepared);
  }

  /** 検証（パッチ適用検証・品質ゲート・guardrails）に通った場合のみ push / merge する（apply 段階は PromoteReleaseApplyHandler へ委譲）。 */
  async apply(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    if (!this.applyHandler)
      return fail(
        ErrorCode.InternalError,
        "IPromoteReleaseApplyHandler is not bound in this container.",
      );
    return this.applyHandler.apply(ctx, prepared, patch);
  }

  async failThink(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    if (!this.applyHandler)
      return fail(
        ErrorCode.InternalError,
        "IPromoteReleaseApplyHandler is not bound in this container.",
      );
    return this.applyHandler.failThink(ctx, prepared, reason);
  }
}
