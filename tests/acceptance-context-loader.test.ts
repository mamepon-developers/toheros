import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as vo from "../core/entities/vo/index.ts";
import { AcceptanceContextLoader } from "../src/router/implement/stages/AcceptanceContextLoader.ts";

const REPO = new vo.RepositorySlug("o/r");

const build = (
  env: NodeJS.ProcessEnv,
  opts: { sender?: boolean; trusted?: boolean } = {},
) => {
  const trustCalls: unknown[] = [];
  let outcomeArgs: { actorTrusted: boolean } | null = null;
  const ev = {
    label: null,
    sender: opts.sender
      ? vo.ClientActorVo.fromPlain({ login: "dev", type: "User" })
      : null,
    issue: null,
    pullRequest: null,
  };
  const l = new AcceptanceContextLoader(
    {} as never,
    { resolveLatestStatus: () => null } as never,
    {
      resolveLockKey: (i: { issueNumber: vo.IssueNumber | null }) =>
        `lock-${i.issueNumber?.getValue()}`,
      evaluateTransition: (a: { actorTrusted: boolean }) => {
        outcomeArgs = a;
        return { outcome: "accept" };
      },
    } as never,
    {
      isTrustedActor: async (...a: unknown[]) => {
        trustCalls.push(a);
        return opts.trusted ?? false;
      },
    } as never,
    { repo: () => REPO, readEventPayload: () => ev } as never,
    {
      fetchIssue: async () => ({ dto: { labels: [] } }),
    } as never,
    {} as never,
    env,
    {} as never,
  );
  return { l, trustCalls, args: () => outcomeArgs };
};

describe("AcceptanceContextLoader", () => {
  it("Issue 番号が不明なら lockKey 解決エラー", async () => {
    const { l } = build({});
    await assert.rejects(
      l.resolveAcceptance({
        stage: "spec-writer",
        event: new vo.TransitionEventVo("issues.labeled"),
      }),
      /lockKey を解決できません/,
    );
  });
  it("未信頼 sender は ITrustPolicy 経由で actorTrusted=false になる", async () => {
    const { l, trustCalls, args } = build(
      { STAGE_ISSUE_NUMBER: "5" },
      { sender: true, trusted: false },
    );
    const r = await l.resolveAcceptance({
      stage: "spec-writer",
      event: new vo.TransitionEventVo("issues.labeled"),
    });
    assert.equal(r.lockKey as unknown, "lock-5");
    assert.equal(trustCalls.length, 1);
    assert.equal(args()?.actorTrusted, false);
  });
  it("sender 無しの内部イベントは信頼扱いで Permission API を呼ばない", async () => {
    const { l, trustCalls, args } = build({ STAGE_ISSUE_NUMBER: "5" });
    await l.resolveAcceptance({
      stage: "spec-writer",
      event: new vo.TransitionEventVo("workflow_dispatch"),
    });
    assert.equal(trustCalls.length, 0);
    assert.equal(args()?.actorTrusted, true);
  });
});
