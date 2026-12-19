import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ILogger, Logger } from "../core/entities/utility/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";

function captured(env: NodeJS.ProcessEnv): string[] {
  const lines: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  const logger = buildBaseContainer(env).get<ILogger>(DI_TYPES.Logger);
  process.stdout.write = ((s: string) => {
    lines.push(String(s));
    return true;
  }) as typeof process.stdout.write;
  try {
    logger.debug("d");
    logger.info("i");
  } finally {
    process.stdout.write = orig;
  }
  return lines;
}

describe("Logger の DI バインド", () => {
  it("Logger が解決できる", () => {
    assert.ok(buildBaseContainer({}).get(DI_TYPES.Logger) instanceof Logger);
  });
  it("LOG_LEVEL 未設定・不正値は INFO", () => {
    assert.equal(captured({}).length, 1);
    assert.equal(captured({ LOG_LEVEL: "bogus" }).length, 1);
  });
  it("LOG_LEVEL=DEBUG は DEBUG を出力する", () => {
    assert.equal(captured({ LOG_LEVEL: "DEBUG" }).length, 2);
  });
});
