import "reflect-metadata";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  type IssueContextDto,
  type KanbanLabelSyncRequestDto,
  type PatchArtifactDto,
  parseThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
} from "../core/entities/dto/index.ts";
import {
  resolveImplementArtifactPaths,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  ThinkResultStatusVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildApplyContainer, buildThinkContainer } from "../src/di.config.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
  IImplementThinkHandler,
  ImplementContextDto,
} from "../src/handler/interfaces/IImplementHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { runImplementFlow } from "./helpers/implementFlow.ts";

import {
  createImplementContext,
  createMockGitWorkspace,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";

const BASE_SHA = "a".repeat(40);
const COMMIT_SHA = "c".repeat(40);
const VALID_PATCH =
  "diff --git a/src/foo.ts b/src/foo.ts\nindex 1111111..2222222 100644\n--- a/src/foo.ts\n+++ b/src/foo.ts\n@@ -1 +1,2 @@\n export const x = 1;\n+export const y = 2;\n";

function buildHarness(opts?: {
  patchText?: string;
  changedFiles?: string[];
  agentError?: string;
  acceptanceError?: string;
  hasChanges?: boolean;
  acceptance?: { verified_indices: number[]; unmet_required_indices: number[] };
  issueBody?: string;
  checklistItems?: { index: number; text: string; details: string }[];
  env?: NodeJS.ProcessEnv;
  pushError?: string;
  gate1Reject?: boolean;
  parent?: { number: number; crossRepo: boolean };
  branches?: { issue?: string; childIssue?: string; projectBase?: string };
}) {
  const c = buildApplyContainer(opts?.env ?? {});
  c.rebind(DI_TYPES.VersionLogic).toConstantValue(undefined as never);
  const log = {
    shell: [] as string[],
    claude: [] as string[],
    githubWrites: [] as string[],
    git: [] as string[],
    prComments: [] as string[],
    prGateLabels: [] as boolean[],
    updatedBodies: [] as string[],
    waitReasons: [] as string[],
    jsonRequests: [] as Parameters<IClaudeRepository["runJson"]>[0][],
  };
  const artifact: PatchArtifactDto = {
    baseSha: CommitSha.of(BASE_SHA),
    patch: new TextVo(opts?.patchText ?? VALID_PATCH),
    changedFiles: (opts?.changedFiles ?? ["src/foo.ts"]).map(
      (f) => new TextVo(f),
    ),
    modeChanges: [],
  };
  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: (cmd) => {
        log.shell.push(`run:${cmd}`);
      },
      captureFn: (cmd) => {
        log.shell.push(`cap:${cmd}`);
        return "";
      },
    }),
  );
  c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runAgent: async (req) => {
      log.claude.push(`agent:${req.promptFileName?.getValue()}`);
      if (opts?.agentError) throw new Error(opts.agentError);
    },
    runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
      const promptName = req.promptFileName?.getValue();
      log.claude.push(`json:${promptName}`);
      log.jsonRequests.push(req);
      if (promptName === "acceptance-checker.md" && opts?.acceptanceError) {
        throw new Error(opts.acceptanceError);
      }
      return (opts?.acceptance ?? {
        verified_indices: [0],
        unmet_required_indices: [],
      }) as T;
    },
  });
  c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
    createMockGitWorkspace({
      checkoutBranch: (_b, w, from) => {
        log.git.push(`checkout:${w.getValue()}:${from}`);
      },
      checkoutCommit: (sha, branch) => {
        const b =
          typeof branch === "string" ? branch : (branch?.getValue() ?? "");
        log.git.push(`checkoutCommit:${b}:${sha.getValue().slice(0, 7)}`);
      },
      remoteBranchSha: () => null,
      diffAgainst: () => VALID_PATCH,
      diffWorkingTreeAgainst: () => VALID_PATCH,
      changedFiles: () => artifact.changedFiles.map((f) => f.getValue()),
      fetchBase: () => {},
      diffLastCommit: () => VALID_PATCH,
      changedFilesInLastCommit: () =>
        artifact.changedFiles.map((f) => f.getValue()),
      numstatAgainst: () => "1\t0\tsrc/foo.ts",
      conflictedFiles: () => [],
      hasUncommittedChanges: () => opts?.hasChanges ?? true,
      headSha: () => CommitSha.of(BASE_SHA),
      exportPatch: () => {
        log.git.push("exportPatch");
        return artifact;
      },
    }),
  );
  c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
    applyVerified: () => {
      log.git.push("applyVerified");
      return CommitSha.of(COMMIT_SHA);
    },
    push: (branch, expected, pushOpts) => {
      if (opts?.pushError) throw new Error(opts.pushError);
      log.git.push(`pushOpts:newBranch=${pushOpts?.expectNewBranch ?? false}`);
      log.git.push(`push:${branch.getValue()}:${expected?.getValue() ?? "-"}`);
    },
    rebaseOnto: () => {
      throw new Error("unexpected rebaseOnto");
    },
  });
  c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
    createMockKanbanPresenter({
      ensureLabel: async () => {},
      syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
        log.githubWrites.push(`kanban:${req.status?.getValue() ?? "-"}`);
      },
      syncIssueKanban: async () => ({ projectItemId: "P1" }),
    }),
  );
  const checklistItems = opts?.checklistItems ?? [
    { index: 0, text: "AC1", details: "" },
  ];
  c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
    createMockIssuePresenter({
      extractUncheckedChecklist: () =>
        checklistItems.map((c) => ({
          index: new CountVo(c.index),
          text: new TextVo(c.text),
          details: new TextVo(c.details),
        })),
      applyVerifiedChecklist: (md: string, indices: readonly number[]) =>
        indices.reduce((acc, idx) => {
          const item = checklistItems.find((c) => c.index === idx);
          return item
            ? acc.replace(`- [ ] ${item.text}`, `- [x] ${item.text}`)
            : acc;
        }, md),
      upsertPullRequestSection: (md: string, url: string) =>
        `${md}\nPR: ${url}`,
      updateIssueBody: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        b: string,
      ) => {
        log.githubWrites.push("issue:updateBody");
        log.updatedBodies.push(b);
      },
      postWaitComment: async (
        _r: RepositorySlug,
        _n: IssueNumber,
        reason: string,
      ) => {
        log.githubWrites.push("issue:postWait");
        log.waitReasons.push(reason);
      },
      postComment: async () => {
        log.githubWrites.push("issue:postComment");
      },
      addLabels: async () => {},
      removeAiLabel: async () => {},
      linkChildPullRequestToParent: async () => {},
    }),
  );
  c.rebind<IPullRequestPresenter>(
    DI_TYPES.PullRequestPresenter,
  ).toConstantValue(
    createMockPullRequestPresenter({
      clearAutoReleaseGateLabels: async () => {
        log.githubWrites.push("pr:clearGate");
      },
      setAutoReleaseGateLabel: async (
        _r: RepositorySlug,
        _p: PullRequestNumber,
        eligible: boolean,
      ) => {
        log.githubWrites.push(`pr:gate:${eligible}`);
        log.prGateLabels.push(eligible);
      },
      postComment: async (
        _r: RepositorySlug,
        _p: PullRequestNumber,
        body: string,
      ) => {
        log.githubWrites.push("pr:comment");
        log.prComments.push(body);
      },
      renderIssuePr: () => ({
        title: new TitleVo("feat: #471"),
        body: new BodyVo("Refs #471"),
      }),
      createOrUpdatePullRequest: async () => {
        log.githubWrites.push("pr:upsert");
        return {
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(700),
            htmlUrl: new TextVo("https://github.com/o/r/pull/700"),
          },
          conflictReason: null,
        };
      },
      syncVersionLabel: async () => {},
      addLabels: async () => {
        log.githubWrites.push("pr:addLabels");
      },
      requestReviewers: async () => {
        log.githubWrites.push("pr:reviewers");
      },
      replyToReviewComment: async () => {},
      pushBranch: () => {
        log.git.push("legacyPushBranch");
      },
    }),
  );

  const repo = new RepositorySlug("mamepon-developers/toheros");
  const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    reviewers: ["alice"],
    ...(opts?.branches ? { branches: opts.branches } : {}),
  });
  const issue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(471),
    state: ItemStateVo.Open,
    title: new TextVo("Split ImplementHandler"),
    body: new BodyVo(opts?.issueBody ?? "- [ ] AC1"),
    labels: [
      new LabelName("AI"),
      new LabelName(opts?.gate1Reject ? "impact:high" : "impact:low"),
      new LabelName(opts?.gate1Reject ? "severity:high" : "severity:low"),
      new LabelName("status:ready"),
    ],
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
    ...(opts?.parent
      ? { parentInDifferentRepository: new FlagVo(opts.parent.crossRepo) }
      : {}),
  };
  const makeCtx = (
    artifactDir?: string,
    latest?: Partial<IssueContextDto>,
  ): ImplementContextDto =>
    createImplementContext({
      issue,
      config,
      defaultBranch: new BranchName("develop"),
      artifactDir,
      ...(opts?.parent
        ? {
            parentIssueNumber: new IssueNumber(opts.parent.number),
            parentLabels: [new LabelName("status:taskgroup")],
            projectBranchExists: true,
          }
        : {}),
      ...(latest
        ? { reloadLatestIssue: async () => ({ ...issue, ...latest }) }
        : {}),
    });
  return {
    c,
    log,
    artifact,
    makeCtx,
    handler: c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
    thinkOnly: c.get<IImplementThinkHandler>(DI_TYPES.ImplementThinkHandler),
    applyOnly: c.get<IImplementApplyHandler>(DI_TYPES.ImplementApplyHandler),
  };
}

