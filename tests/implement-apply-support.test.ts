import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DisplayLocale } from "../core/entities/vo/index.ts";
import { ImplementApplySupport } from "../src/handler/implement/ImplementApplySupport.ts";

const make = (presenter: any = {}, issuePresenter: any = {}) =>
  new ImplementApplySupport(
    {} as never,
    issuePresenter,
    presenter,
    {} as never,
  );

const baseInput = {
  agentFailedMsg: null,
  gateFailedMsg: null,
  agentFailed: false,
  gateFailed: false,
  acceptanceUnmet: false,
  unmet: [] as number[],
  currentIssueBody: "",
  thinkResult: { acceptanceCriteria: [] } as never,
  locale: DisplayLocale.Ja,
};

describe("ImplementApplySupport", () => {
  it("buildFailureNotice: エージェント失敗メッセージを thrownMessage に採用する", () => {
    const r = make().buildFailureNotice({
      ...baseInput,
      agentFailed: true,
      agentFailedMsg: "boom",
    });
    assert.equal(r.thrownMessage, "boom");
    assert.ok(r.notice.length > 0);
  });

  it("buildFailureNotice: ゲート失敗は既定メッセージを使う", () => {
    const r = make().buildFailureNotice({ ...baseInput, gateFailed: true });
    assert.equal(r.thrownMessage, "Quality gates failed in Think stage.");
  });

  it("releaseAutoGate: PR 番号が無ければ何もしない", async () => {
    let called = false;
    const s = make({
      setAutoReleaseGateLabel: async () => {
        called = true;
      },
    });
    await s.releaseAutoGate(
      { issue: { repository: "r" } } as never,
      { pullRequestNumber: null } as never,
      "x",
    );
    assert.equal(called, false);
  });
});
