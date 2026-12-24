import type {
  ClientIssueEventDto,
  IssueContextDto,
  ParentSplitPlanDto,
  ParentSplitRecordDto,
  ParentSplitUnitDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BodyVo,
  ItemStateVo,
  LabelName,
  RepositorySlug,
} from "../../../core/entities/vo/index.ts";
import type { ProjectDecompositionEligibilityDto } from "./IDecompositionLogic.ts";

export type { ProjectDecompositionEligibilityDto };

export interface IParentSplitLogic {
  parseParentSplitUnits(
    body: BodyVo | null | undefined,
  ): readonly ParentSplitUnitDto[];
  /** 親分割の実行可否。既存の Sub-issue の有無は判定に使わない。 */
  evaluateParentSplitEligibility(input: {
    readonly issueState: ItemStateVo;
    readonly currentLabels: readonly LabelName[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly triggerLabel?: LabelName | null;
    readonly aiLabel?: LabelName;
    readonly hasParent?: boolean;
    readonly parentInDifferentRepository?: boolean;
  }): ProjectDecompositionEligibilityDto;
  /** 分割単位を「作成する」「リンクだけ行う」「スキップする」に振り分ける。 */
  planParentSplit(input: {
    readonly units: readonly ParentSplitUnitDto[];
    readonly parentRepository: RepositorySlug;
    readonly parentBody?: BodyVo | null;
    readonly existingSubIssues?: readonly Pick<
      IssueContextDto,
      "repository" | "issueNumber" | "title"
    >[];
  }): ParentSplitPlanDto;
  readParentSplitRecords(
    body: BodyVo | null | undefined,
  ): readonly ParentSplitRecordDto[];
  /** 既存の記録とマージして管理ブロックを書き込む（ブロック外の本文は変えない）。 */
  writeParentSplitRecords(
    body: BodyVo | null | undefined,
    records: readonly ParentSplitRecordDto[],
  ): BodyVo;
}
