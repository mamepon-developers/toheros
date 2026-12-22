import type {
  BodyVo,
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
