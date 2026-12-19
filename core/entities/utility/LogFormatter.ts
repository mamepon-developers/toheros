import { AppError } from "../errors/AppError.ts";
import type { LogErrorInfo, LogRecord } from "./LogRecord.ts";

/** 循環参照を "[Circular]" に置換して JSON.stringify する（例外を投げない）。 */
export function safeStringify(value: unknown): string {
  const ancestors: unknown[] = [];
  try {
    return JSON.stringify(value, function (this: unknown, _key, val) {
      if (typeof val === "bigint") return val.toString();
      if (typeof val !== "object" || val === null) return val;
      while (ancestors.length > 0 && ancestors.at(-1) !== this) ancestors.pop();
      if (ancestors.includes(val)) return "[Circular]";
      ancestors.push(val);
      return val;
    });
  } catch {
    return JSON.stringify({ message: "[Unserializable]" });
  }
}

/** Error / AppError / 任意値を LogErrorInfo へ展開する（純粋関数）。 */
export function toLogErrorInfo(
  error: unknown,
  extra: Pick<LogErrorInfo, "step" | "job"> = {},
): LogErrorInfo {
  if (error instanceof Error) {
    const cause =
      error.cause === undefined
        ? undefined
        : error.cause instanceof Error
          ? error.cause.message
          : String(error.cause);
    return {
      ...(error instanceof AppError ? { code: error.code } : {}),
      message: error.message,
      ...extra,
      ...(error.stack !== undefined ? { stack: error.stack } : {}),
      ...(cause !== undefined ? { cause } : {}),
    };
  }
  return { message: String(error), ...extra };
}

/** LogRecord を JSON Lines の 1 行（改行を含まない）に整形する。 */
export function formatLogRecord(record: LogRecord): string {
  return safeStringify(record);
}

const ESC_DATA = (s: string): string =>
  s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

/** GitHub Actions ワークフローコマンド形式に整形する。 */
export function formatWorkflowCommand(record: LogRecord): string {
  const line = formatLogRecord(record);
  switch (record.level) {
    case "FATAL":
    case "ERROR":
      return `::error::${ESC_DATA(line)}`;
    case "WARN":
      return `::warning::${ESC_DATA(line)}`;
    case "DEBUG":
    case "TRACE":
      return `::debug::${ESC_DATA(line)}`;
    default:
      return line;
  }
}
