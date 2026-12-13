import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientEventPayloadDto } from "../core/entities/dto/index.ts";
import {
  ClientActorVo,
  CollaboratorPermissionVo,
  EventActionVo,
  IssueNumber,
  LabelName,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { TrustPolicy } from "../src/router/implement/shared/TrustPolicy.ts";

const repo = new RepositorySlug("owner/repo");
const actor = (login: string, type = "User") =>
  ClientActorVo.fromPlain({ login, type });

const makePolicy = (
  perms: Record<string, CollaboratorPermissionVo | "throw">,
  comments: ReadonlyArray<{ readonly user?: ClientActorVo | null }> = [],
) => {
  const calls: string[] = [];
  const api = {
    getCollaboratorPermission: async (_r: RepositorySlug, login: string) => {
      calls.push(login);
      const v = perms[login] ?? CollaboratorPermissionVo.None;
      if (v === "throw") throw new Error("api failure");
      return v;
    },
    listComments: async () => comments,
  };
  const kanban = {
    isBotLogin: (login?: unknown, type?: unknown) =>
      String(type ?? "").toLowerCase() === "bot" ||
      String((login as { getValue?: () => string })?.getValue?.() ?? login)
        .toLowerCase()
        .endsWith("[bot]"),
  };
  const policy = new TrustPolicy(kanban as never, api as never);
  return { policy, calls };
};

const event = (over: Partial<ClientEventPayloadDto>): ClientEventPayloadDto =>
  ({
    action: null,
    label: null,
    sender: null,
    issue: null,
    pullRequest: null,
    defaultBranch: null,
    headCommitMessage: null,
    review: null,
    ...over,
  }) as ClientEventPayloadDto;

describe("TrustPolicy", () => {
  it("同一 (repository, login) の権限照会は API を 1 回だけ呼ぶ", async () => {
    const { policy, calls } = makePolicy({
      alice: CollaboratorPermissionVo.Write,
    });
    await policy.isTrustedActor(repo, actor("alice"));
    await policy.isTrustedActor(repo, actor("ALICE"));
    assert.deepEqual(calls, ["alice"]);
  });

  it("認可 Bot は権限照会なしで許可する", async () => {
    const { policy, calls } = makePolicy({});
    assert.equal(
      await policy.isTrustedActor(repo, actor("x[bot]", "Bot")),
      true,
    );
    assert.deepEqual(calls, []);
  });

  it("write 未満と login なしは除外する", async () => {
    const { policy } = makePolicy({
      w: CollaboratorPermissionVo.Write,
      r: CollaboratorPermissionVo.None,
    });
    const items = [{ user: actor("w") }, { user: actor("r") }, { user: null }];
    const out = await policy.filterTrusted(repo, items);
    assert.deepEqual(out, [items[0]]);
  });

  it("Permission API 例外時はフェイルクローズ（none）になる", async () => {
    const { policy } = makePolicy({ bob: "throw" });
    assert.equal(
      (await policy.lookupPermission(repo, "bob")).equals(
        CollaboratorPermissionVo.None,
      ),
      true,
    );
    assert.equal(await policy.isTrustedActor(repo, actor("bob")), false);
  });

  it("untrusted レビュー投稿者のトリガーは例外で拒否する", async () => {
    const { policy } = makePolicy({ ok: CollaboratorPermissionVo.Admin });
    const mk = (login: string) =>
      event({ review: { user: actor(login) } as never });
    await policy.assertTrustedReviewTrigger(repo, mk("ok"));
    await policy.assertTrustedReviewTrigger(repo, null);
    await assert.rejects(
      policy.assertTrustedReviewTrigger(repo, mk("evil")),
      /untrusted author "evil"/,
    );
  });

  it("labeled トリガーは対象ラベルと付与者権限で判定する", async () => {
    const { policy } = makePolicy({ ok: CollaboratorPermissionVo.Maintain });
    const mk = (label: string, login: string) =>
      event({
        action: EventActionVo.Labeled,
        label: new LabelName(label),
        sender: actor(login),
      });
    assert.match(
      (await policy.rejectUntrustedLabelTrigger(repo, null)) ?? "",
      /not a `labeled` event/,
    );
    assert.match(
      (await policy.rejectUntrustedLabelTrigger(repo, mk("other", "ok"))) ?? "",
      /Ignored label/,
    );
    assert.equal(
      await policy.rejectUntrustedLabelTrigger(
        repo,
        mk("auto-release:eligible", "ok"),
      ),
      null,
    );
    assert.match(
      (await policy.rejectUntrustedLabelTrigger(
        repo,
        mk("auto-release:eligible", "evil"),
      )) ?? "",
      /untrusted user "evil"/,
    );
  });

  it("listTrustedIssueComments は信頼済み投稿者のコメントのみ返す", async () => {
    const items = [{ user: actor("w") }, { user: actor("r") }];
    const { policy } = makePolicy({ w: CollaboratorPermissionVo.Write }, items);
    const out = await policy.listTrustedIssueComments(repo, new IssueNumber(1));
    assert.deepEqual(out, [items[0]]);
  });
});
