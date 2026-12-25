import type { AgentConfigDiffCheckDto } from "../../../core/entities/dto/index.ts";

export interface IAgentConfigGuardLogic {
  /** `git status` の絞り込みに使うエージェント設定ファイル用 pathspec 一覧を返す。 */
  statusPathspecs(): readonly string[];
  /** 単一のファイルパスがエージェント設定ファイル（`.claude/**`・`CLAUDE.md`・`.mcp.json`、入れ子含む）に該当するか判定する。 */
  isAgentConfigPath(filePath: string): boolean;
  /** ファイルパス一覧からエージェント設定ファイルに該当するパスを重複なしで抽出する。 */
  findAgentConfigPaths(filePaths: readonly string[]): readonly string[];
  /** unified diff / patch テキスト（rename / delete / add を含む）から変更パスを抽出する。 */
  extractDiffPaths(rawDiff: string): readonly string[];
  /** `git diff --numstat` 出力（rename の移動元・移動先を含む）から変更パスを抽出する。 */
  extractNumstatPaths(numstatOutput: string): readonly string[];
  /** 収集された変更候補パス一覧を評価し、ツール実行の可否（`AgentConfigDiffCheckDto`）を返す。 */
  evaluatePaths(candidatePaths: readonly string[]): AgentConfigDiffCheckDto;
  /** base 取得失敗など差分を判定できなかった場合の fail-closed 結果を組み立てる。 */
  buildInspectionFailure(detail: string): AgentConfigDiffCheckDto;
}
