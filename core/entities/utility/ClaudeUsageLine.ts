import type {
  ClaudeUsageContextDto,
  ClaudeUsageRecordDto,
} from "../dto/index.ts";
import {
  CountVo,
  IssueNumber,
  PullRequestNumber,
  TextVo,
  UsdCostVo,
} from "../vo/index.ts";

const PREFIX = "[claude-usage]";

export interface ClaudeUsageLineInput {
  readonly label: string;
  /** 結果エンベロープ由来の数値項目（欠落・非有限値は省略される）。キーは既存行のキー名。 */
  readonly metrics?: Readonly<Record<string, unknown>>;
  readonly model?: string;
  readonly effort?: string;
  readonly context?: ClaudeUsageContextDto;
}

const METRIC_KEYS = [
  "total_cost_usd",
  "num_turns",
  "duration_ms",
  "input_tokens",
  "output_tokens",
  "cache_creation_input_tokens",
  "cache_read_input_tokens",
] as const;

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/** `[claude-usage]` 1 行を組み立てる。新規項目（stage/model/effort/issue/parent_issue/pr）は存在するもののみ末尾側に追加する。 */
export function formatClaudeUsageLine(input: ClaudeUsageLineInput): string {
  const parts: string[] = [`prompt=${input.label}`];
  for (const key of METRIC_KEYS) {
    const v = input.metrics?.[key];
    if (isFiniteNumber(v)) parts.push(`${key}=${v}`);
  }
  const ctx = input.context;
  const stage = ctx?.stage?.getValue();
  if (stage) parts.push(`stage=${stage}`);
  if (input.model) parts.push(`model=${input.model}`);
  if (input.effort) parts.push(`effort=${input.effort}`);
  if (ctx?.issueNumber) parts.push(`issue=${ctx.issueNumber.getValue()}`);
  if (ctx?.parentIssueNumber)
    parts.push(`parent_issue=${ctx.parentIssueNumber.getValue()}`);
  if (ctx?.pullRequestNumber)
    parts.push(`pr=${ctx.pullRequestNumber.getValue()}`);
  return `${PREFIX} ${parts.join(" ")}`;
}

/** 新旧どちらの `[claude-usage]` 行もパースする。不正行・空行は null（例外を投げない）。 */
export function parseClaudeUsageLine(
  line: string,
): ClaudeUsageRecordDto | null {
  try {
    const idx = line.indexOf(PREFIX);
    if (idx < 0) return null;
    const rest = line.slice(idx + PREFIX.length);
    const kv = new Map<string, string>();
    for (const token of rest.split(/\s+/)) {
      if (!token) continue;
      const eq = token.indexOf("=");
      if (eq <= 0) continue;
      kv.set(token.slice(0, eq), token.slice(eq + 1));
    }
    const prompt = kv.get("prompt");
    if (!prompt) return null;

    const num = (key: string): number | undefined => {
      const raw = kv.get(key);
      if (raw === undefined || raw === "") return undefined;
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    };
    const count = (key: string): CountVo | undefined => {
      const n = num(key);
      if (n === undefined) return undefined;
      const vo = new CountVo(n);
      return vo.isValid() ? vo : undefined;
    };
    const cost = (): UsdCostVo | undefined => {
      const n = num("total_cost_usd");
      if (n === undefined) return undefined;
      const vo = new UsdCostVo(n);
      return vo.isValid() ? vo : undefined;
    };
    const issue = (key: string): IssueNumber | undefined => {
      const n = num(key);
      if (n === undefined) return undefined;
      const vo = new IssueNumber(n);
      return vo.isValid() ? vo : undefined;
    };
    const pr = (): PullRequestNumber | undefined => {
      const n = num("pr");
      if (n === undefined) return undefined;
      const vo = new PullRequestNumber(n);
      return vo.isValid() ? vo : undefined;
    };
    const text = (key: string): TextVo | undefined => {
      const raw = kv.get(key);
      return raw ? new TextVo(raw) : undefined;
    };

    return {
      prompt: new TextVo(prompt),
      totalCostUsd: cost(),
      numTurns: count("num_turns"),
      durationMs: count("duration_ms"),
      inputTokens: count("input_tokens"),
      outputTokens: count("output_tokens"),
      cacheCreationInputTokens: count("cache_creation_input_tokens"),
      cacheReadInputTokens: count("cache_read_input_tokens"),
      stage: text("stage"),
      model: text("model"),
      effort: text("effort"),
      issueNumber: issue("issue"),
      parentIssueNumber: issue("parent_issue"),
      pullRequestNumber: pr(),
    };
  } catch {
    return null;
  }
}
