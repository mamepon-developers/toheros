import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ImplementThinkStageInputDto,
  RevisePrThinkStageInputDto,
} from "../core/entities/dto/index.ts";
import { WorkflowContextLoader } from "../src/router/implement/WorkflowContextLoader.ts";

describe("WorkflowContextLoader decide 入力ロード", () => {
  const implInput = { tag: "impl" } as unknown as ImplementThinkStageInputDto;
  const reviseInput = { tag: "rev" } as unknown as RevisePrThinkStageInputDto;
  const calls: string[] = [];
  const args: unknown[] = new Array(18).fill(undefined);
  // implementBundleLoader は 13 番目、revisePrBundleLoader は 15 番目の引数
  args[12] = {
    loadThinkInput: async () => {
      calls.push("impl");
      return implInput;
    },
  };
  args[14] = {
    loadThinkInput: async () => {
      calls.push("revise");
      return reviseInput;
    },
  };
  const loader = new (
    WorkflowContextLoader as unknown as new (
      ...a: unknown[]
    ) => WorkflowContextLoader
  )(...args);

  it("loadImplementDecideInput は Implement バンドルローダーへ委譲する", async () => {
    assert.equal(await loader.loadImplementDecideInput(), implInput);
  });

  it("loadReviseDecideInput は RevisePr バンドルローダーへ委譲する", async () => {
    assert.equal(await loader.loadReviseDecideInput(), reviseInput);
    assert.deepEqual(calls, ["impl", "revise"]);
  });
});
