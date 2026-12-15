const DEFAULT_TAIL_CHARS = 2000;
const MAX_LINE_CHARS = 200;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_LINE_CHARS
    ? `${flat.slice(0, MAX_LINE_CHARS)}…`
    : flat;
}

/** stream-json のイベントを人間可読な 1 行へ整形する。未知イベントは空文字。 */
export function formatStreamEvent(event: unknown): string {
  if (!isRecord(event) || event.type !== "assistant") return "";
  const message = event.message;
  if (!isRecord(message) || !Array.isArray(message.content)) return "";
  const lines: string[] = [];
  for (const block of message.content) {
    if (!isRecord(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      const t = oneLine(block.text);
      if (t) lines.push(`[assistant] ${t}`);
    } else if (block.type === "tool_use") {
      const name = typeof block.name === "string" ? block.name : "unknown";
      let input = "";
      try {
        input = oneLine(JSON.stringify(block.input ?? {}) ?? "");
      } catch {
        input = "";
      }
      lines.push(`[tool_use] ${name} ${input}`.trimEnd());
    }
  }
  return lines.join(" | ");
}

/** チャンク分割された NDJSON を行へ組み立て、最新 result と末尾プレビューのみ保持する。 */
export class StreamJsonParser {
  private buffer = "";
  private latestResult: Record<string, unknown> | null = null;
  private tail = "";

  constructor(private readonly tailChars = DEFAULT_TAIL_CHARS) {}

  /** チャンクを投入し、完成した行ごとの整形結果（空でないもの）を返す。 */
  push(chunk: string): string[] {
    this.buffer += chunk;
    const parts = this.buffer.split("\n");
    this.buffer = parts.pop() ?? "";
    const out: string[] = [];
    for (const line of parts) {
      const formatted = this.processLine(line);
      if (formatted) out.push(formatted);
    }
    return out;
  }

  /** 残バッファ（改行なし末尾行）を処理して整形結果を返す。 */
  flush(): string[] {
    const rest = this.buffer;
    this.buffer = "";
    const formatted = this.processLine(rest);
    return formatted ? [formatted] : [];
  }

  /** 最新の result エンベロープ。無ければ null。 */
  getResult(): Record<string, unknown> | null {
    return this.latestResult;
  }

  /** 受信した生出力の末尾プレビュー（上限文字数）。 */
  getTailPreview(): string {
    return this.tail;
  }

  private processLine(raw: string): string {
    const line = raw.replace(/\r$/, "").trim();
    if (!line) return "";
    this.tail = `${this.tail}${line}\n`.slice(-this.tailChars);
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return "";
    }
    if (isRecord(parsed) && parsed.type === "result") {
      this.latestResult = parsed;
      return "";
    }
    return formatStreamEvent(parsed);
  }
}
