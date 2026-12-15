import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FlagVo,
  ItemStateVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
} from "../core/entities/vo/index.ts";
import { PromoteReleaseThinkHandler } from "../src/handler/implement/PromoteReleaseThinkHandler.ts";

const make = (over: Record<string, unknown> = {}) =>
  new PromoteReleaseThinkHandler(
    {} as never,
    {} as never,
    {} as never,
    (over.issuePresenter ?? {}) as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

describe("PromoteReleaseThinkHandler", () => {
  it("prepare が Ready でなければ think は null を成功で返す", async () => {
    const r = await make().think(
      {} as never,
      {
        outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
        rebaseClean: new FlagVo(true),
      } as never,
    );
    assert.equal(r.success, true);
    assert.equal(r.data, null);
  });

  it("isStale は再読込結果が無ければ false、PR が Open でなければ true", () => {
    const h = make();
    assert.equal(h.isStale(null), false);
    assert.equal(h.isStale({ prState: ItemStateVo.Closed } as never), true);
  });

  it("reloadLatest は reloadLatestState が無ければ null を返す", async () => {
    assert.equal(await make().reloadLatest({} as never), null);
  });

  it("staleResult は SkippedStaleState を返す", () => {
    const r = make().staleResult({} as never);
    assert.equal(
      r.success && r.data?.outcome,
      PromoteReleaseOutcomeVo.SkippedStaleState,
    );
  });
});
