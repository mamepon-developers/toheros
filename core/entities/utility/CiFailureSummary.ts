export const CI_FAILURE_PER_RUN_MAX_CHARS = 4_000;
export const CI_FAILURE_TOTAL_MAX_CHARS = 12_000;
export const CI_FAILURE_TRUNCATION_MARKER = "\n...(truncated)...\n";

export const TOHEROS_WORKFLOW_PATHS: readonly string[] = [
  ".github/workflows/approve-release.yml",
  ".github/workflows/auto-merge-gate3.yml",
  ".github/workflows/deploy-and-loop.yml",
  ".github/workflows/implementer.yml",
  ".github/workflows/kanban-sync.yml",
  ".github/workflows/project-decomposer.yml",
  ".github/workflows/review-gate.yml",
  ".github/workflows/revise-pr.yml",
  ".github/workflows/spec-writer.yml",
  ".github/workflows/translate-readme.yml",
];

export const TOHEROS_WORKFLOW_NAMES: readonly string[] = [
  "Human Approve to Release",
  "Gate 3 Auto Merge",
  "Release Deploy, Verify & Autonomous Loop",
  "AI Implementer (Ready -> InProgress -> InReview)",
  "Kanban Label Sync (Label / Close -> Board)",
  "AI Project Decomposer (Project + AI -> Sub-issues)",
  "AI Review Gate (InReview / Wait)",
  "AI PR Reviser (Request Changes -> InProgress -> InReview)",
  "AI Spec Writer (Backlog)",
  "Translate README (README.md -> README.en.md)",
];

const TOHEROS_WORKFLOW_SLUG_GROUP =
  "(?:approve-release|auto-merge-gate3|deploy-and-loop|implementer|kanban-sync|project-decomposer|review-gate|revise-pr|spec-writer|translate-readme)";

const TOHEROS_PATH_RE = new RegExp(
  `^(?:[^/]+/[^/]+/)?\\.github/workflows/(?:reusable-)?${TOHEROS_WORKFLOW_SLUG_GROUP}\\.yml(?:@.*)?$`,
  "i",
);

const TOHEROS_REFERENCED_RE = new RegExp(
  `\\.github/workflows/reusable-${TOHEROS_WORKFLOW_SLUG_GROUP}\\.yml(?:@|$)`,
  "i",
);

const TOHEROS_CALLER_JOB_RE = new RegExp(
  `^call-${TOHEROS_WORKFLOW_SLUG_GROUP}(?:\\s*/|$)`,
  "i",
);

const TOHEROS_NAME_PREFIX_RE =
  /^(?:Reusable\s*-\s*|toheros\/|AI Review Gate\b|AI PR Reviser\b|Gate 3 Auto Merge\b|Human Approve to Release\b|AI Implementer\b|AI Spec Writer\b|AI Project Decomposer\b|Kanban Label Sync\b|Release Deploy, Verify & Autonomous Loop\b|Translate README\b)/i;

const TOHEROS_EXACT_NAMES_LOWER = new Set(
  TOHEROS_WORKFLOW_NAMES.map((n) => n.toLowerCase()),
);

/** 完了した Check Run / Workflow Run の conclusion が修正対象の失敗を表すか（cancelled / skipped / neutral / success は除外）。 */
export function isFailedCiConclusion(conclusion?: string | null): boolean {
  const norm = String(conclusion ?? "")
    .trim()
    .toLowerCase();
  return (
    norm === "failure" ||
    norm === "timed_out" ||
    norm === "startup_failure" ||
    norm === "action_required"
  );
}

