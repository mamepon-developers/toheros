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

const isNonNegFinite = (v: unknown): v is number => isFiniteNumber(v) && v >= 0;

const isPlainRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

interface ModelTokenPricingPerMTok {
  readonly input: number;
  readonly output: number;
  readonly cacheWrite: number;
  readonly cacheRead: number;
}

/** モデル ID から Anthropic 公式単価（USD / 1M tokens、5分キャッシュ基準）を解決する。未知モデルは null。 */
export function resolveClaudeModelPricing(
  modelId: string,
): ModelTokenPricingPerMTok | null {
  const id = modelId.trim().toLowerCase();
  if (!id) return null;
  if (
    id.includes("3-5-haiku") ||
    id.includes("3.5-haiku") ||
    id.includes("haiku-3-5") ||
    id.includes("haiku-3.5")
  ) {
    return { input: 0.8, output: 4.0, cacheWrite: 1.0, cacheRead: 0.08 };
  }
  if (id.includes("3-haiku") || id.includes("haiku-3")) {
    return { input: 0.25, output: 1.25, cacheWrite: 0.3, cacheRead: 0.03 };
  }
  if (id === "haiku" || id.includes("haiku")) {
    return { input: 1.0, output: 5.0, cacheWrite: 1.25, cacheRead: 0.1 };
  }
  if (
    id.includes("3-opus") ||
    id.includes("opus-3") ||
    id.includes("opus-4-0") ||
    id.includes("opus-4-1") ||
    id.includes("opus-4-2025")
  ) {
    return { input: 15.0, output: 75.0, cacheWrite: 18.75, cacheRead: 1.5 };
  }
  if (id === "opus" || id.includes("opus")) {
    return { input: 5.0, output: 25.0, cacheWrite: 6.25, cacheRead: 0.5 };
  }
  if (id === "sonnet" || id.includes("sonnet")) {
    return { input: 3.0, output: 15.0, cacheWrite: 3.75, cacheRead: 0.3 };
  }
  return null;
}

const extractCacheCreationTokens = (
  obj: Readonly<Record<string, unknown>>,
): number | undefined => {
  const direct =
    obj.cacheCreationInputTokens ?? obj.cache_creation_input_tokens;
  if (isNonNegFinite(direct)) return direct;
  const nested = obj.cache_creation ?? obj.cacheCreation;
  if (!isPlainRecord(nested)) return undefined;
  const e5m = nested.ephemeral_5m_input_tokens ?? nested.ephemeral5mInputTokens;
  const e1h = nested.ephemeral_1h_input_tokens ?? nested.ephemeral1hInputTokens;
  const base = nested.input_tokens ?? nested.inputTokens;
  if (!isNonNegFinite(e5m) && !isNonNegFinite(e1h) && !isNonNegFinite(base)) {
    return undefined;
  }
  return (
    (isNonNegFinite(e5m) ? e5m : 0) +
    (isNonNegFinite(e1h) ? e1h : 0) +
    (isNonNegFinite(base) ? base : 0)
  );
};

const roundUsd = (v: number): number => Number(v.toFixed(9));

/**
 * Claude Code CLI の `result` エンベロープから `[claude-usage]` 用メトリクスを抽出する。
 * `modelUsage`（または `model_usage`）が存在する場合はサブエージェント・補助モデルを含む
 * 全モデルのトークン数を合算し、CLI 側の単価過小計上（Haiku 1/10 等）があればモデル別公式単価で補正する。
 */
