/** ログレベル（優先度の高い順: FATAL が最も重大）。 */
export const LogLevel = {
  FATAL: "FATAL",
  ERROR: "ERROR",
  WARN: "WARN",
  INFO: "INFO",
  DEBUG: "DEBUG",
  TRACE: "TRACE",
} as const;

export type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];

/** 既定の最小ログレベル。DEBUG / TRACE は既定で無効。 */
export const DEFAULT_LOG_LEVEL: LogLevel = LogLevel.INFO;
