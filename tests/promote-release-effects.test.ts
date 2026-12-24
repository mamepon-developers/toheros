import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PromoteReleaseEffects } from "../src/handler/implement/PromoteReleaseEffects.ts";

const num = (n: number) => ({ getValue: () => n });
const txt = (s: string) => ({ getValue: () => s });

describe("PromoteReleaseEffects", () => {
  it("escalateWait は自動リリースゲートを外し Wait を返す", async () => {
    const calls: string[] = [];
    const effects = new PromoteReleaseEffects(
      {} as never,
      { postWaitComment: async () => void calls.push("comment") } as never,
      { setAutoReleaseGateLabel: async () => void calls.push("gate") } as never,
      { syncIssueLabels: async () => void calls.push("kanban") } as never,
      {} as never,
      {
        failureStatus: () => "wait",
        isProjectIntegrationPr: () => false,
      } as never,
    );
    const ctx = {
      pullRequest: { repository: {}, pullRequestNumber: num(1) },
      linkedIssue: { issueNumber: num(2) },
      config: { locale: txt("ja"), aiLabel: "AI", board: undefined },
    };
    const r = await effects.escalateWait(ctx as never, "理由");
    assert.deepEqual(calls, ["gate", "kanban", "comment"]);
    assert.ok(r.success);
  });

  it("upsertReleaseCandidatePr は tag 設定がなければ何もしない", async () => {
    let called = false;
    const effects = new PromoteReleaseEffects(
      {} as never,
      {} as never,
      {
        createOrUpdateReleaseCandidatePr: async () => {
          called = true;
        },
      } as never,
      {} as never,
      {} as never,
      {
        isProjectIntegrationPr: () => false,
        isMergedNonDefaultBranchPr: () => false,
        isMergedProjectIntegrationOnTag: () => false,
      } as never,
    );
    await effects.upsertReleaseCandidatePr({
      pullRequest: {},
      config: { branches: {} },
    } as never);
    assert.equal(called, false);
  });
});
