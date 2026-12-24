import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  type PatchArtifactDto,
  parseThinkResult,
  type RevisePrPrepareDto,
} from "../core/entities/dto/index.ts";
import { resolveRevisePrArtifactPaths } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  DisplayLocale,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  PositiveIntVo,
  PullRequestNumber,
  RepoCommandsVo,
  RepositorySlug,
  RevisePrPrepareOutcomeVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { RevisePrHandler } from "../src/handler/implement/RevisePrHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import {
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";

const A = "a".repeat(40);
const patch: PatchArtifactDto = {
  baseSha: CommitSha.of(A),
  patch: new TextVo("diff"),
  changedFiles: [new TextVo("src/a.ts")],
  modeChanges: [],
};
const prepared: RevisePrPrepareDto = {
  outcome: RevisePrPrepareOutcomeVo.Ready,
  iteration: new CountVo(1),
  maxIterations: new CountVo(3),
  feedbackMarkdown: new TextVo("fb"),
  expectedRemote: CommitSha.of(A),
  contextJson: new TextVo("{}"),
};

function build(
  opts: {
    pushFails?: boolean;
    pushError?: string;
    evaluate?: Record<string, unknown>;
    protectedHit?: boolean | string;
    gateError?: Error;
    hasChanges?: boolean;
  } = {},
) {
  const calls: string[] = [];
  const prComments: string[] = [];
  const statuses: string[] = [];
  const pub = {
    applyVerified: () => {
      calls.push("applyVerified");
      return CommitSha.of("c".repeat(40));
    },
    push: (_b: unknown, remote: CommitSha | null) => {
      calls.push(`push:${remote?.getValue()}`);
      if (opts.pushFails) throw new Error(opts.pushError ?? "stale info");
    },
  };
  const git = {
    checkoutBranch: () => calls.push("checkout"),
    checkoutCommit: () => calls.push("checkout"),
    remoteBranchSha: () => CommitSha.of(A),
    headSha: () => CommitSha.of(A),
    hasUncommittedChanges: () => opts.hasChanges ?? true,
    changedFiles: () => [
      typeof opts.protectedHit === "string"
        ? opts.protectedHit
        : opts.protectedHit
          ? ".github/x"
          : "src/a.ts",
    ],
    exportPatch: () => {
      calls.push("exportPatch");
      return patch;
    },
  };
  const shell = {
    setupPackageManager: () => {},
    run: (cmd: string) => {
      if (cmd.includes("git commit")) calls.push("commit");
    },
    runQualityGates: () => {
      calls.push("gates");
      if (opts.gateError) throw opts.gateError;
    },
  };
  const prMerge = {
    findProtectedPathChanges: () =>
      opts.protectedHit
        ? [
            typeof opts.protectedHit === "string"
              ? opts.protectedHit
              : ".github/x",
          ]
        : [],
    selectRevisionReplyTargetComments: () => [],
    buildRevisionSummaryComment: () => "s",
    sanitizeRevisionReplies: () => [],
    evaluateReviewRevision: () => ({
      shouldRevise: true,
      iteration: 1,
      maxIterations: 3,
      feedbackMarkdown: "fb",
      ...opts.evaluate,
    }),
  };
  const waits: string[] = [];
  const kanban = createMockKanbanPresenter({
    syncIssueLabels: async (req) => {
      statuses.push(req.status?.getValue() ?? "-");
    },
  });
  const issue = createMockIssuePresenter({
    extractUncheckedChecklist: () => [],
    addLabels: async () => {},
    postWaitComment: async (_r: unknown, _n: unknown, reason: string) => {
      waits.push(reason);
    },
    postComment: async () => {},
  });
  const prPresenter = createMockPullRequestPresenter({
    setAutoReleaseGateLabel: async () => {},
    clearAutoReleaseGateLabels: async () => {},
    postComment: async (_r: unknown, _p: unknown, body: string) => {
      prComments.push(body);
    },
    pushBranch: () => {
      calls.push("pushBranch");
    },
    replyToReviewComment: async () => {},
    requestReviewers: async () => {},
  });
  const claude = {
    runAgent: async () => {
      calls.push("runAgent");
    },
    runJson: async () => {
      calls.push("runJson");
      return {};
    },
  };
  const h = new RevisePrHandler(
    { buildPromptRepoConfigJson: () => "{}" } as never,
    prMerge as never,
    prMerge as never,
    {
      isBotLogin: () => false,
      formatHumanIssueComments: () => "",
    } as never,
    claude as never,
    issue as never,
    prPresenter as never,
    kanban as never,
    shell as never,
    {
      ...git,
      diffAgainst: () => "",
      changedFilesInLastCommit: () => [],
      diffLastCommit: () => "",
    } as never,
    pub as never,
    undefined,
    new StateTransitionLogic(),
    new BranchLogic(),
    new RiskLogic(new KanbanLogic()),
  );
  return { h, calls, waits, prComments, statuses };
}