describe("ImplementHandler prepare / think / apply split (#471)", () => {
  it("think は GitHub 書き込み・commit・push を行わず PatchArtifactDto と結果 JSON のみを出力する", async () => {
    const dir = mkdtempSync(join(tmpdir(), "impl-split-"));
    try {
      const h = buildHarness();
      const ctx = h.makeCtx(dir);
      const prep = await h.handler.prepare(ctx);
      assert.ok(prep.success && prep.data);
      assert.equal(prep.data.outcome.getValue(), "ready");

      h.log.githubWrites.length = 0;
      h.log.git.length = 0;
      const thought = await h.thinkOnly.think(ctx, prep.data);
      assert.ok(thought.success && thought.data);

      assert.deepEqual(h.log.githubWrites, []);
      assert.deepEqual(h.log.git, ["exportPatch"]);
      assert.equal(thought.data.artifact.baseSha.getValue(), BASE_SHA);
      assert.equal(
        parseThinkResult(JSON.parse(thought.data.resultJson.getValue()))
          .success,
        true,
      );

      const paths = resolveImplementArtifactPaths(dir);
      assert.ok(existsSync(paths.contextPath));
      assert.ok(existsSync(paths.patchPath));
      assert.ok(existsSync(paths.thinkResultPath));
      assert.equal(
        parseThinkResult(
          JSON.parse(readFileSync(paths.thinkResultPath, "utf8")),
        ).success,
        true,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("apply は shell / Claude を一切実行せず、検証済みパッチを commit・push して PR を更新する", async () => {
    const h = buildHarness();
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const thought = await h.handler.think(ctx, prep.data);
    assert.ok(thought.success && thought.data);

    h.log.shell.length = 0;
    h.log.claude.length = 0;
    h.log.git.length = 0;
    const applied = await h.applyOnly.apply(ctx, prep.data, thought.data);
    assert.equal(
      applied.success && applied.data?.outcome.getValue(),
      "implemented",
    );
    assert.deepEqual(h.log.shell, []);
    assert.deepEqual(h.log.claude, []);
    assert.ok(h.log.git.includes("applyVerified"));
    assert.ok(h.log.git.some((g) => g.startsWith("push:ai/issue-471:")));
  });

  it("apply は PatchVerificationLogic の fail 時に commit / push を行わず PR コメント・ラベルと Wait で通知する", async () => {
    const h = buildHarness({
      patchText:
        "diff --git a/.github/workflows/evil.yml b/.github/workflows/evil.yml\n--- a/.github/workflows/evil.yml\n+++ b/.github/workflows/evil.yml\n@@ -1 +1 @@\n-a\n+b\n",
      changedFiles: [".github/workflows/evil.yml"],
    });
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const res = await h.applyOnly.apply(
      ctx,
      { ...prep.data, pullRequestNumber: new PullRequestNumber(700) },
      {
        artifact: h.artifact,
        thinkResult: {
          schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
          status: ThinkResultStatusVo.Success,
          qualityGates: [],
          acceptanceCriteria: [],
        },
        resultJson: new TextVo("{}"),
      },
    );
    assert.equal(res.success, false);
    assert.equal(h.log.git.includes("applyVerified"), false);
    assert.equal(
      h.log.git.some((g) => g.startsWith("push:")),
      false,
    );
    assert.deepEqual(h.log.prGateLabels, [false]);
    assert.equal(h.log.prComments.length, 0);
    assert.match(h.log.waitReasons[0] ?? "", /Protected path modified/);
    assert.ok(h.log.githubWrites.includes("kanban:wait"));
  });

  it("互換パス handle() は prepare -> think -> apply を順次実行して個別実行と同一結果を返す", async () => {
    const hSeq = buildHarness();
    const seqCtx = hSeq.makeCtx();
    const prep = await hSeq.handler.prepare(seqCtx);
    assert.ok(prep.success && prep.data);
    const thought = await hSeq.handler.think(seqCtx, prep.data);
    assert.ok(thought.success && thought.data);
    const manualRes = await hSeq.handler.apply(seqCtx, prep.data, thought.data);

    const hCompat = buildHarness();
    assert.equal("handle" in hCompat.handler, false);
    const compatRes = await runImplementFlow(
      hCompat.handler,
      hCompat.makeCtx(),
    );
    assert.deepEqual(compatRes, manualRes);
    assert.ok(hCompat.log.git.includes("exportPatch"));
    assert.ok(hCompat.log.git.includes("applyVerified"));

    // buildThinkContainer 単体でも ImplementThinkHandler が解決でき IGitPublisher は未バインド
    const thinkContainer = buildThinkContainer({});
    assert.ok(thinkContainer.get(DI_TYPES.ImplementThinkHandler));
    assert.equal(thinkContainer.isBound(DI_TYPES.GitPublisher), false);
  });

  it("(a) runAgent 例外 + 変更あり: think は acceptance-checker を呼ばずパッチと agentErrorMessage を出力し、apply は PR 作成・コメント・Wait・fail を行う (#680)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "impl-agent-err-"));
    try {
      const h = buildHarness({
        agentError:
          "Claude Code implementation agent exited with code 1\nError: Reached max turns (50)",
        hasChanges: true,
        env: { STAGE_ARTIFACT_DIR: dir },
      });
      const ctx = h.makeCtx(dir);
      const prep = await h.handler.prepare(ctx);
      assert.ok(prep.success && prep.data);

      const thought = await h.thinkOnly.think(ctx, prep.data);
      assert.ok(thought.success && thought.data);
      assert.deepEqual(h.log.claude, ["agent:implementer.md"]);
      assert.match(
        thought.data.agentErrorMessage?.getValue() ?? "",
        /Reached max turns \(50\)/,
      );
      assert.equal(
        thought.data.thinkResult.status.equals(ThinkResultStatusVo.Failed),
        true,
      );

      // 成果物 JSON 往復（WorkflowContextLoader.loadImplementApplyInput）でも agentErrorMessage が復元される
      const loaded = await h.c
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .loadImplementApplyInput();
      assert.ok(loaded.thought);
      assert.match(
        loaded.thought.agentErrorMessage?.getValue() ?? "",
        /Reached max turns \(50\)/,
      );

      h.log.githubWrites.length = 0;
      const applied = await h.applyOnly.apply(ctx, prep.data, loaded.thought);
      assert.equal(applied.success, false);
      assert.match(applied.message ?? "", /Reached max turns \(50\)/);
      assert.ok(h.log.git.includes("applyVerified"));
      assert.ok(h.log.git.some((g) => g.startsWith("push:ai/issue-471:")));
      assert.ok(h.log.githubWrites.includes("pr:upsert"));
      assert.ok(h.log.githubWrites.includes("pr:addLabels"));
      assert.equal(h.log.githubWrites.includes("pr:reviewers"), false);
      assert.equal(h.log.githubWrites.includes("kanban:inreview"), false);
      assert.ok(h.log.githubWrites.includes("kanban:wait"));
      assert.equal(h.log.prComments.length, 0);
      assert.match(h.log.waitReasons[0] ?? "", /Reached max turns \(50\)/);
      assert.match(h.log.waitReasons[0] ?? "", /PR: #700/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("(b) runAgent 例外 + 変更なし: think は fail を返し、PR は作成されず Wait になる (#680)", async () => {
    const h = buildHarness({
      agentError: "Error: Reached max turns (50)",
      hasChanges: false,
    });
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);

    const thought = await h.thinkOnly.think(ctx, prep.data);
    assert.equal(thought.success, false);
    assert.equal(thought.message, "Error: Reached max turns (50)");
    assert.deepEqual(h.log.claude, ["agent:implementer.md"]);

    const hCompat = buildHarness({
      agentError: "Error: Reached max turns (50)",
      hasChanges: false,
    });
    const res = await runImplementFlow(hCompat.handler, hCompat.makeCtx());
    assert.equal(res.success, false);
    assert.equal(hCompat.log.githubWrites.includes("pr:upsert"), false);
    assert.ok(hCompat.log.githubWrites.includes("kanban:wait"));
  });

  it("(c) unmet あり: apply は検証済みチェックリストを Issue 本文へ反映しつつ PR 作成・コメント投稿・Wait・fail を行う (#680)", async () => {
    const h = buildHarness({
      issueBody: "- [ ] AC1\n- [ ] AC2",
      checklistItems: [
        { index: 0, text: "AC1", details: "" },
        { index: 1, text: "AC2", details: "" },
      ],
      acceptance: { verified_indices: [0], unmet_required_indices: [1] },
    });
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const thought = await h.thinkOnly.think(ctx, prep.data);
    assert.ok(thought.success && thought.data);
    assert.equal(
      thought.data.thinkResult.status.equals(ThinkResultStatusVo.Wait),
      true,
    );

    h.log.githubWrites.length = 0;
    const applied = await h.applyOnly.apply(ctx, prep.data, thought.data);
    assert.equal(applied.success, false);
    assert.equal(
      applied.message,
      "Unmet required acceptance criteria indices: [1]",
    );
    assert.ok(h.log.git.includes("applyVerified"));
    assert.ok(h.log.git.some((g) => g.startsWith("push:ai/issue-471:")));
    assert.ok(h.log.githubWrites.includes("pr:upsert"));
    assert.ok(h.log.githubWrites.includes("pr:addLabels"));
    assert.equal(h.log.githubWrites.includes("pr:reviewers"), false);
    assert.equal(h.log.githubWrites.includes("kanban:inreview"), false);
    assert.deepEqual(h.log.updatedBodies, [
      "- [x] AC1\n- [ ] AC2\nPR: https://github.com/o/r/pull/700",
    ]);
    assert.equal(h.log.prComments.length, 0);
    assert.match(h.log.waitReasons[0] ?? "", /\[1\]/);
    assert.match(h.log.waitReasons[0] ?? "", /- \[ \] AC2/);
    assert.ok(h.log.githubWrites.includes("kanban:wait"));
    assert.match(h.log.waitReasons[0] ?? "", /PR: #700/);
  });

  it("unmet または agentError でも PatchVerificationLogic 失敗時は push・PR 作成を行わず Wait にする (#680)", async () => {
    const h = buildHarness({
      patchText:
        "diff --git a/.github/workflows/evil.yml b/.github/workflows/evil.yml\n--- a/.github/workflows/evil.yml\n+++ b/.github/workflows/evil.yml\n@@ -1 +1 @@\n-a\n+b\n",
      changedFiles: [".github/workflows/evil.yml"],
      agentError: "Error: Reached max turns (50)",
    });
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const thought = await h.thinkOnly.think(ctx, prep.data);
    assert.ok(thought.success && thought.data);

    h.log.githubWrites.length = 0;
    const res = await h.applyOnly.apply(ctx, prep.data, thought.data);
    assert.equal(res.success, false);
    assert.equal(h.log.git.includes("applyVerified"), false);
    assert.equal(
      h.log.git.some((g) => g.startsWith("push:")),
      false,
    );
    assert.equal(h.log.githubWrites.includes("pr:upsert"), false);
    assert.ok(h.log.githubWrites.includes("kanban:wait"));
  });

  it("(d) unmet なし・全達成: PR 作成・reviewers 依頼・Issue PR リンク追記後に InReview へ遷移する (#680)", async () => {
    const h = buildHarness({
      issueBody: "- [ ] AC1",
      checklistItems: [{ index: 0, text: "AC1", details: "" }],
      acceptance: { verified_indices: [0], unmet_required_indices: [] },
    });
    const res = await runImplementFlow(h.handler, h.makeCtx());
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.ok(h.log.githubWrites.includes("pr:upsert"));
    assert.ok(h.log.githubWrites.includes("pr:addLabels"));
    assert.ok(h.log.githubWrites.includes("pr:reviewers"));
    assert.deepEqual(h.log.updatedBodies, [
      "- [x] AC1\nPR: https://github.com/o/r/pull/700",
    ]);
    assert.ok(h.log.githubWrites.includes("kanban:inreview"));
    assert.equal(h.log.githubWrites.includes("kanban:wait"), false);
  });
});

describe("ImplementHandler prepare の Read-Only 化と apply の状態再読込 (#728)", () => {
  it("prepare は Issue / PR / ラベルへの書き込みを一切行わず outcome と lockKey を返す", async () => {
    const h = buildHarness();
    const prep = await h.handler.prepare(h.makeCtx());
    assert.ok(prep.success && prep.data);
    assert.equal(prep.data.outcome.getValue(), "ready");
    assert.equal(
      prep.data.lockKey.getValue(),
      "toheros-mamepon-developers/toheros-issue-471",
    );
    assert.deepEqual(h.log.githubWrites, []);
  });

  it("Gate 1 不通過は prepare が escalate_wait を返すだけで書き込まず、apply 側 escalateWait が Wait 遷移する", async () => {
    const h = buildHarness({ gate1Reject: true });
    const ctx = h.makeCtx();
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    assert.equal(prep.data.outcome.getValue(), "escalated_wait");
    assert.deepEqual(h.log.githubWrites, []);
    const res = await h.applyOnly.escalateWait(ctx, prep.data);
    assert.equal(res.success && res.data?.outcome.getValue(), "escalated_wait");
    assert.deepEqual(h.log.githubWrites, ["kanban:wait", "issue:postWait"]);
  });

  it("escalateWait は最新状態が Ready でない場合 skipped_stale_state で終了し Wait 上書きしない", async () => {
    const h = buildHarness({ gate1Reject: true });
    const ctx = h.makeCtx(undefined, { status: KanbanStatus.InReview });
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const res = await h.applyOnly.escalateWait(ctx, prep.data);
    assert.equal(
      res.success && res.data?.outcome.getValue(),
      "skipped_stale_state",
    );
    assert.deepEqual(h.log.githubWrites, []);
  });

  for (const [name, latest] of [
    ["Ready でない", { status: KanbanStatus.Wait }],
    ["Closed", { state: ItemStateVo.Closed }],
    ["AI ラベル無し", { labels: [new LabelName("status:ready")] }],
  ] as const) {
    it(`apply は最新 Issue が ${name} なら skipped_stale_state で書き込まず終了する`, async () => {
      const h = buildHarness();
      const ctx = h.makeCtx();
      const prep = await h.handler.prepare(ctx);
      assert.ok(prep.success && prep.data);
      const thought = await h.handler.think(ctx, prep.data);
      assert.ok(thought.success && thought.data);
      h.log.git.length = 0;
      const res = await h.applyOnly.apply(
        h.makeCtx(undefined, latest),
        prep.data,
        thought.data,
      );
      assert.equal(
        res.success && res.data?.outcome.getValue(),
        "skipped_stale_state",
      );
      assert.deepEqual(h.log.githubWrites, []);
      assert.deepEqual(h.log.git, []);
    });
  }

  it("apply は push 成功後に InProgress を付与し、新規ブランチでは空 lease を使う", async () => {
    const h = buildHarness();
    const ctx = h.makeCtx(undefined, {});
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const thought = await h.handler.think(ctx, prep.data);
    assert.ok(thought.success && thought.data);
    const res = await h.applyOnly.apply(ctx, prep.data, thought.data);
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.ok(h.log.git.includes("pushOpts:newBranch=true"));
    assert.equal(h.log.githubWrites[0], "kanban:inprogress");
  });

  it("push の lease 不一致は skipped_stale_state として現在状態を維持する", async () => {
    const h = buildHarness({ pushError: "! [rejected] (stale info)" });
    const ctx = h.makeCtx(undefined, {});
    const prep = await h.handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    const thought = await h.handler.think(ctx, prep.data);
    assert.ok(thought.success && thought.data);
    const res = await h.applyOnly.apply(ctx, prep.data, thought.data);
    assert.equal(
      res.success && res.data?.outcome.getValue(),
      "skipped_stale_state",
    );
    assert.deepEqual(h.log.githubWrites, []);
  });

  it("acceptance-checker に tools=Read,Glob,Grep / maxTurns=15 を渡し、例外時もパッチ成果物を維持して PR 作成・失敗コメント・Wait 退避する (#806)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "impl-ac-err-"));
    try {
      const h = buildHarness({
        acceptanceError:
          "Claude Code CLI failed (exit 1): Reached maximum number of turns (15)",
        hasChanges: true,
        env: { STAGE_ARTIFACT_DIR: dir },
      });
      const ctx = h.makeCtx(dir);
      const prep = await h.handler.prepare(ctx);
      assert.ok(prep.success && prep.data);

      const thought = await h.thinkOnly.think(ctx, prep.data);
      assert.ok(thought.success && thought.data);
      assert.deepEqual(h.log.claude, [
        "agent:implementer.md",
        "json:acceptance-checker.md",
      ]);
      const acReq = h.log.jsonRequests.find(
        (r) => r.promptFileName?.getValue() === "acceptance-checker.md",
      );
      assert.equal(acReq?.tools?.getValue(), "");
      assert.equal(acReq?.allowedTools?.getValue(), "");
      assert.equal(acReq?.maxTurns?.getValue(), 1);
      assert.match(
        thought.data.agentErrorMessage?.getValue() ?? "",
        /Reached maximum number of turns \(15\)/,
      );
      assert.equal(
        thought.data.thinkResult.status.equals(ThinkResultStatusVo.Failed),
        true,
      );

      const loaded = await h.c
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .loadImplementApplyInput();
      assert.ok(loaded.thought);
      h.log.githubWrites.length = 0;
      const applied = await h.applyOnly.apply(ctx, prep.data, loaded.thought);
      assert.equal(applied.success, false);
      assert.match(
        applied.message ?? "",
        /Reached maximum number of turns \(15\)/,
      );
      assert.ok(h.log.git.includes("applyVerified"));
      assert.ok(h.log.git.some((g) => g.startsWith("push:ai/issue-471:")));
      assert.ok(h.log.githubWrites.includes("pr:upsert"));
      assert.ok(h.log.githubWrites.includes("pr:addLabels"));
      assert.equal(h.log.githubWrites.includes("pr:reviewers"), false);
      assert.equal(h.log.githubWrites.includes("kanban:inreview"), false);
      assert.ok(h.log.githubWrites.includes("kanban:wait"));
      assert.equal(h.log.prComments.length, 0);
      assert.match(
        h.log.waitReasons[0] ?? "",
        /Reached maximum number of turns \(15\)/,
      );
      assert.match(h.log.waitReasons[0] ?? "", /PR: #700/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ImplementHandler Cross-Repo 親判定の配線 (#1115)", () => {
  const distinctBranches = {
    projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
    issue: "feature/issue-{{ISSUE_NUMBER}}",
    childIssue: "feature/child-issue-{{ISSUE_NUMBER}}",
  };

  it("親が別リポジトリなら子 Repo のデフォルトブランチを base に通常 issue ブランチを使い、親 Issue 番号のブランチを参照しない", async () => {
    const h = buildHarness({
      parent: { number: 1096, crossRepo: true },
      branches: distinctBranches,
    });
    const prep = await h.handler.prepare(h.makeCtx());
    assert.ok(prep.success && prep.data);
    assert.equal(prep.data.outcome.getValue(), "ready");
    assert.equal(prep.data.baseBranch?.getValue(), "develop");
    assert.equal(prep.data.workingBranch?.getValue(), "feature/issue-471");
    assert.equal(prep.data.isProjectBranch.getValue(), false);
    assert.ok(!h.log.git.join("\n").includes("1096"));
    assert.ok(!prep.data.workingBranch?.getValue().includes("1096"));
  });

  it("親が同一リポジトリの Project なら従来どおり統合ブランチ・childIssue パターンを使う", async () => {
    const h = buildHarness({
      parent: { number: 1096, crossRepo: false },
      branches: distinctBranches,
    });
    const prep = await h.handler.prepare(h.makeCtx());
    assert.ok(prep.success && prep.data);
    assert.equal(prep.data.isProjectBranch.getValue(), true);
    assert.equal(prep.data.baseBranch?.getValue(), "feature/base-issue-1096");
    assert.equal(
      prep.data.workingBranch?.getValue(),
      "feature/child-issue-471",
    );
  });
});

describe("ImplementHandler prepare 事前ファイルバンドル収集・Think 注入 (#980)", () => {
  it("Ready 時に実在候補の抜粋を context.json へ保存し、loadImplementThinkInput 経由で ImplementThinkHandler / ImplementHandler.think の CHANGED_FILE_BUNDLE に同一値を渡す", async () => {
    const wsDir = mkdtempSync(join(tmpdir(), "impl-bundle-ws-"));
    const artDir = mkdtempSync(join(tmpdir(), "impl-bundle-art-"));
    try {
      const { mkdirSync: mkd, writeFileSync: wf } = await import("node:fs");
      mkd(join(wsDir, "src", "sample"), { recursive: true });
      mkd(join(wsDir, "prompts"), { recursive: true });
      wf(
        join(wsDir, "src", "sample", "TargetService.ts"),
        [
          'import type { Foo } from "./Foo.ts";',
          "export interface TargetInput {",
          "  readonly name: string;",
          "}",
          "export class TargetService {",
          "  execute(input: TargetInput): Foo {",
          "    const internalSecret = input.name.trim();",
          "    return { value: internalSecret };",
          "  }",
          "}",
        ].join("\n"),
        "utf8",
      );
      wf(join(wsDir, "prompts", "implementer.md"), "protected prompt", "utf8");

      const issueBody = [
        "## 2. 事前調査結果・変更対象ファイル候補",
        "- `src/sample/TargetService.ts:1-10`",
        "- `prompts/implementer.md`（保護パス）",
        "- `src/sample/NonExistent.ts`",
        "- [ ] AC1",
      ].join("\n");

      const agentVars: Record<string, unknown>[] = [];
      const h = buildHarness({
        issueBody,
        env: {
          GITHUB_REPOSITORY: "mamepon-developers/toheros",
          STAGE_ARTIFACT_DIR: artDir,
        },
      });
      h.c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
        extractJson: <T>(s: string) => JSON.parse(s) as T,
        runAgent: async (req) => {
          h.log.claude.push(`agent:${req.promptFileName?.getValue()}`);
          agentVars.push(req.variables?.toPlain() ?? {});
        },
        runJson: async <T>() =>
          ({ verified_indices: [0], unmet_required_indices: [] }) as T,
      });
      const { ImplementThinkHandler } = await import(
        "../src/handler/implement/ImplementThinkHandler.ts"
      );
      const { ImplementHandler } = await import(
        "../src/handler/implement/ImplementHandler.ts"
      );
      h.c
        .rebind<IImplementThinkHandler>(DI_TYPES.ImplementThinkHandler)
        .to(ImplementThinkHandler)
        .inSingletonScope();
      h.c
        .rebind<IImplementHandler>(DI_TYPES.ImplementHandler)
        .to(ImplementHandler)
        .inSingletonScope();
      const freshHandler = h.c.get<IImplementHandler>(
        DI_TYPES.ImplementHandler,
      );
      const freshThink = h.c.get<IImplementThinkHandler>(
        DI_TYPES.ImplementThinkHandler,
      );

      const ctx: ImplementContextDto = {
        ...h.makeCtx(artDir),
        cwd: wsDir,
      };
      const prep = await freshHandler.prepare(ctx);
      assert.ok(prep.success && prep.data);
      // prepare 段階で LLM 呼び出しが発生しないこと
      assert.deepEqual(h.log.claude, []);

      const bundleText = prep.data.fileBundle?.getValue() ?? "";
      assert.ok(bundleText.includes("src/sample/TargetService.ts"));
      assert.ok(bundleText.includes("export interface TargetInput"));
      assert.ok(bundleText.includes("execute(input: TargetInput): Foo"));
      // 実装本文と保護パス・存在しないファイルは含まれないこと
      assert.equal(bundleText.includes("internalSecret"), false);
      assert.equal(bundleText.includes("prompts/implementer.md"), false);
      assert.equal(bundleText.includes("NonExistent.ts"), false);

      const savedJson = JSON.parse(
        readFileSync(resolveImplementArtifactPaths(artDir).contextPath, "utf8"),
      ) as { fileBundle?: string };
      assert.equal(savedJson.fileBundle, bundleText);

      const loader = h.c.get<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      );
      const thinkInput = await loader.loadImplementThinkInput();
      assert.equal(thinkInput.prepared.fileBundle?.getValue(), bundleText);

      const r1 = await freshThink.think(
        { ...thinkInput.context, cwd: new TextVo(wsDir) },
        thinkInput.prepared,
      );
      assert.equal(r1.success, true);

      const r2 = await freshHandler.think(
        { ...thinkInput.context, cwd: new TextVo(wsDir) },
        thinkInput.prepared,
      );
      assert.equal(r2.success, true);

      assert.equal(agentVars.length, 2);
      assert.equal(agentVars[0]?.CHANGED_FILE_BUNDLE, bundleText);
      assert.equal(agentVars[1]?.CHANGED_FILE_BUNDLE, bundleText);
    } finally {
      rmSync(wsDir, { recursive: true, force: true });
      rmSync(artDir, { recursive: true, force: true });
    }
  });

  it("候補ゼロまたはファイル読み取り例外時でも prepare は成功し fileBundle は空文字になる", async () => {
    const hEmpty = buildHarness({
      issueBody: "パスを含まない仕様書\n- [ ] AC1",
    });
    const prepEmpty = await hEmpty.handler.prepare(hEmpty.makeCtx());
    assert.ok(prepEmpty.success && prepEmpty.data);
    assert.equal(prepEmpty.data.fileBundle?.getValue(), "");

    const hErr = buildHarness({
      issueBody: "対象: `src/foo/bar.ts`\n- [ ] AC1",
    });
    const { ImplementHandler } = await import(
      "../src/handler/implement/ImplementHandler.ts"
    );
    let brokenReaderCalled = 0;
    hErr.c.rebind(DI_TYPES.WorkspaceFileReader).toConstantValue({
      readSafeTextFiles: () => {
        brokenReaderCalled += 1;
        throw new Error("disk I/O failure");
      },
    });
    hErr.c
      .rebind<IImplementHandler>(DI_TYPES.ImplementHandler)
      .to(ImplementHandler)
      .inSingletonScope();
    const handlerWithBrokenReader = hErr.c.get<IImplementHandler>(
      DI_TYPES.ImplementHandler,
    );
    const prepErr = await handlerWithBrokenReader.prepare(hErr.makeCtx());
    assert.ok(prepErr.success && prepErr.data);
    assert.equal(brokenReaderCalled, 1);
    assert.equal(prepErr.data.outcome.getValue(), "ready");
    assert.equal(prepErr.data.fileBundle?.getValue(), "");
  });

  it("Gate 1 の Skipped / EscalatedWait 経路ではファイル読み取り（WorkspaceFileReader）を一切呼ばない", async () => {
    let readerCalls = 0;
    const hReject = buildHarness({
      gate1Reject: true,
      issueBody: "対象: `src/foo/bar.ts`\n- [ ] AC1",
    });
    const { ImplementHandler } = await import(
      "../src/handler/implement/ImplementHandler.ts"
    );
    hReject.c.rebind(DI_TYPES.WorkspaceFileReader).toConstantValue({
      readSafeTextFiles: () => {
        readerCalls += 1;
        return [];
      },
    });
    hReject.c
      .rebind<IImplementHandler>(DI_TYPES.ImplementHandler)
      .to(ImplementHandler)
      .inSingletonScope();
    const rejectHandler = hReject.c.get<IImplementHandler>(
      DI_TYPES.ImplementHandler,
    );

    // 1. EscalatedWait (High × High)
    const escalated = await rejectHandler.prepare(hReject.makeCtx());
    assert.ok(escalated.success && escalated.data);
    assert.equal(escalated.data.outcome.getValue(), "escalated_wait");
    assert.equal(escalated.data.fileBundle?.getValue(), "");
    assert.equal(readerCalls, 0);

    // 2. Skipped (AI ラベル無し)
    const baseCtx = hReject.makeCtx();
    const skipped = await rejectHandler.prepare({
      ...baseCtx,
      issue: {
        ...baseCtx.issue,
        labels: [new LabelName("status:ready")],
      },
    });
    assert.ok(skipped.success && skipped.data);
    assert.equal(skipped.data.outcome.getValue(), "skipped");
    assert.equal(skipped.data.fileBundle?.getValue(), "");
    assert.equal(readerCalls, 0);
  });
});
