import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RevisePrApplySupport } from "../src/handler/implement/RevisePrApplySupport.ts";

const make = () =>
  new RevisePrApplySupport(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

describe("RevisePrApplySupport", () => {
  it("staleResult は SkippedStaleState を返し commitSha を持たない", () => {
    const iteration = { getValue: () => 2 } as never;
    const res = make().staleResult(iteration) as {
      success: boolean;
      data: { outcome: { getValue(): string }; commitSha: unknown };
    };
    assert.equal(res.success, true);
    assert.equal(res.data.commitSha, null);
    assert.equal(res.data.outcome.getValue(), "skipped_stale_state");
  });

  it("inspectLatestState は再読込手段が無ければ stale ではない", async () => {
    const labels = [] as never[];
    const res = await make().inspectLatestState(
      { linkedIssue: { labels } } as never,
      null,
    );
    assert.equal(res.stale, false);
    assert.equal(res.latestIssueLabels, labels);
  });
});
