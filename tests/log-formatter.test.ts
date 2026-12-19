import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError, ErrorCode } from "../core/entities/errors/index.ts";
import {
  formatLogRecord,
  formatWorkflowCommand,
  safeStringify,
  toLogErrorInfo,
} from "../core/entities/utility/index.ts";

const base = { message: "hi", timestamp: "2026-01-01T00:00:00.000Z" };

test("INFO ログが 1 行 JSON として復元できる", () => {
  const line = formatLogRecord({
    ...base,
    level: "INFO",
    context: { repository: "a/b" },
  });
  assert.ok(!line.includes("\n"));
  const p = JSON.parse(line);
  assert.equal(p.level, "INFO");
  assert.equal(p.message, "hi");
  assert.equal(p.context.repository, "a/b");
});

test("AppError の code / message / stack / cause が展開される", () => {
  const err = new AppError(ErrorCode.NotFound, "nf", {
    cause: new Error("root"),
  });
  const info = toLogErrorInfo(err);
  assert.equal(info.code, "NOT_FOUND");
  assert.equal(info.message, "nf");
  assert.ok(info.stack);
  assert.equal(info.cause, "root");
  const p = JSON.parse(
    formatLogRecord({ ...base, level: "ERROR", error: info }),
  );
  assert.equal(p.error.code, "NOT_FOUND");
});

test("素の Error は code を持たない", () => {
  const info = toLogErrorInfo(new Error("x"));
  assert.equal(info.code, undefined);
  assert.equal(info.message, "x");
});

test("循環参照でも例外を投げない", () => {
  const o: Record<string, unknown> = { a: 1 };
  o.self = o;
  const p = JSON.parse(safeStringify(o));
  assert.equal(p.self, "[Circular]");
  const shared = { x: 1 };
  assert.deepEqual(JSON.parse(safeStringify({ a: shared, b: shared })), {
    a: { x: 1 },
    b: { x: 1 },
  });
});

test("ワークフローコマンドのプレフィックスが固定されている", () => {
  const f = (level: "FATAL" | "ERROR" | "WARN" | "INFO" | "DEBUG" | "TRACE") =>
    formatWorkflowCommand({ ...base, level });
  assert.ok(f("FATAL").startsWith("::error::"));
  assert.ok(f("ERROR").startsWith("::error::"));
  assert.ok(f("WARN").startsWith("::warning::"));
  assert.ok(f("DEBUG").startsWith("::debug::"));
  assert.ok(f("TRACE").startsWith("::debug::"));
  assert.ok(f("INFO").startsWith("{"));
});
