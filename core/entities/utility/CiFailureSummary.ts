export const CI_FAILURE_PER_RUN_MAX_CHARS = 4_000;
export const CI_FAILURE_TOTAL_MAX_CHARS = 12_000;
export const CI_FAILURE_TRUNCATION_MARKER = "\n...(truncated)...\n";

export const TOHEROS_WORKFLOW_PATHS: readonly string[] = [
  ".github/workflows/board-sync.yml",
  ".github/workflows/issue-decompose-project.yml",
  ".github/workflows/issue-implement.yml",
  ".github/workflows/issue-write-spec.yml",
  ".github/workflows/pr-auto-merge.yml",
  ".github/workflows/pr-review.yml",
  ".github/workflows/pr-revise.yml",
  ".github/workflows/release-deploy.yml",
  ".github/workflows/release-promote.yml",
  ".github/workflows/translate-readme.yml",
];

export const LEGACY_TOHEROS_WORKFLOW_PATHS: readonly string[] = [
  ".github/workflows/approve-release.yml",
  ".github/workflows/auto-merge-gate3.yml",
  ".github/workflows/deploy-and-loop.yml",
  ".github/workflows/implementer.yml",
  ".github/workflows/kanban-sync.yml",
  ".github/workflows/parent-project-decomposer.yml",
  ".github/workflows/project-decomposer.yml",
  ".github/workflows/review-gate.yml",
  ".github/workflows/revise-pr.yml",
  ".github/workflows/spec-writer.yml",
];

export const TOHEROS_WORKFLOW_NAMES: readonly string[] = [
  "Human Approve to Release",
  "Gate 3 Auto Merge",
  "Release Deploy, Verify & Autonomous Loop",
  "AI Implementer (Ready -> InProgress -> InReview)",
  "Kanban Label Sync (Label / Close -> Board)",
  "AI Parent Project Decomposer (ProjectGroup + AI -> Sub-issues)",
  "AI Project Decomposer (Project + AI -> Sub-issues)",
  "AI Review Gate (InReview / Wait)",
  "AI PR Reviser (Request Changes -> InProgress -> InReview)",
  "AI Spec Writer (Backlog)",
  "Translate README (README.md -> README.en.md)",
];

const TOHEROS_WORKFLOW_SLUG_GROUP =
  "(?:board-sync|issue-decompose-group|issue-decompose-project|issue-implement|issue-write-spec|pr-auto-merge|pr-review|pr-revise|release-deploy|release-promote|approve-release|auto-merge-gate3|deploy-and-loop|implementer|kanban-sync|parent-project-decomposer|project-decomposer|review-gate|revise-pr|spec-writer|translate-readme)";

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
  /^(?:Reusable\s*-\s*|toheros\/|AI Review Gate\b|AI PR Reviser\b|Gate 3 Auto Merge\b|Human Approve to Release\b|AI Implementer\b|AI Spec Writer\b|AI Parent Project Decomposer\b|AI Project Decomposer\b|Kanban Label Sync\b|Release Deploy, Verify & Autonomous Loop\b|Translate README\b)/i;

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

