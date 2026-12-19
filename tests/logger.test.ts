import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Logger } from "../core/entities/utility/index.ts";

const now = () => new Date("2026-01-01T00:00:00.000Z");

test("既定は INFO で DEBUG/TRACE は出力されない", () => {
  const lines: string[] = [];
  const l = new Logger(undefined, { writer: (s) => lines.push(s), now });
  l.trace("t");
  l.debug("d");
  l.info("i");
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0] as string).message, "i");
});

test("最小レベル未満は出力されず、以上は出力される", () => {
  const lines: string[] = [];
  const l = new Logger("ERROR", { writer: (s) => lines.push(s), now });
  l.warn("w");
  l.error("e", { error: new Error("boom") });
  l.fatal("f");
  assert.equal(lines.length, 2);
  assert.ok(lines[0]?.startsWith("::error::"));
});

test("DEBUG レベルで ::debug:: / WARN で ::warning:: が出る", () => {
  const lines: string[] = [];
  const l = new Logger("TRACE", { writer: (s) => lines.push(s), now });
  l.warn("w");
  l.trace("t");
  assert.ok(lines[0]?.startsWith("::warning::"));
  assert.ok(lines[1]?.startsWith("::debug::"));
});

test("新規ファイルは process.env と src/ を参照しない", () => {
  for (const f of ["LogFormatter.ts", "Logger.ts"]) {
    const s = readFileSync(`core/entities/utility/${f}`, "utf8");
    assert.ok(!s.includes("process.env"));
    assert.ok(!/from "[./]*\/src\//.test(s));
  }
});