const ctx = (linked: boolean, extra: Record<string, unknown> = {}) =>
  ({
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
    linkedIssue: linked
      ? {
          issueNumber: new IssueNumber(1),
          labels: [],
          title: new TextVo(""),
          body: new BodyVo(""),
          state: ItemStateVo.Open,
        }
      : null,
    config: {
      locale: DisplayLocale.Ja,
      packageManager: new TextVo("pnpm"),
      guardrails: {
        protectedGlobs: [
          new TextVo(".github/**"),
          new TextVo("core/entities/utility/ShellExecutor.ts"),
        ],
        maxReviewIterations: new PositiveIntVo(3),
      },
      commands: RepoCommandsVo.fromPlain({
        install: "",
        lint: "",
        typecheck: "",
        build: "",
        test: "",
        smokeTest: "",
      }),
      anthropic: { oidc: { toPlain: () => ({}) } },
      reviewers: [],
      language: new TextVo("Japanese"),
    },
    reviews: [],
    inlineComments: [],
    ...extra,
  }) as never;

describe("RevisePrHandler prepare / think / apply", () => {
  it("think は commit / push を行わずパッチを返す", async () => {
    const { h, calls } = build();
    const res = await h.think(ctx(false), prepared);
    assert.equal(res.success, true);
    assert.ok(calls.includes("exportPatch"));
    assert.ok(
      !calls.some((c) => c.startsWith("push") || c === "applyVerified"),
    );
  });
  it("apply は expectedRemote を渡して push する", async () => {
    const { h, calls } = build();
    const res = await h.apply(ctx(false), prepared, patch);
    assert.equal(res.success, true);
    assert.ok(calls.includes(`push:${A}`));
  });
  it("apply は push 失敗（lease 以外）時に fail し Wait 通知する", async () => {
    const { h, waits } = build({ pushFails: true, pushError: "network down" });
    const res = await h.apply(ctx(true), prepared, patch);
    assert.equal(res.success, false);
    assert.equal(waits.length, 1);
  });
  it("apply は保護パス変更を commit 前に拒否する", async () => {
    const { h, calls, waits, prComments } = build({
      protectedHit: "core/entities/utility/ShellExecutor.ts",
    });
    const res = await h.apply(ctx(true), prepared, patch);
    assert.equal(res.success, false);
    assert.ok(!calls.includes("applyVerified"));
    assert.match(
      res.message ?? "",
      /Refusing to push changes to protected paths: core\/entities\/utility\/ShellExecutor\.ts/,
    );
    assert.match(
      waits[0] ?? "",
      /Refusing to push changes to protected paths: core\/entities\/utility\/ShellExecutor\.ts/,
    );
    assert.equal(prComments.length, 0);
  });

  it("handle は品質ゲート失敗時も非保護変更を push し、PR コメントと Wait コメントに失敗末尾を残す", async () => {
    const dir = mkdtempSync(join(tmpdir(), "revise-gate-tail-"));
    try {
      const gateError = new Error(
        `Command failed (exit 1): pnpm test\n--- output (tail) ---\nHEAD_${"x".repeat(3200)}_AssertionError: boom`,
      );
      const { h, calls, waits, prComments, statuses } = build({ gateError });
      const thinkRes = await h.think(
        ctx(true, { artifactDir: new TextVo(dir) }),
        prepared,
      );
      assert.equal(thinkRes.success, true);
      const paths = resolveRevisePrArtifactPaths(dir);
      const rawPatch = JSON.parse(readFileSync(paths.patchPath, "utf8")) as {
        qualityGateErrorMessage?: string | null;
      };
      const parsedThink = parseThinkResult(
        JSON.parse(readFileSync(paths.thinkResultPath, "utf8")),
      );
      assert.ok(parsedThink.success && parsedThink.data);
      const res = await h.apply(
        ctx(true, {
          artifactDir: new TextVo(dir),
          thinkResult: parsedThink.data,
          qualityGateErrorMessage: rawPatch.qualityGateErrorMessage
            ? new TextVo(rawPatch.qualityGateErrorMessage)
            : null,
        }),
        prepared,
        patch,
      );
      assert.equal(res.success, false);
      assert.ok(calls.includes("applyVerified"));
      assert.ok(calls.includes(`push:${A}`));
      assert.equal(statuses.includes(KanbanStatus.InReview.getValue()), false);
      assert.equal(statuses.at(-1), KanbanStatus.Wait.getValue());
      assert.equal(prComments.length, 0);
      assert.ok(waits[0]?.includes("AssertionError: boom"));
      assert.equal(waits[0]?.includes("HEAD_"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("3-job think -> apply でも品質ゲート失敗出力を引き継ぎ、push して PR コメントと Wait コメントに残す", async () => {
    const dir = mkdtempSync(join(tmpdir(), "revise-gate-fail-"));
    try {
      const gateError = new Error(
        "Command failed (exit 1): pnpm lint:check\n--- output (tail) ---\nbiome error: unexpected var",
      );
      const { h, calls, waits, prComments, statuses } = build({ gateError });
      const thinkRes = await h.think(
        ctx(true, { artifactDir: new TextVo(dir) }),
        prepared,
      );
      assert.equal(thinkRes.success, true);
      assert.equal(calls.includes("runJson"), false);

      const paths = resolveRevisePrArtifactPaths(dir);
      const rawPatch = JSON.parse(readFileSync(paths.patchPath, "utf8")) as {
        qualityGateErrorMessage?: string | null;
      };
      const parsedThink = parseThinkResult(
        JSON.parse(readFileSync(paths.thinkResultPath, "utf8")),
      );
      assert.ok(parsedThink.success && parsedThink.data);
      assert.match(
        rawPatch.qualityGateErrorMessage ?? "",
        /biome error: unexpected var/,
      );

      const applyRes = await h.apply(
        ctx(true, {
          artifactDir: new TextVo(dir),
          thinkResult: parsedThink.data,
          qualityGateErrorMessage: rawPatch.qualityGateErrorMessage
            ? new TextVo(rawPatch.qualityGateErrorMessage)
            : null,
        }),
        prepared,
        patch,
      );
      assert.equal(applyRes.success, false);
      assert.ok(calls.includes(`push:${A}`));
      assert.equal(statuses.at(-1), KanbanStatus.Wait.getValue());
      assert.equal(prComments.length, 0);
      assert.ok(waits[0]?.includes("biome error: unexpected var"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("RevisePrHandler prepare の Read-Only 化と apply の状態再読込 (#729)", () => {
  const latest = (over: Record<string, unknown> = {}) => ({
    reloadLatestState: async () => ({
      prState: ItemStateVo.Open,
      headSha: CommitSha.of(A),
      linkedIssue: {
        issueNumber: new IssueNumber(1),
        labels: [],
        title: new TextVo(""),
        body: new BodyVo(""),
        state: ItemStateVo.Open,
        status: KanbanStatus.InReview,
      },
      ...over,
    }),
  });

  it("prepare は外部書き込みを一切行わず lockKey を返す", async () => {
    const { h, statuses, waits, prComments } = build();
    const res = await h.prepare(ctx(true));
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "ready");
    assert.equal(res.data.lockKey?.getValue(), "toheros-o/r-issue-1");
    assert.equal(res.data.parentIssueNumber?.getValue(), 1);
    assert.deepEqual(statuses, []);
    assert.deepEqual(waits, []);
    assert.deepEqual(prComments, []);
  });

  it("手直し回数上限超過は prepare が escalated_wait を返すだけで書き込まず、apply が Wait 退避する", async () => {
    const { h, statuses, waits } = build({
      evaluate: {
        shouldRevise: false,
        escalateToWait: true,
        reason: "limit",
      },
    });
    const c = ctx(true, latest());
    const res = await h.prepare(c);
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "escalated_wait");
    assert.deepEqual(statuses, []);
    assert.deepEqual(waits, []);
    const applied = await h.apply(c, res.data, patch);
    assert.equal(
      applied.success && applied.data?.outcome.getValue(),
      "escalated_wait",
    );
    assert.deepEqual(statuses, ["wait"]);
    assert.equal(waits.length, 1);
  });

  for (const [name, over] of [
    ["PR が Closed", { prState: ItemStateVo.Closed }],
    ["head SHA が変化", { headSha: CommitSha.of("b".repeat(40)) }],
  ] as const) {
    it(`apply は ${name}なら skipped_stale_state で書き込まず終了する`, async () => {
      const { h, calls, statuses, waits } = build();
      const res = await h.apply(ctx(true, latest(over)), prepared, patch);
      assert.equal(
        res.success && res.data?.outcome.getValue(),
        "skipped_stale_state",
      );
      assert.deepEqual(statuses, []);
      assert.deepEqual(waits, []);
      assert.ok(!calls.includes("applyVerified"));
    });
  }

  it("apply は紐付き Issue が Wait なら skipped_stale_state で Wait 上書きしない", async () => {
    const { h, statuses, waits } = build({
      evaluate: { escalateToWait: true },
    });
    const c = ctx(
      true,
      latest({
        linkedIssue: {
          issueNumber: new IssueNumber(1),
          labels: [],
          title: new TextVo(""),
          body: new BodyVo(""),
          state: ItemStateVo.Open,
          status: KanbanStatus.Wait,
        },
      }),
    );
    const res = await h.apply(c, prepared, patch);
    assert.equal(
      res.success && res.data?.outcome.getValue(),
      "skipped_stale_state",
    );
    assert.deepEqual(statuses, []);
    assert.deepEqual(waits, []);
  });

  it("apply は push 成功後に InProgress を付与し、lease 不一致は非破壊スキップする", async () => {
    const ok1 = build();
    const res = await ok1.h.apply(ctx(true, latest()), prepared, patch);
    assert.equal(res.success && res.data?.outcome.getValue(), "revised");
    assert.equal(ok1.statuses[0], "inprogress");
    assert.ok(ok1.calls.includes(`push:${A}`));

    const bad = build({
      pushFails: true,
      pushError: "! [rejected] (stale info)",
    });
    const skipped = await bad.h.apply(ctx(true, latest()), prepared, patch);
    assert.equal(
      skipped.success && skipped.data?.outcome.getValue(),
      "skipped_stale_state",
    );
    assert.deepEqual(bad.statuses, []);
    assert.deepEqual(bad.waits, []);
  });
});
