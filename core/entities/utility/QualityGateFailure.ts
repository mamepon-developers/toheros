export const QUALITY_GATE_DETAIL_MAX_CHARS = 3000;

export type QualityGateFailureDetail = {
  readonly block: string;
  readonly truncated: boolean;
};

/** 品質ゲート失敗の内容を末尾優先で切り詰め、コードフェンスを壊さないブロックに整形する。 */
export function formatQualityGateFailure(
  err: unknown,
  maxChars: number = QUALITY_GATE_DETAIL_MAX_CHARS,
): QualityGateFailureDetail {
  const raw = err instanceof Error ? err.message : String(err);
  const truncated = raw.length > maxChars;
  const text = truncated ? raw.slice(-maxChars) : raw;
  const longestRun = Math.max(
    0,
    ...(text.match(/`+/g) ?? []).map((r) => r.length),
  );
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return { block: `${fence}text\n${text}\n${fence}`, truncated };
}

const PROTECTED_PATH_ERROR_PATTERN =
  /(?:Refusing to push changes to protected paths:|Protected path modified:)/;

/** 例外が保護パス変更の拒否によるものであれば、Wait コメント等へ明示する理由文字列を返す。 */
export function extractProtectedPathFailureReason(err: unknown): string | null {
  const msg = (err instanceof Error ? err.message : String(err)).trim();
  return PROTECTED_PATH_ERROR_PATTERN.test(msg) ? msg : null;
}