/** 失敗した Check Run / Workflow Run が Toheros 自身のワークフロー・Check Run であるかを判定する。 */
export function isToherosOwnWorkflow(input: {
  readonly name?: string | null;
  readonly path?: string | null;
  readonly referencedWorkflowPaths?: readonly string[];
}): boolean {
  const name = String(input.name ?? "").trim();
  if (name) {
    if (TOHEROS_EXACT_NAMES_LOWER.has(name.toLowerCase())) return true;
    if (TOHEROS_NAME_PREFIX_RE.test(name)) return true;
    if (TOHEROS_CALLER_JOB_RE.test(name)) return true;
  }
  const path = String(input.path ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
  if (path && TOHEROS_PATH_RE.test(path)) return true;
  for (const ref of input.referencedWorkflowPaths ?? []) {
    const clean = String(ref ?? "")
      .trim()
      .replace(/\\/g, "/");
    if (clean && TOHEROS_REFERENCED_RE.test(clean)) return true;
  }
  return false;
}

/** ANSI エスケープシーケンス・制御文字・行頭タイムスタンプを除去する。 */
export function stripCiLogNoise(raw: string): string {
  return (
    String(raw ?? "")
      .replace(/\r\n?/g, "\n")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ANSI CSI sequence removal from CI logs
      .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
      // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL/control-character removal preserving LF and TAB
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .replace(/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z /gm, "")
  );
}

/** CI ログや Check Run 要約に含まれるトークン・秘密鍵・認証ヘッダ・機微環境変数の値をマスクする。 */
export function maskCiSecrets(raw: string): string {
  return String(raw ?? "")
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
      "[REDACTED_PRIVATE_KEY]",
    )
    .replace(
      /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
      "[REDACTED]",
    )
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
      "[REDACTED]",
    )
    .replace(
      /\bsk-(?:ant-[A-Za-z0-9_-]{12,}|(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,})\b/g,
      "[REDACTED]",
    )
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, "[REDACTED]")
    .replace(/\bnpm_[A-Za-z0-9]{16,}\b/g, "[REDACTED]")
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED]")
    .replace(/(https?:\/\/[^/\s:@]+:)([^@\s/]+)(@)/gi, "$1[REDACTED]$3")
    .replace(
      /(\bAuthorization\s*[:=]\s*(?:Bearer|token|Basic)\s+)([^\s"'`,;}\]]+)/gi,
      "$1[REDACTED]",
    )
    .replace(/(\bBearer\s+)([A-Za-z0-9._~+/=-]{16,})/g, "$1[REDACTED]")
    .replace(
      /(\b(?:[A-Za-z0-9_]*?(?:TOKEN|SECRET|PASSWORD|PASSWD|PRIVATE_KEY|API_KEY|ACCESS_KEY|CLIENT_SECRET|CREDENTIALS)|PROJECT_PAT)\b\s*[:=]\s*["']?)(?!\[REDACTED)([^\s"'`,;}\]]+)(["']?)/gi,
      "$1[REDACTED]$3",
    );
}

export type TruncatedCiFailureText = {
  readonly text: string;
  readonly truncated: boolean;
};

/** 文字列が上限 `maxChars` を超える場合に先頭 30% + 省略マーカー + 末尾 70% で厳密に `maxChars` 以下へ切り詰める。 */
export function truncateCiFailureText(
  raw: string,
  maxChars: number = CI_FAILURE_PER_RUN_MAX_CHARS,
): TruncatedCiFailureText {
  const limit = Math.max(0, Math.trunc(maxChars));
  if (limit === 0) return { text: "", truncated: raw.length > 0 };
  if (raw.length <= limit) return { text: raw, truncated: false };
  const marker = CI_FAILURE_TRUNCATION_MARKER;
  if (limit <= marker.length) {
    return { text: raw.slice(-limit), truncated: true };
  }
  const budget = limit - marker.length,
    headLen = Math.floor(budget * 0.3),
    tailLen = budget - headLen;
  return {
    text: `${raw.slice(0, headLen)}${marker}${raw.slice(raw.length - tailLen)}`,
    truncated: true,
  };
}

/** ノイズ除去 → 秘密情報マスク → 長さ上限切り詰めの順で CI 失敗ログを無害化する（マスクを先に行い境界跨ぎ漏洩を防ぐ）。 */
export function sanitizeCiFailureText(
  raw: string,
  maxChars: number = CI_FAILURE_PER_RUN_MAX_CHARS,
): TruncatedCiFailureText {
  const masked = maskCiSecrets(stripCiLogNoise(raw)).trim();
  return truncateCiFailureText(masked, maxChars);
}

/** 内部の連続バッククォート数を上回るコードフェンスで包み、プロンプト内の Markdown 構造破壊を防ぐ。 */
export function wrapCiFailureCodeFence(text: string, info = "text"): string {
  const longestRun = Math.max(
    0,
    ...(text.match(/`+/g) ?? []).map((r) => r.length),
  );
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}${info}\n${text}\n${fence}`;
}
