import type { BoardConfigDto } from "../../../core/entities/dto/index.ts";

/**
 * Projects v2 ボード（owner または projectNumber）が設定されている場合のみ
 * `syncIssueLabels` へ `board` オプションを渡す（案 B: Handler 内インプロセス同期）。
 */
export function configuredBoardOption(
  board?: BoardConfigDto | null,
): { readonly board: BoardConfigDto } | Record<string, never> {
  if (
    board &&
    (board.projectNumber !== null || board.owner.getValue().trim() !== "")
  ) {
    return { board };
  }
  return {};
}
