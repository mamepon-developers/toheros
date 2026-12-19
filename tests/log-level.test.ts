import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_LOG_LEVEL,
  LogLevel,
} from "../core/entities/constants/LogLevelConst.ts";
import type { LogRecord } from "../core/entities/utility/LogRecord.ts";
import {
  isLevelEnabled,
  parseLogLevel,
} from "../core/entities/utility/LogRecord.ts";

const ORDER = [
  LogLevel.FATAL,
  LogLevel.ERROR,
  LogLevel.WARN,
  LogLevel.INFO,
  LogLevel.DEBUG,
  LogLevel.TRACE,
] as const;

test("isLevelEnabled: 全 6×6 の組み合わせ", () => {
  ORDER.forEach((current, ci) => {
    ORDER.forEach((target, ti) => {
      assert.equal(isLevelEnabled(current, target), ti <= ci);
    });
  });
});

test("既定の最小レベルは INFO で DEBUG/TRACE は無効", () => {
  assert.equal(DEFAULT_LOG_LEVEL, LogLevel.INFO);
  assert.equal(isLevelEnabled(DEFAULT_LOG_LEVEL, LogLevel.INFO), true);
  assert.equal(isLevelEnabled(DEFAULT_LOG_LEVEL, LogLevel.DEBUG), false);
  assert.equal(isLevelEnabled(DEFAULT_LOG_LEVEL, LogLevel.TRACE), false);
});

test("parseLogLevel: 正常値と不正値のフォールバック", () => {
  assert.equal(parseLogLevel("debug"), LogLevel.DEBUG);
  assert.equal(parseLogLevel(" TRACE "), LogLevel.TRACE);
  assert.equal(parseLogLevel("bogus"), LogLevel.INFO);
  assert.equal(parseLogLevel("toString"), LogLevel.INFO);
  assert.equal(parseLogLevel(""), LogLevel.INFO);
  assert.equal(parseLogLevel(undefined), LogLevel.INFO);
});

test("LogRecord: 必須・任意フィールドを保持できる", () => {
  const rec: LogRecord = {
    level: LogLevel.ERROR,
    message: "m",
    timestamp: "2026-01-01T00:00:00Z",
    status: "failed",
    error: {
      code: "E",
      message: "x",
      step: "s",
      job: "j",
      stack: "st",
      cause: "c",
    },
    annotations: [
      {
        path: "a.ts",
        line: 1,
        column: 2,
        severity: "failure",
        title: "t",
        message: "m",
      },
    ],
    context: { repository: "o/r", run_id: "1" },
  };
  assert.equal(rec.error?.code, "E");
});
