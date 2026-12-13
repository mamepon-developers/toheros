import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutTestCommand } from "../core/entities/utility/index.ts";
import { RepoCommandsVo } from "../core/entities/vo/index.ts";

const make = (): RepoCommandsVo =>
  RepoCommandsVo.fromPlain({
    setup: "",
    install: "I",
    lint: "L",
    typecheck: "T",
    build: "B",
    test: "X",
    smokeTest: "",
  });

test("withoutTestCommand: test のみ空になり他ゲートは維持される", () => {
  const out = withoutTestCommand(make());
  assert.equal(out.test.getValue(), "");
  assert.equal(out.lint.getValue(), "L");
  assert.equal(out.typecheck.getValue(), "T");
  assert.equal(out.build.getValue(), "B");
});

test("withoutTestCommand: 元の commands を破壊的に変更しない", () => {
  const src = make();
  withoutTestCommand(src);
  assert.equal(src.test.getValue(), "X");
});
