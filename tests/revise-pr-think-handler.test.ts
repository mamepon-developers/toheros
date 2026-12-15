import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RevisePrThinkHandler } from "../src/handler/implement/RevisePrThinkHandler.ts";

describe("RevisePrThinkHandler", () => {
  it("prepare が expectedRemote を記録していない場合は artifactDir なしで failWithWait へ委譲する", async () => {
    const h = new RevisePrThinkHandler(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    let received: unknown = null;
    const ctx = {} as never;
    const res = await h.think(
      ctx,
      {
        iteration: { getValue: () => 1 },
        maxIterations: { getValue: () => 3 },
        feedbackMarkdown: { getValue: () => "" },
        expectedRemote: null,
      } as never,
      async (_c, err) => {
        received = err;
        return { success: false } as never;
      },
    );
    assert.equal((res as { success: boolean }).success, false);
    assert.match(String((received as Error).message), /expected|head SHA/i);
  });
});
