import type {
  BodyVo,
  IssueNumber,
  ProjectIntegrationActionVo,
  TextVo,
  TitleVo,
} from "../vo/index.ts";

/** 親 Project 統合 PR の進行判定結果。 */
export interface ProjectIntegrationActionDto {
  readonly action: ProjectIntegrationActionVo;
  readonly reason: TextVo;
}

/** 親 Issue 本文から抽出した分割単位。 */
export interface ParentSplitUnitDto {
  /** 同名の単位を出現順で区別するキー */
  readonly key: TextVo;
  readonly title: TitleVo;
  readonly body: BodyVo;
}

/** 親本文の管理ブロックに記録する、分割単位キーと子 Issue の対応。 */
export interface ParentSplitRecordDto {
  readonly key: TextVo;
  readonly issueNumber: IssueNumber;
}

/** 子 Issue が判明している分割単位。 */
export interface ParentSplitMatchDto {
  readonly unit: ParentSplitUnitDto;
  readonly issueNumber: IssueNumber;
}

/** 親分割の作成計画。 */
export interface ParentSplitPlanDto {
  readonly toCreate: readonly ParentSplitUnitDto[];
  /** 記録はあるが Sub-issue として未リンクの単位 */
  readonly toLink: readonly ParentSplitMatchDto[];
  readonly skipped: readonly ParentSplitMatchDto[];
}
