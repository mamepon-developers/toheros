import { DEFAULT_LOG_LEVEL, LogLevel } from "../constants/LogLevelConst.ts";

/** 数値が小さいほど重大。 */
const LEVEL_PRIORITY: Readonly<Record<LogLevel, number>> = {
  [LogLevel.FATAL]: 0,
  [LogLevel.ERROR]: 1,
  [LogLevel.WARN]: 2,
  [LogLevel.INFO]: 3,
  [LogLevel.DEBUG]: 4,
  [LogLevel.TRACE]: 5,
};

/**
 * `target` のログを `current`（設定された最小レベル）で出力すべきかを返す。
 * target が current 以上に重大なら true。
 */
export function isLevelEnabled(current: LogLevel, target: LogLevel): boolean {
  return LEVEL_PRIORITY[target] <= LEVEL_PRIORITY[current];
}

/** 文字列を LogLevel にパースする。不正値は INFO にフォールバックする（純粋関数）。 */
export function parseLogLevel(value: string | undefined | null): LogLevel {
  if (typeof value !== "string") return DEFAULT_LOG_LEVEL;
  const upper = value.trim().toUpperCase();
  return Object.hasOwn(LEVEL_PRIORITY, upper)
    ? (upper as LogLevel)
    : DEFAULT_LOG_LEVEL;
}

export interface LogErrorInfo {
  readonly code?: string;
  readonly message?: string;
  readonly step?: string;
  readonly job?: string;
  readonly stack?: string;
  readonly cause?: string;
}

export interface LogAnnotation {
  readonly path?: string;
  readonly line?: number;
  readonly column?: number;
  readonly severity?: "notice" | "warning" | "failure";
  readonly title?: string;
  readonly message?: string;
}

export interface LogContext {
  readonly repository?: string;
  readonly workflow?: string;
  readonly run_id?: string;
  readonly run_attempt?: string;
  readonly ref?: string;
  readonly sha?: string;
  readonly html_url?: string;
}

/** 構造化ログレコード。 */
export interface LogRecord {
  readonly level: LogLevel;
  readonly message: string;
  readonly timestamp: string;
  readonly status?: string;
  readonly error?: LogErrorInfo;
  readonly annotations?: readonly LogAnnotation[];
  readonly context?: LogContext;
}
