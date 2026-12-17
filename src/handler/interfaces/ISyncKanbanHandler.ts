import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  ClientIssueEventDto,
  IssueContextDto,
  SyncKanbanResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface SyncKanbanContextDto {
  readonly issue: IssueContextDto;
  readonly config: AiLoopConfigDto;
  readonly eventAction: string;
  readonly triggerLabel?: string;
  readonly issueEvents?: readonly ClientIssueEventDto[];
  readonly hasParent?: boolean;
  readonly parentInDifferentRepository?: boolean;
  readonly subIssueCount?: number;
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  /** 書き込み直前に最新の Issue を再読込する（無ければ ctx.issue を使用）。 */
  readonly loadLatestIssue?: () => Promise<IssueContextDto>;
  /** Lazily resolves the parent Project context after the Kanban sync (only when reaching Release). */
  readonly loadParentAdvanceContext?: () => Promise<AdvanceParentProjectContextDto | null>;
}

export interface ISyncKanbanHandler {
  handle(
    context: SyncKanbanContextDto,
  ): Promise<LogicResult<SyncKanbanResultDto>>;
}
