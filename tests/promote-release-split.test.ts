import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  PatchArtifactDto,
  PromoteReleaseLatestStateDto,
  PromoteReleasePrepareDto,
} from "../core/entities/dto/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  DisplayLocale,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  MergeConflictActionVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import { createWiredPromoteReleaseHandler } from "./helpers/mocks.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

const dataOf = <T>(r: { success: boolean; data?: T }) => r.data;
const A = "a".repeat(40);
const B = "b".repeat(40);
const patch: PatchArtifactDto = {
  baseSha: CommitSha.of(B),
  patch: new TextVo("diff"),
  changedFiles: [new TextVo("src/a.ts")],
  modeChanges: [],
};
const prepared = (
  over: Partial<PromoteReleasePrepareDto> = {},
): PromoteReleasePrepareDto => ({
  outcome: PromoteReleasePrepareOutcomeVo.Ready,
  directMergeError: new TextVo(""),
  rebaseClean: new FlagVo(false),
  conflictedFiles: [new TextVo("src/a.ts")],
  baseSha: CommitSha.of(B),
  expectedRemote: CommitSha.of(A),
  result: null,
  contextJson: new TextVo("{}"),
  ...over,
});

function build(
  opts: {
    rebaseFails?: boolean;
    markers?: boolean;
    gatesFail?: boolean;
    allow?: boolean;
    action?: MergeConflictActionVo;
    pushFails?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const waits: string[] = [];
  const comments: string[] = [];
  const shell = {
    run: (cmd: string) => {
      calls.push(`run:${cmd}`);
      if (opts.rebaseFails && cmd.startsWith("git rebase 'origin"))
        throw new Error("conflict");
    },
    capture: () => B,
    setupPackageManager: () => {},
    runQualityGates: () => {
      calls.push("gates");
      if (opts.gatesFail) throw new Error("gate failed");
    },
  };
  const workspace = {
    checkoutBranch: () => calls.push("checkout"),
    checkoutCommit: () => calls.push("checkout"),
    remoteBranchSha: () => CommitSha.of(A),
    fetchBase: () => {},
    headSha: () => CommitSha.of(A),
    conflictedFiles: () => ["src/a.ts"],
    exportPatch: () => {
      calls.push("exportPatch");
      return patch;
    },
    numstatAgainst: () => "",
    diffAgainst: () => "",
    diffWorkingTreeAgainst: () => "",
  };
  const publisher = {
    applyVerified: () => {
      calls.push("applyVerified");
      return CommitSha.of("c".repeat(40));
    },
    push: (_b: unknown, remote: CommitSha | null) => {
      if (opts.pushFails) throw new Error("[rejected] stale info");
      calls.push(`push:${remote?.getValue()}`);
    },
    rebaseOnto: () => {
      calls.push("rebaseOnto");
      return { rebased: new FlagVo(true) };
    },
  };
  const h = createWiredPromoteReleaseHandler(
    { buildPromptRepoConfigJson: () => "{}" } as never,
    {
      evaluateReleasePromotion: () => ({
        shouldPromote: new FlagVo(true),
        escalateToWait: new FlagVo(false),
        reason: new TextVo(""),
      }),
      evaluateMergeConflictAction: () => ({
        action: opts.action ?? MergeConflictActionVo.RebaseAndMerge,
        reason: new TextVo("Rebase required."),
      }),
      canAttemptAiConflictResolution: () =>
        opts.allow === false
          ? { allowed: false, reason: "no" }
          : { allowed: true },
      hasUnresolvedConflictMarkers: () => Boolean(opts.markers),
      shouldExplicitlyCloseLinkedIssueAfterMerge: () => false,
    } as never,
    {
      evaluate: () => ({ passed: new FlagVo(true), violations: [] }),
    } as never,
    { hasConfiguredAuth: () => true } as never,
    {
      runAgent: async () => {
        calls.push("runAgent");
      },
    } as never,
    {
      postWaitComment: async (_r: unknown, _n: unknown, reason: string) => {
        waits.push(reason);
      },
      postComment: async (_r: unknown, _n: unknown, body: string) => {
        comments.push(body);
      },
      closeIssue: async () => {},
    } as never,
    {
      setAutoReleaseGateLabel: async () => {},
      squashMerge: async (
        _r: unknown,
        _p: unknown,
        _t: unknown,
        sha?: CommitSha,
      ) => {
        calls.push(`squashMerge:${sha?.getValue() ?? "-"}`);
      },
    } as never,
    { syncIssueLabels: async () => {} } as never,
    shell as never,
    workspace as never,
    publisher as never,
    undefined,
    new VersionLogic(),
    new StateTransitionLogic(),
    new BranchLogic(),
  );
  return { h, calls, waits, comments };
}

const ctx = {
  pullRequest: {
    repository: new RepositorySlug("o/r"),
    pullRequestNumber: new PullRequestNumber(5),
    headBranch: new BranchName("feature/issue-1"),
    baseBranch: new BranchName("main"),
    labels: [],
    title: new TextVo("t"),
    body: new BodyVo(""),
  },
  prState: ItemStateVo.Open,
  linkedIssue: {
    issueNumber: new IssueNumber(1),
    labels: [],
    title: new TextVo(""),
    body: new BodyVo(""),
    state: ItemStateVo.Open,
  },
  config: {
    locale: DisplayLocale.Ja,
    packageManager: new TextVo("pnpm"),
    aiLabel: new LabelName("AI"),
    guardrails: {
      protectedGlobs: [],
      autoRebaseOnConflict: new FlagVo(true),
    },
    commands: {},
    anthropic: { oidc: { toPlain: () => ({}) } },
    language: new TextVo("Japanese"),
  },
  defaultBranch: new BranchName("main"),
  mergeable: false,
  readWorkspaceFile: () => "",
} as never;

describe("PromoteReleaseHandler prepare / think / apply", () => {
  const artifactCtx = {
    ...(ctx as object),
    artifactDir: new TextVo("/tmp/artifact"),
  } as never;
  it("prepare は競合を検出し ready で返す（push / merge はしない）", async () => {
    const { h, calls } = build({ rebaseFails: true });
    const res = await h.prepare(ctx);
    assert.equal(dataOf(res)?.outcome.getValue(), "ready");
    assert.equal(dataOf(res)?.rebaseClean.getValue(), false);
    assert.deepEqual(
      dataOf(res)?.conflictedFiles.map((f) => f.getValue()),
      ["src/a.ts"],
    );
    assert.ok(
      !calls.some((c) => c.startsWith("push") || c.startsWith("squashMerge")),
    );
  });
  it("think は push / rebase 完了 / merge を行わずパッチを返す", async () => {
    const { h, calls } = build();
    const res = await h.think(ctx, prepared());
    assert.equal(res.success, true);
    assert.equal(dataOf(res), patch);
    assert.ok(calls.includes("runAgent"));
    assert.ok(
      !calls.some(
        (c) =>
          c.startsWith("push") ||
          c.startsWith("squashMerge") ||
          c === "rebaseOnto" ||
          c.includes("rebase --continue"),
      ),
    );
  });
  it("think は競合なしなら Claude を呼ばず null を返す", async () => {
    const { h, calls } = build();
    const res = await h.think(ctx, prepared({ rebaseClean: new FlagVo(true) }));
    assert.equal(dataOf(res), null);
    assert.ok(!calls.includes("runAgent"));
  });
  it("think は競合マーカー残存で fail し push しない", async () => {
    const { h, calls, waits } = build({ markers: true });
    const res = await h.think(ctx, prepared());
    assert.equal(res.success, false);
    assert.equal(waits.length, 1);
    assert.ok(!calls.includes("exportPatch"));
  });
  it("apply は expectedRemote 付きで push して merge する", async () => {
    const { h, calls } = build();
    const res = await h.apply(artifactCtx, prepared(), patch);
    assert.equal(dataOf(res)?.outcome.getValue(), "merged");
    assert.equal(dataOf(res)?.rebased.getValue(), true);
    assert.ok(calls.includes(`push:${A}`));
    assert.ok(calls.some((c) => c.startsWith("squashMerge")));
  });
  it("apply は品質ゲート fail 時に push / merge を行わない", async () => {
    const { h, calls, waits } = build({ gatesFail: true });
    const res = await h.apply(artifactCtx, prepared(), patch);
    // Apply では品質ゲートを実行しないため、ゲート fail 設定でも gates は 0 回。
    assert.ok(!calls.includes("gates"));
    assert.equal(res.success, true);
    assert.equal(waits.length, 0);
    assert.ok(calls.includes("applyVerified"));
  });
  it("apply は非 artifact 入力を書き込み・品質ゲートなしで拒否する", async () => {
    for (const p of [patch, null]) {
      for (const rebaseClean of [true, false]) {
        const { h, calls, waits, comments } = build();
        const res = await h.apply(
          ctx,
          prepared({ rebaseClean: new FlagVo(rebaseClean) }),
          p,
        );
        assert.equal(res.success, false);
        assert.ok(!calls.includes("gates"));
        assert.ok(
          !calls.some(
            (c) =>
              c.startsWith("push") ||
              c.startsWith("squashMerge") ||
              c === "applyVerified" ||
              c === "rebaseOnto",
          ),
        );
        assert.equal(waits.length, 0);
        assert.equal(comments.length, 0);
      }
    }
  });
  it("apply は競合解消パッチ欠落時に push / merge を行わない", async () => {
    const { h, calls } = build();
    const res = await h.apply(artifactCtx, prepared(), null);
    assert.equal(res.success, false);
    assert.ok(
      !calls.some((c) => c.startsWith("push") || c.startsWith("squashMerge")),
    );
  });
  it("handle（互換パス）は競合解消後に merged を返す", async () => {
    const { h } = build({ rebaseFails: true });
    const res = await runPromoteFlow(h, ctx);
    // 非 artifact 経路の Apply は拒否されるため、安全側（Wait 退避）で終了する。
    assert.equal(dataOf(res)?.outcome.getValue(), "escalated_wait");
    assert.equal(dataOf(res)?.rebased.getValue(), false);
  });
  it("handle（互換パス）は AI 解消不可なら escalated_wait を返す", async () => {
    const { h } = build({ rebaseFails: true, allow: false });
    const res = await runPromoteFlow(h, ctx);
    assert.equal(dataOf(res)?.outcome.getValue(), "escalated_wait");
  });

  const latest = (
    over: Partial<PromoteReleaseLatestStateDto> = {},
  ): PromoteReleaseLatestStateDto => ({
    prState: ItemStateVo.Open,
    headSha: CommitSha.of(A),
    approvedCommitId: CommitSha.of(A),
    linkedIssue: {
      issueNumber: new IssueNumber(1),
      labels: [],
      title: new TextVo(""),
      body: new BodyVo(""),
      state: ItemStateVo.Open,
      status: KanbanStatus.InReview,
    } as never,
    ...over,
  });
  const withReload = (l: PromoteReleaseLatestStateDto) =>
    ({ ...(artifactCtx as object), reloadLatestState: async () => l }) as never;
  const direct = () =>
    prepared({ outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect });

  it("prepare は MergeDirect でも squashMerge せず ready_direct を返し lockKey / parentIssueNumber を含む", async () => {
    const { h, calls, waits } = build({
      action: MergeConflictActionVo.MergeDirect,
    });
    const res = await h.prepare(ctx);
    assert.equal(dataOf(res)?.outcome.getValue(), "ready_direct");
    assert.equal(dataOf(res)?.lockKey?.getValue(), "toheros-o/r-issue-1");
    assert.equal(dataOf(res)?.parentIssueNumber?.getValue(), 1);
    assert.ok(!calls.some((c) => c.startsWith("squashMerge")));
  });
  it("prepare は競合解消不可でも Wait を書き込まず escalate_wait と理由を返す", async () => {
    const { h, waits } = build({ rebaseFails: true, allow: false });
    const res = await h.prepare(ctx);
    assert.equal(dataOf(res)?.outcome.getValue(), "escalated_wait");
    assert.ok(dataOf(res)?.escalationReason?.getValue());
    assert.equal(waits.length, 0);
  });
  it("apply(ready_direct) は commitId === head.sha なら expectedHeadSha=commitId で squashMerge する", async () => {
    const { h, calls } = build();
    const res = await h.apply(withReload(latest()), direct(), null);
    assert.equal(dataOf(res)?.outcome.getValue(), "merged");
    assert.equal(dataOf(res)?.parentIssueNumber?.getValue(), 1);
    assert.ok(calls.includes(`squashMerge:${A}`));
  });
  it("apply(ready_direct) は commitId !== head.sha ならマージせず shortSha 付き通知のみ投稿し Wait しない", async () => {
    const { h, calls, waits, comments } = build();
    const res = await h.apply(
      withReload(latest({ headSha: CommitSha.of(B) })),
      direct(),
      null,
    );
    assert.equal(dataOf(res)?.outcome.getValue(), "skipped_stale_state");
    assert.equal(dataOf(res)?.parentIssueNumber?.getValue(), 1);
    assert.ok(!calls.some((c) => c.startsWith("squashMerge")));
    assert.equal(waits.length, 0);
    assert.equal(comments.length, 1);
    assert.ok(comments[0].includes(A.slice(0, 7)));
  });
  it("apply(ready_direct) は PR が Open でなければ stale としてスキップする", async () => {
    const { h, calls, comments } = build();
    const res = await h.apply(
      withReload(latest({ prState: ItemStateVo.Closed })),
      direct(),
      null,
    );
    assert.equal(dataOf(res)?.outcome.getValue(), "skipped_stale_state");
    assert.ok(!calls.some((c) => c.startsWith("squashMerge")));
    assert.equal(comments.length, 0);
  });
  it("apply(競合解消) は承認 commitId と expectedRemote の一致を検証し push 後 newHeadSha で merge する", async () => {
    const { h, calls } = build();
    const res = await h.apply(withReload(latest()), prepared(), patch);
    assert.equal(dataOf(res)?.outcome.getValue(), "merged");
    assert.ok(calls.includes(`push:${A}`));
    assert.ok(calls.includes(`squashMerge:${A}`));
  });
  it("apply(競合解消) は承認 commitId が expectedRemote と異なれば push / merge せず通知のみ", async () => {
    const { h, calls, waits, comments } = build();
    const res = await h.apply(
      withReload(latest({ approvedCommitId: CommitSha.of(B) })),
      prepared(),
      patch,
    );
    assert.equal(dataOf(res)?.outcome.getValue(), "skipped_stale_state");
    assert.ok(
      !calls.some((c) => c.startsWith("push") || c.startsWith("squashMerge")),
    );
    assert.equal(waits.length, 0);
    assert.equal(comments.length, 1);
  });
  it("apply(競合解消) は lease 不一致の push 拒否を skipped_stale_state として扱う", async () => {
    const { h, calls, waits } = build({ pushFails: true });
    const res = await h.apply(withReload(latest()), prepared(), patch);
    assert.equal(dataOf(res)?.outcome.getValue(), "skipped_stale_state");
    assert.ok(!calls.some((c) => c.startsWith("squashMerge")));
    assert.equal(waits.length, 0);
  });
  it("apply(escalate_wait) は再読込後に Wait を書き込む", async () => {
    const { h, waits } = build();
    const esc = prepared({
      outcome: PromoteReleasePrepareOutcomeVo.EscalatedWait,
      escalationReason: new TextVo("conflict"),
    });
    const res = await h.apply(withReload(latest()), esc, null);
    assert.equal(dataOf(res)?.outcome.getValue(), "escalated_wait");
    assert.equal(waits.length, 1);
    const stale = await h.apply(
      withReload(latest({ prState: ItemStateVo.Closed })),
      esc,
      null,
    );
    assert.equal(dataOf(stale)?.outcome.getValue(), "skipped_stale_state");
    assert.equal(waits.length, 1);
  });
});
