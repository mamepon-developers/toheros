import { DEFAULT_LOG_LEVEL, LogLevel } from "../constants/LogLevelConst.ts";
import { formatWorkflowCommand, toLogErrorInfo } from "./LogFormatter.ts";
import type {
  LogAnnotation,
  LogContext,
  LogErrorInfo,
  LogRecord,
} from "./LogRecord.ts";
import { isLevelEnabled } from "./LogRecord.ts";

export type LogWriter = (line: string) => void;

export interface LogOptions {
  readonly error?: unknown;
  readonly errorInfo?: LogErrorInfo;
  readonly context?: LogContext;
  readonly status?: string;
  readonly annotations?: readonly LogAnnotation[];
}

export interface ILogger {
  log(level: LogLevel, message: string, options?: LogOptions): void;
  fatal(message: string, options?: LogOptions): void;
  error(message: string, options?: LogOptions): void;
  warn(message: string, options?: LogOptions): void;
  info(message: string, options?: LogOptions): void;
  debug(message: string, options?: LogOptions): void;
  trace(message: string, options?: LogOptions): void;
}

export type LoggerOptions = {
  writer?: LogWriter;
  now?: () => Date;
};

export class Logger implements ILogger {
  private readonly writer: LogWriter;
  private readonly now: () => Date;

  constructor(
    private readonly minLevel: LogLevel = DEFAULT_LOG_LEVEL,
    options: LoggerOptions = {},
  ) {
    this.writer =
      options.writer ?? ((line) => process.stdout.write(`${line}\n`));
    this.now = options.now ?? (() => new Date());
  }

  log(level: LogLevel, message: string, options: LogOptions = {}): void {
    if (!isLevelEnabled(this.minLevel, level)) return;
    const error =
      options.errorInfo ??
      (options.error !== undefined ? toLogErrorInfo(options.error) : undefined);
    const record: LogRecord = {
      level,
      message,
      timestamp: this.now().toISOString(),
      ...(options.status !== undefined ? { status: options.status } : {}),
      ...(error ? { error } : {}),
      ...(options.annotations ? { annotations: options.annotations } : {}),
      ...(options.context ? { context: options.context } : {}),
    };
    this.writer(formatWorkflowCommand(record));
  }

  fatal(message: string, options?: LogOptions): void {
    this.log(LogLevel.FATAL, message, options);
  }
  error(message: string, options?: LogOptions): void {
    this.log(LogLevel.ERROR, message, options);
  }
  warn(message: string, options?: LogOptions): void {
    this.log(LogLevel.WARN, message, options);
  }
  info(message: string, options?: LogOptions): void {
    this.log(LogLevel.INFO, message, options);
  }
  debug(message: string, options?: LogOptions): void {
    this.log(LogLevel.DEBUG, message, options);
  }
  trace(message: string, options?: LogOptions): void {
    this.log(LogLevel.TRACE, message, options);
  }
}
