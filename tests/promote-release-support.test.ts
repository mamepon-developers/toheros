import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ErrorCode, ok } from "../core/entities/errors/index.ts";
import {
  FlagVo,
  GitAuthorVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { PromoteReleaseSupport } from "../src/handler/implement/PromoteReleaseSupport.ts";

const result = (outcome: PromoteReleaseOutcomeVo) => ({
  outcome,
  rebased: new FlagVo(false),
  explicitlyClosedIssue: new FlagVo(false),
  advancedParent: new FlagVo(false),
});

describe("PromoteReleaseSupport", () => {
  const runs: string[] = [];
  const support = new PromoteReleaseSupport(
    {
      run: (c: string) => {
        runs.push(c);
      },
    } as never,
    {} as never,
    {} as never,
  );

  it("terminal は結果の outcome を prepare outcome へ写像する", () => {
    const merged = support.terminal(result(PromoteReleaseOutcomeVo.Merged));
    const wait = support.terminal(
      result(PromoteReleaseOutcomeVo.EscalatedWait),
    );
    const skipped = support.terminal(result(PromoteReleaseOutcomeVo.Skipped));
    assert.ok(
      merged.success &&
        merged.data?.outcome.equals(PromoteReleasePrepareOutcomeVo.Merged),
    );
    assert.ok(
      wait.success &&
        wait.data?.outcome.equals(PromoteReleasePrepareOutcomeVo.EscalatedWait),
    );
    assert.ok(
      skipped.success &&
        skipped.data?.outcome.equals(PromoteReleasePrepareOutcomeVo.Skipped),
    );
  });

  it("unwrap は失敗結果を escalated_wait にフォールバックする", () => {
    const r = support.unwrap({
      success: false,
      code: ErrorCode.InternalError,
      message: "x",
    } as never);
    assert.ok(r.outcome.equals(PromoteReleaseOutcomeVo.EscalatedWait));
  });

  it("withDirectError は直接マージ失敗理由を付与する", () => {
    const base = { directMergeError: new TextVo("boom") } as never;
    assert.equal(
      support.withDirectError(base, "msg"),
      "msg (direct merge error: boom)",
    );
    assert.equal(
      support.withDirectError(
        { directMergeError: new TextVo("") } as never,
        "m",
      ),
      "m",
    );
  });

  it("commitAuthorOf は未指定時に既定 Bot を返す", () => {
    assert.equal(support.commitAuthorOf({} as never), GitAuthorVo.DEFAULT_BOT);
  });

  it("abortRebase は git rebase --abort を実行し例外を握りつぶす", () => {
    support.abortRebase({} as never);
    assert.deepEqual(runs, ["git rebase --abort"]);
    const thrower = new PromoteReleaseSupport(
      {
        run: () => {
          throw new Error("x");
        },
      } as never,
      {} as never,
      {} as never,
    );
    assert.doesNotThrow(() => thrower.abortRebase({} as never));
  });

  it("hold は readOnly=false のとき escalateWait を呼ぶ", async () => {
    let called = "";
    const r = await support.hold(
      {} as never,
      "why",
      false,
      async (_c, reason) => {
        called = reason;
        return ok(
          ErrorCode.Success,
          result(PromoteReleaseOutcomeVo.EscalatedWait),
        );
      },
    );
    assert.equal(called, "why");
    assert.ok(
      r.success &&
        r.data?.outcome.equals(PromoteReleasePrepareOutcomeVo.EscalatedWait),
    );
  });
});
