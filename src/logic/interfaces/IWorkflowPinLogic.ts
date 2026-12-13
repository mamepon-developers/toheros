import type { WorkflowPinDto } from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface IWorkflowPinLogic {
  /** ワークフロー YAML から `uses: ...@<40桁SHA> # vX.Y.Z` を抽出する（リモート `uses` のみ）。 */
  extractPins(yaml: string): LogicResult<readonly WorkflowPinDto[]>;
  /**
   * `repo` を指す `uses` を全て検証し、コメントのタグ→コミット SHA マップと一致することを確認する。
   * 対象の `uses` が 1 件もない場合は失敗とする。
   */
  verifyPins(
    yaml: string,
    repo: string,
    tagToCommitSha: ReadonlyMap<string, string>,
  ): LogicResult<readonly WorkflowPinDto[]>;
}
