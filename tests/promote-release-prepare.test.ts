import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PromoteReleasePrepareHandler } from "../src/handler/implement/PromoteReleasePrepareHandler.ts";

describe("PromoteReleasePrepareHandler", () => {
  it("finishPrepared は prepare 失敗時に think / apply を呼ばず失敗を返す", async () => {
    let called = false;
    const handler = new PromoteReleasePrepareHandler(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const stage = async () => {
      called = true;
      return { success: false } as never;
    };
    const r = await handler.finishPrepared(
      {} as never,
      { success: false } as never,
      { think: stage, apply: stage },
    );
    assert.equal(r.success, false);
    assert.equal(called, false);
  });
});
