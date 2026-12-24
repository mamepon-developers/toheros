import { inject, injectable } from "inversify";
import {
  DEFAULT_AI_LABEL,
  LABEL_STATUS_SYNC,
} from "../../../core/entities/constants/index.ts";
import type {
  ParentSplitPlanDto,
  ParentSplitRecordDto,
  ParentSplitUnitDto,
} from "../../../core/entities/dto/index.ts";
import {
  type BodyVo,
  KanbanStatus,
  LabelName,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  IParentSplitLogic,
  ProjectDecompositionEligibilityDto,
} from "../interfaces/IParentSplitLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";
import { parseParentSplitUnits } from "./ParentSplitParsing.ts";
import {
  planParentSplit,
  readParentSplitRecords,
  writeParentSplitRecords,
} from "./ParentSplitPlanning.ts";

const DEFAULT_AI_LABEL_VO = new LabelName(DEFAULT_AI_LABEL);
const LABEL_STATUS_SYNC_VO = new LabelName(LABEL_STATUS_SYNC);

@injectable()
export class ParentSplitLogic implements IParentSplitLogic {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
  ) {}
  parseParentSplitUnits(
    body: BodyVo | null | undefined,
  ): readonly ParentSplitUnitDto[] {
    return parseParentSplitUnits(body);
  }
  evaluateParentSplitEligibility({
    issueState,
    currentLabels,
    issueEvents = [],
    triggerLabel,
    aiLabel = DEFAULT_AI_LABEL_VO,
    hasParent = false,
    parentInDifferentRepository = false,
  }: Parameters<
    IParentSplitLogic["evaluateParentSplitEligibility"]
  >[0]): ProjectDecompositionEligibilityDto {
    const reject = (reason: string): ProjectDecompositionEligibilityDto => ({
      eligible: false,
      skipWithoutEscalation: true,
      reason,
    });
    if (issueState.getValue().trim().toLowerCase() !== "open")
      return reject("Issue is not open.");
    if (!this.riskLogic.hasLabel(currentLabels, aiLabel))
      return reject("Missing AI label.");
    if (this.riskLogic.hasLabel(currentLabels, LABEL_STATUS_SYNC_VO))
      return reject("Sync parent issue cannot be split.");
    if (
      !this.kanbanLogic
        .resolveLatestStatus(currentLabels, issueEvents, triggerLabel)
        ?.equals(KanbanStatus.ProjectGroup)
    )
      return reject("Latest Kanban status is not ProjectGroup.");
    if (hasParent && !parentInDifferentRepository)
      return reject("Child sub-issue cannot be split as a parent Project.");
    return {
      eligible: true,
      skipWithoutEscalation: false,
      reason: "Eligible for parent split.",
    };
  }
  planParentSplit(
    input: Parameters<IParentSplitLogic["planParentSplit"]>[0],
  ): ParentSplitPlanDto {
    return planParentSplit(input);
  }
  readParentSplitRecords(
    body: BodyVo | null | undefined,
  ): readonly ParentSplitRecordDto[] {
    return readParentSplitRecords(body);
  }
  writeParentSplitRecords(
    body: BodyVo | null | undefined,
    records: readonly ParentSplitRecordDto[],
  ): BodyVo {
    return writeParentSplitRecords(body, records);
  }
}
