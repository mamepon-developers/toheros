import type { ProjectIntegrationActionVo, TextVo } from "../vo/index.ts";

/** 親 Project 統合 PR の進行判定結果。 */
export interface ProjectIntegrationActionDto {
  readonly action: ProjectIntegrationActionVo;
  readonly reason: TextVo;
}