const POST_JOB_CLEANUP_LINE_RE =
  /^(?:20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z )?(?:##\[(?:section|group)\](?:Starting:\s*)?)?(?:Post job cleanup\.|Post (?:Checkout|Run|Setup|Install|Cache|Build)\b[^\n]*|Cleaning up orphan processes\b[^\n]*)/gim;

const FAILURE_BLOCK_START_RE =
  /^(?:[ \t]*✖ failing tests:[ \t]*$|[ \t]*(?:✖|✕|×)[ \t]+\S|not ok[ \t]+\d+\b|[ \t]*FAIL(?:ED)?\b|[ \t]*●[ \t]+\S|---[ \t]*FAIL:|[^\n]*\berror TS\d+:|[^\n]*\b(?:AssertionError|TypeError|ReferenceError|RangeError|SyntaxError|URIError|AggregateError)\b|[ \t]*Error:[ \t]+\S|##\[error\](?!Process completed with exit code)|::error\b|[ \t]*(?:#|ℹ)[ \t]*fail[ \t]+[1-9]\d*\b)/m;

const FAILING_TESTS_SECTION_RE = /^[ \t]*✖ failing tests:[ \t]*$/m;

/** GitHub Actions のジョブ終了後に付与される `Post Checkout...` / `Post job cleanup.` 等の後処理ログを末尾から除去する。 */
export function stripCiPostJobNoise(raw: string): string {
  const normalized = String(raw ?? "").replace(/\r\n?/g, "\n");
  POST_JOB_CLEANUP_LINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null = POST_JOB_CLEANUP_LINE_RE.exec(normalized);
  while (match !== null) {
    const rest = normalized.slice(match.index + match[0].length);
    if (!FAILURE_BLOCK_START_RE.test(rest)) {
      return normalized.slice(0, match.index).trimEnd();
    }
    match = POST_JOB_CLEANUP_LINE_RE.exec(normalized);
  }
  return normalized;
}

/** ANSI エスケープシーケンス・制御文字・行頭タイムスタンプ・warning/notice ノイズ・Post 後処理ログを除去する。 */
export function stripCiLogNoise(raw: string): string {
  const cleaned = String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ANSI CSI sequence removal from CI logs
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional NUL/control-character removal preserving LF and TAB
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z /gm, "")
    .replace(
      /^[ \t]*(?:::(?:warning|notice)(?:[ \t]+[^\n:]*)?::|##\[(?:warning|notice)\])[^\n]*(?:\n|$)/gim,
      "",
    );
  return stripCiPostJobNoise(cleaned);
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

function extractPriorityFailureFocus(
  searchable: string,
  maxFocusChars: number,
): string | null {
  if (maxFocusChars <= 0 || !FAILURE_BLOCK_START_RE.test(searchable)) {
    return null;
  }
  const sectionMatch = FAILING_TESTS_SECTION_RE.exec(searchable);
  if (sectionMatch) {
    return searchable
      .slice(sectionMatch.index, sectionMatch.index + maxFocusChars)
      .trimEnd();
  }
  const lines = searchable.split("\n"),
    ranges: Array<[number, number]> = [];
  for (let i = 0; i < lines.length; i++) {
    if (FAILURE_BLOCK_START_RE.test(lines[i] ?? "")) {
      const start = Math.max(0, i - 1),
        end = Math.min(lines.length - 1, i + 18),
        prev = ranges.at(-1);
      if (prev && start <= prev[1] + 1) {
        prev[1] = Math.max(prev[1], end);
      } else {
        ranges.push([start, end]);
      }
    }
  }
  if (ranges.length === 0) return null;
  const chunks = ranges.map(([s, e]) => lines.slice(s, e + 1).join("\n")),
    joined = chunks.join("\n...\n").trim();
  if (!joined) return null;
  return joined.length <= maxFocusChars
    ? joined
    : joined.slice(0, maxFocusChars);
}

/**
 * 文字列が上限 `maxChars` を超える場合に厳密に `maxChars` 以下へ切り詰める。
 * 中間の省略領域に `✖ failing tests:` / `not ok` / `AssertionError` 等の失敗詳細ブロックがある場合は優先保持する。
 */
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
    tailLen = budget - headLen,
    omittedMiddle = raw.slice(headLen, raw.length - tailLen);
  if (
    limit >= marker.length * 2 + 60 &&
    FAILURE_BLOCK_START_RE.test(omittedMiddle)
  ) {
    const twoMarkerBudget = limit - marker.length * 2,
      headBudget = Math.max(1, Math.floor(twoMarkerBudget * 0.15)),
      baseTailBudget = Math.max(1, Math.floor(twoMarkerBudget * 0.2)),
      focusBudget = twoMarkerBudget - headBudget - baseTailBudget,
      searchable = raw.slice(headBudget, raw.length - baseTailBudget),
      focus = extractPriorityFailureFocus(searchable, focusBudget);
    if (focus) {
      const extraTail = focusBudget - focus.length,
        finalTailLen = Math.min(
          raw.length - headBudget,
          baseTailBudget + extraTail,
        );
      return {
        text: `${raw.slice(0, headBudget)}${marker}${focus}${marker}${raw.slice(raw.length - finalTailLen)}`,
        truncated: true,
      };
    }
  }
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
