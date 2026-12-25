import type { FlagVo, Nullable, TextVo } from "../vo/index.ts";

/** エージェント設定ファイル（`.claude/**`・`CLAUDE.md`・`.mcp.json`）差分の判定結果。 */
export interface AgentConfigDiffCheckDto {
  /** 対象ファイルの差分が無く、かつ差分判定自体も正常に完了した場合のみ true。 */
  readonly safe: FlagVo;
  /** 検出された対象ファイルパス一覧（重複なし）。 */
  readonly matchedPaths: readonly TextVo[];
  /** base 取得失敗などで差分を判定できなかった場合に true（fail-closed で実行しない）。 */
  readonly inspectionFailed: FlagVo;
  /** 判定失敗時のエラー詳細（正常判定時は null）。 */
  readonly failureDetail: Nullable<TextVo>;
}
