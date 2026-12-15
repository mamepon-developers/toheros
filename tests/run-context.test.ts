import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RunContext } from "../core/entities/utility/RunContext.ts";

describe("RunContext", () => {
  it("設定済みの値を読み取る", () => {
    const c = new RunContext({
      GITHUB_RUN_ID: "123",
      GITHUB_EVENT_NAME: "issues",
      GITHUB_EVENT_PATH: "/tmp/e.json",
      GITHUB_WORKSPACE: "/ws",
      GITHUB_OUTPUT: "/tmp/out",
    });
    assert.equal(c.runId(), "123");
    assert.equal(c.eventName(), "issues");
    assert.equal(c.eventPath(), "/tmp/e.json");
    assert.equal(c.workspacePath(), "/ws");
    assert.equal(c.outputFilePath(), "/tmp/out");
  });
  it("未設定・空文字は undefined または既定値を返す", () => {
    const c = new RunContext({ EMPTY: "" });
    assert.equal(c.runId(), undefined);
    assert.equal(c.get("EMPTY"), undefined);
    assert.equal(c.get("MISSING", "dflt"), "dflt");
    assert.equal(c.get("EMPTY", "dflt"), "dflt");
  });
});
