import { inject, injectable, optional } from "inversify";
import type {
  MergeEligibleOptionsDto,
  PatchArtifactDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { IShellExecutor } from "../../../core/entities/utility/index.ts";
import type { TextVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IReleasePromotionLogic } from "../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../../repository/interfaces/IOidcAuthProvider.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IPromoteReleaseApplyHandler } from "../interfaces/IPromoteReleaseApplyHandler.ts";
import type { IPromoteReleaseEffects } from "../interfaces/IPromoteReleaseEffects.ts";
import type {
  IPromoteReleaseHandler,
  PromoteReleaseContextDto,
} from "../interfaces/IPromoteReleaseHandler.ts";
import type { IPromoteReleasePrepareHandler } from "../interfaces/IPromoteReleasePrepareHandler.ts";
import type {
  AnyPromoteContext,
  IPromoteReleaseSupport,
} from "../interfaces/IPromoteReleaseSupport.ts";
import type { IPromoteReleaseThinkHandler } from "../interfaces/IPromoteReleaseThinkHandler.ts";
import { PromoteReleaseApplyHandler } from "./PromoteReleaseApplyHandler.ts";
import { PromoteReleaseEffects } from "./PromoteReleaseEffects.ts";
import { PromoteReleasePrepareHandler } from "./PromoteReleasePrepareHandler.ts";
import { PromoteReleaseSupport } from "./PromoteReleaseSupport.ts";
import { PromoteReleaseThinkHandler } from "./PromoteReleaseThinkHandler.ts";

/** PromoteRelease ステージの委譲ファサード（prepare / think / apply）。 */
@injectable()
export class PromoteReleaseHandler implements IPromoteReleaseHandler {
  private readonly support: IPromoteReleaseSupport;
  private readonly effects: IPromoteReleaseEffects;
  private readonly prepareHandler: IPromoteReleasePrepareHandler;
  private readonly thinkHandler: IPromoteReleaseThinkHandler;
  private readonly applyHandler: IPromoteReleaseApplyHandler;

  constructor(
    @inject(DI_TYPES.ConfigLogic) configLogic: IConfigLogic,
    @inject(DI_TYPES.ReleasePromotionLogic)
    releasePromotionLogic: IReleasePromotionLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.OidcAuthProvider) oidcAuth: IOidcAuthProvider,
    @inject(DI_TYPES.ClaudeRepository) claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter) issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter) prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter) kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ShellExecutor) shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) workspace: IGitWorkspace,
    @inject(DI_TYPES.GitPublisher)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    publisher: IGitPublisher | undefined,
    @inject(DI_TYPES.PatchVerificationLogic)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    patchVerifier: IPatchVerificationLogic | undefined,
    @inject(DI_TYPES.VersionLogic) versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.BranchLogic) branchLogic: IBranchLogic,
    @inject(DI_TYPES.PromoteReleaseSupport)
    @optional()
    support?: IPromoteReleaseSupport,
    @inject(DI_TYPES.PromoteReleaseEffects)
    @optional()
    effects?: IPromoteReleaseEffects,
    @inject(DI_TYPES.PromoteReleasePrepareHandler)
    @optional()
    prepareHandler?: IPromoteReleasePrepareHandler,
    @inject(DI_TYPES.PromoteReleaseThinkHandler)
    @optional()
    thinkHandler?: IPromoteReleaseThinkHandler,
    @inject(DI_TYPES.PromoteReleaseApplyHandler)
    @optional()
    applyHandler?: IPromoteReleaseApplyHandler,
  ) {
    // 未注入（直接 new）の場合は自身の依存から各段階のハンドラーを組み立てる。
    this.support =
      support ?? new PromoteReleaseSupport(shell, stateTransition, branchLogic);
    this.effects =
      effects ??
      new PromoteReleaseEffects(
        releasePromotionLogic,
        issuePresenter,
        prPresenter,
        kanbanPresenter,
        versionLogic,
        this.support,
      );
    this.prepareHandler =
      prepareHandler ??
      new PromoteReleasePrepareHandler(
        releasePromotionLogic,
        oidcAuth,
        prPresenter,
        shell,
        workspace,
        this.support,
        this.effects,
      );
    this.thinkHandler =
      thinkHandler ??
      new PromoteReleaseThinkHandler(
        configLogic,
        releasePromotionLogic,
        claudeRepo,
        issuePresenter,
        shell,
        workspace,
        stateTransition,
        this.support,
        this.effects,
      );
    this.applyHandler =
      applyHandler ??
      new PromoteReleaseApplyHandler(
        releasePromotionLogic,
        diffGuardrailLogic,
        issuePresenter,
        prPresenter,
        shell,
        workspace,
        publisher,
        patchVerifier,
        this.support,
        this.effects,
        this.thinkHandler,
      );
  }

  async prepare(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    return this.prepareHandler.prepare(ctx);
  }

  /**
   * 昇格可否判定済みの PR をマージして Release へ進める（人間 Approve 経路と Gate 3 自動マージで共有）。
   */
  async mergeEligible(
    ctx: PromoteReleaseContextDto,
    opts: MergeEligibleOptionsDto = {},
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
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
    return this.applyHandler.apply(ctx, prepared, patch);
  }

  async failThink(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    return this.applyHandler.failThink(ctx, prepared, reason);
  }
}