export function extractEnvelopeUsageMetrics(
  envelope: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const usage = isPlainRecord(envelope.usage) ? envelope.usage : undefined;
  const topInput = isNonNegFinite(usage?.input_tokens ?? usage?.inputTokens)
    ? Number(usage?.input_tokens ?? usage?.inputTokens)
    : undefined;
  const topOutput = isNonNegFinite(usage?.output_tokens ?? usage?.outputTokens)
    ? Number(usage?.output_tokens ?? usage?.outputTokens)
    : undefined;
  const topCacheCreate = usage ? extractCacheCreationTokens(usage) : undefined;
  const topCacheRead = isNonNegFinite(
    usage?.cache_read_input_tokens ?? usage?.cacheReadInputTokens,
  )
    ? Number(usage?.cache_read_input_tokens ?? usage?.cacheReadInputTokens)
    : undefined;
  const topCost = isNonNegFinite(envelope.total_cost_usd)
    ? envelope.total_cost_usd
    : undefined;

  const rawModelUsage = isPlainRecord(envelope.modelUsage)
    ? envelope.modelUsage
    : isPlainRecord(envelope.model_usage)
      ? envelope.model_usage
      : undefined;

  if (!rawModelUsage) {
    return {
      total_cost_usd: envelope.total_cost_usd,
      num_turns: envelope.num_turns,
      duration_ms: envelope.duration_ms,
      input_tokens: topInput,
      output_tokens: topOutput,
      cache_creation_input_tokens: topCacheCreate,
      cache_read_input_tokens: topCacheRead,
    };
  }

  let modelEntryCount = 0;
  let sumInput = 0;
  let sumOutput = 0;
  let sumCacheCreate = 0;
  let sumCacheRead = 0;
  let hasInput = false;
  let hasOutput = false;
  let hasCacheCreate = false;
  let hasCacheRead = false;
  let sumCost = 0;
  let allEntriesHaveCost = true;

  for (const [modelId, rawEntry] of Object.entries(rawModelUsage)) {
    if (!isPlainRecord(rawEntry)) continue;
    modelEntryCount += 1;

    const inpRaw = rawEntry.inputTokens ?? rawEntry.input_tokens;
    const outRaw = rawEntry.outputTokens ?? rawEntry.output_tokens;
    const ccRaw = extractCacheCreationTokens(rawEntry);
    const crRaw =
      rawEntry.cacheReadInputTokens ?? rawEntry.cache_read_input_tokens;

    const inp = isNonNegFinite(inpRaw) ? inpRaw : undefined;
    const out = isNonNegFinite(outRaw) ? outRaw : undefined;
    const cc = isNonNegFinite(ccRaw) ? ccRaw : undefined;
    const cr = isNonNegFinite(crRaw) ? crRaw : undefined;

    if (inp !== undefined) {
      sumInput += inp;
      hasInput = true;
    }
    if (out !== undefined) {
      sumOutput += out;
      hasOutput = true;
    }
    if (cc !== undefined) {
      sumCacheCreate += cc;
      hasCacheCreate = true;
    }
    if (cr !== undefined) {
      sumCacheRead += cr;
      hasCacheRead = true;
    }

    const reportedRaw =
      rawEntry.costUSD ?? rawEntry.cost_usd ?? rawEntry.total_cost_usd;
    const reportedCost = isNonNegFinite(reportedRaw) ? reportedRaw : undefined;
    const pricing = resolveClaudeModelPricing(modelId);
    const hasAnyTok =
      inp !== undefined ||
      out !== undefined ||
      cc !== undefined ||
      cr !== undefined;
    const formulaCost =
      pricing !== null && hasAnyTok
        ? ((inp ?? 0) * pricing.input +
            (out ?? 0) * pricing.output +
            (cc ?? 0) * pricing.cacheWrite +
            (cr ?? 0) * pricing.cacheRead) /
          1_000_000
        : undefined;

    if (reportedCost !== undefined && formulaCost !== undefined) {
      sumCost += Math.max(reportedCost, formulaCost);
    } else if (reportedCost !== undefined) {
      sumCost += reportedCost;
    } else if (formulaCost !== undefined) {
      sumCost += formulaCost;
    } else {
      allEntriesHaveCost = false;
    }
  }

  if (modelEntryCount === 0) {
    return {
      total_cost_usd: envelope.total_cost_usd,
      num_turns: envelope.num_turns,
      duration_ms: envelope.duration_ms,
      input_tokens: topInput,
      output_tokens: topOutput,
      cache_creation_input_tokens: topCacheCreate,
      cache_read_input_tokens: topCacheRead,
    };
  }

  const resolvedCost =
    sumCost > 0 || allEntriesHaveCost
      ? roundUsd(Math.max(sumCost, topCost ?? 0))
      : envelope.total_cost_usd;

  return {
    total_cost_usd: resolvedCost,
    num_turns: envelope.num_turns,
    duration_ms: envelope.duration_ms,
    input_tokens: hasInput ? Math.max(sumInput, topInput ?? 0) : topInput,
    output_tokens: hasOutput ? Math.max(sumOutput, topOutput ?? 0) : topOutput,
    cache_creation_input_tokens: hasCacheCreate
      ? Math.max(sumCacheCreate, topCacheCreate ?? 0)
      : topCacheCreate,
    cache_read_input_tokens: hasCacheRead
      ? Math.max(sumCacheRead, topCacheRead ?? 0)
      : topCacheRead,
  };
}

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
