import { inject, injectable } from "inversify";
import type { SyncKanbanResultDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import type { IssueNumber } from "../../../core/entities/vo/index.ts";
import { FlagVo } from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type {
  ISyncKanbanHandler,
  SyncKanbanContextDto,
} from "../interfaces/ISyncKanbanHandler.ts";

@injectable()
export class SyncKanbanHandler implements ISyncKanbanHandler {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
  ) {}

  async handle(
    ctx: SyncKanbanContextDto,
  ): Promise<LogicResult<SyncKanbanResultDto>> {
    // 書き込み直前に最新状態を再読込し、最新ラベルへ収束させる（取得失敗時は起動時点の状態）。
    const latest = ctx.loadLatestIssue
      ? await ctx.loadLatestIssue().catch(() => ctx.issue)
      : ctx.issue;
    const intent = this.kanbanLogic.resolveKanbanSyncIntent({
      eventAction: ctx.eventAction,
      triggerLabel: ctx.triggerLabel,
      currentLabels: latest.labels,
      issueEvents: ctx.issueEvents,
      hasParent: ctx.hasParent,
      subIssueCount: ctx.subIssueCount,
      parentInDifferentRepository:
        latest.parentInDifferentRepository?.getValue() ??
        ctx.issue.parentInDifferentRepository?.getValue() ??
        false,
    });
    if (!intent.shouldSync)
      return ok(ErrorCode.Success, {
        synced: new FlagVo(false),
        status: null,
        advancedParent: new FlagVo(false),
      });

    const parentTriggerStatus =
      this.stateTransition.resolveTargetStatus("approve-release");
    await this.kanbanPresenter.syncIssueKanban({
      repository: ctx.issue.repository,
      issueNumber: ctx.issue.issueNumber,
      board: ctx.config.board,
      status: intent.status,
      impact: intent.impact,
      severity: intent.severity,
    });

    // 親統合はインプロセスで行わず、親 Issue 番号のみを返す（advance-parent ステージが担う）。
    let parentIssueNumber: IssueNumber | null = null;
    if (intent.status?.equals(parentTriggerStatus)) {
      const parentCtx =
        ctx.parentAdvanceContext ??
        (ctx.loadParentAdvanceContext
          ? await ctx.loadParentAdvanceContext()
          : null);
      parentIssueNumber = parentCtx?.hierarchy?.parent.issueNumber ?? null;
    }
    return ok(ErrorCode.Success, {
      synced: new FlagVo(true),
      status: intent.status,
      advancedParent: new FlagVo(false),
      parentIssueNumber,
    });
  }
}
