import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import type {
  IssueContextDto,
  KanbanLabelSyncRequestDto,
} from "../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  ClientActorVo,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { ImplementApplyHandler } from "../src/handler/implement/ImplementApplyHandler.ts";
import { ImplementHandler } from "../src/handler/implement/ImplementHandler.ts";
import { ImplementThinkHandler } from "../src/handler/implement/ImplementThinkHandler.ts";
import type {
  IImplementHandler,
  ImplementContextDto,
} from "../src/handler/interfaces/IImplementHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { EvaluateGateThinkResultLogic } from "../src/logic/implement/EvaluateGateThinkResultLogic.ts";
import { ExecutionProfileLogic } from "../src/logic/implement/ExecutionProfileLogic.ts";
import { FileBundleLogic } from "../src/logic/implement/FileBundleLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { PatchVerificationLogic } from "../src/logic/implement/PatchVerificationLogic.ts";
import { ProtectedPathLogic } from "../src/logic/implement/ProtectedPathLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { GitPublisher } from "../src/workspace/implement/GitPublisher.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import { WorkspaceFileReader } from "../src/workspace/implement/WorkspaceFileReader.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { makeTestPatch, runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createImplementContext,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";

type Scenario = {
  checklist: boolean;
  acceptance: { verified_indices: number[]; unmet_required_indices: number[] };
  resume?: boolean;
  gateFail?: boolean;
  noChanges?: boolean;
  pushFail?: boolean;
  parent?: number;
  noProjectBranch?: boolean;
  linkFail?: boolean;
  gateMessage?: string;
  prCommentFail?: boolean;
  changedFilesOutput?: string;
  useRealShellRunForGates?: boolean;
  agentErrorMessage?: string;
  acceptanceErrorMessage?: string;
};

const runImplement = async (scenario: Scenario) => {
  const calls: string[] = [],
    bodies: string[] = [],
    prComments: { pr: number; body: string }[] = [],
    waitReasons: string[] = [],
    jsonRequests: Parameters<IClaudeRepository["runJson"]>[0][] = [];
  const mockClaude: IClaudeRepository = {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
      const promptName = req.promptFileName?.getValue();
      calls.push(`runJson:${promptName}`);
      jsonRequests.push(req);
      if (
        promptName === "acceptance-checker.md" &&
        scenario.acceptanceErrorMessage
      ) {
        throw new Error(scenario.acceptanceErrorMessage);
      }
      return (
        promptName === "acceptance-checker.md"
          ? scenario.acceptance
          : { summary: "ok", replies: [] }
      ) as T;
    },
    runAgent: async () => {
      calls.push("runAgent");
      if (scenario.agentErrorMessage) {
        throw new Error(scenario.agentErrorMessage);
      }
    },
  };
  const mockIssue = createMockIssuePresenter({
    extractUncheckedChecklist: () =>
      scenario.checklist
        ? [
            {
              index: new CountVo(0),
              text: new TextVo("A"),
              details: new TextVo(""),
            },
            {
              index: new CountVo(1),
              text: new TextVo("B"),
              details: new TextVo(""),
            },
          ]
        : [],
    applyVerifiedChecklist: (md: string, idx: readonly number[]) =>
      idx.reduce(
        (b, i) => b.replace(`- [ ] ${"AB"[i]}`, `- [x] ${"AB"[i]}`),
        md,
      ),
    upsertPullRequestSection: (md: string, url: string) => `${md}\nPR: ${url}`,
    linkChildPullRequestToParent: async (
      _r: RepositorySlug,
      parent: IssueNumber,
      _child: IssueNumber,
      url: string,
    ) => {
      calls.push(`linkParent:${parent.getValue()}:${url}`);
      if (scenario.linkFail) throw new Error("parent update failed");
    },
    postComment: async () => {
      calls.push("postComment");
    },
    postWaitComment: async (
      _r: RepositorySlug,
      _n: IssueNumber,
      reason: string,
    ) => {
      waitReasons.push(reason);
      calls.push("postWaitComment");
    },
    updateIssueBody: async (_r: RepositorySlug, _n: IssueNumber, b: string) => {
      calls.push("updateIssueBody");
      bodies.push(b);
    },
    addLabels: async () => {
      calls.push("addLabels");
    },
  });
  const mockPr = createMockPullRequestPresenter({
    pushBranch: () => {
      calls.push("pushBranch");
      if (scenario.pushFail) throw new Error("push failed");
    },
    requestReviewers: async () => {
      calls.push("requestReviewers");
    },
    clearAutoReleaseGateLabels: async () => {},
    setAutoReleaseGateLabel: async () => {},
    listTags: async () => [],
    remoteBranchExists: async () => true,
    createRemoteBranchFromBase: async () => ({ created: false }),
    postComment: async (
      _r: RepositorySlug,
      pr: PullRequestNumber,
      body: string,
    ) => {
      calls.push("postComment");
      prComments.push({ pr: pr.getValue(), body });
      if (scenario.prCommentFail && body.includes("```"))
        throw new Error("comment failed");
    },
    addLabels: async () => {
      calls.push("addLabels");
    },
    renderIssuePr: () => ({
      title: new TitleVo("feat: #243"),
      body: new BodyVo("Refs #243"),
    }),
    createOrUpdatePullRequest: async () => {
      calls.push("createOrUpdatePullRequest");
      return {
        created: new FlagVo(true),
        pullRequest: {
          pullRequestNumber: new PullRequestNumber(500),
          htmlUrl: new TextVo("https://github.com/o/r/pull/500"),
        },
        conflictReason: null,
      };
    },
    replyToReviewComment: async () => {},
  });
  const realShell = new ShellExecutor();
  const mockShell = new ShellExecutor({
    runFn: (cmd, opts) => {
      if (cmd === "git add -N .") return void calls.push("exportPatch");
      if (cmd.includes("git commit")) return void calls.push("commit");
      if (cmd.startsWith("git push")) {
        calls.push("pushBranch");
        if (scenario.pushFail) throw new Error("push failed");
        return;
      }
      if (scenario.useRealShellRunForGates && cmd.startsWith("gate-real:")) {
        realShell.run(cmd.slice("gate-real:".length), opts);
        return;
      }
      if (cmd === "run-gate-test" && scenario.gateFail)
        throw new Error(scenario.gateMessage ?? "quality gate failed");
    },
    captureFn: (cmd) =>
      cmd.includes("status --porcelain")
        ? scenario.noChanges
          ? ""
          : "M src/a.ts"
        : cmd.includes("diff --binary")
          ? makeTestPatch()
          : cmd.includes("diff --name-only") && scenario.changedFilesOutput
            ? scenario.changedFilesOutput
            : cmd.includes("rev-parse --verify")
              ? ""
              : "a".repeat(40),
  });
  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.ExecutionProfileLogic, ExecutionProfileLogic],
    [DI_TYPES.FileBundleLogic, FileBundleLogic],
    [DI_TYPES.WorkspaceFileReader, WorkspaceFileReader],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
    [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
    [DI_TYPES.VersionLogic, VersionLogic],
    [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
    [DI_TYPES.RevisionLogic, RevisionLogic],
    [DI_TYPES.ProtectedPathLogic, ProtectedPathLogic],
    [DI_TYPES.PatchVerificationLogic, PatchVerificationLogic],
    [DI_TYPES.ImplementThinkHandler, ImplementThinkHandler],
    [DI_TYPES.ImplementApplyHandler, ImplementApplyHandler],
    [DI_TYPES.ImplementHandler, ImplementHandler],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  c.bind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue(
    mockClaude,
  );
  c.bind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
    createMockKanbanPresenter({
      async ensureLabel() {},
      async syncIssueLabels(req: KanbanLabelSyncRequestDto) {
        calls.push(`sync:${req.status?.getValue() ?? "-"}`);
      },
      async syncIssueKanban() {
        return { projectItemId: "P1" };
      },
    }),
  );
  c.bind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(mockIssue);
  c.bind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter).toConstantValue(
    mockPr,
  );
  c.bind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(mockShell);
  c.bind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
    new GitWorkspace(mockShell),
  );
  c.bind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue(
    new GitPublisher(mockShell),
  );
  const repo = new RepositorySlug("mamepon-developers/toheros");
  const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    reviewers: ["alice"],
    guardrails: {
      protectedGlobs: [".github/**", "core/entities/utility/ShellExecutor.ts"],
    },
    commands: scenario.useRealShellRunForGates
      ? { lint: "gate-real:printf 'lint error: %s\\n' foo >&2 && exit 1" }
      : scenario.gateFail
        ? { typecheck: "run-gate-test" }
        : {},
  });
  const issue: IssueContextDto = {
    repository: repo,
    issueNumber: new IssueNumber(243),
    state: ItemStateVo.Open,
    title: new TextVo("Acceptance order"),
    body: new BodyVo("- [ ] A\n- [ ] B"),
    labels: [
      new LabelName("AI"),
      new LabelName("impact:low"),
      new LabelName("severity:low"),
      new LabelName("status:ready"),
    ],
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
  const ctx: ImplementContextDto = createImplementContext({
    issue,
    config,
    defaultBranch: new BranchName("develop"),
    ...(scenario.parent
      ? {
          parentIssueNumber: new IssueNumber(scenario.parent),
          parentLabels: scenario.noProjectBranch
            ? [`status:${KanbanStatus.Sync.getValue()}`]
            : [`status:${KanbanStatus.TaskGroup.getValue()}`],
          projectBranchExists: !scenario.noProjectBranch,
        }
      : {}),
    ...(scenario.resume
      ? {
          detectReviewResume: async () => ({
            pullRequestNumber: new PullRequestNumber(500),
            targetReview: {
              id: new CountVo(7),
              state: PullRequestReviewStateVo.ChangesRequested,
              body: new BodyVo("fix"),
              submittedAt: null,
              htmlUrl: null,
              authorAssociation: null,
              user: ClientActorVo.fromPlain({ login: "bob" }),
            },
            inlineComments: [],
            reviewFeedbackMarkdown: new TextVo("fix"),
            iteration: new CountVo(1),
          }),
        }
      : {}),
  });
  const res = await runImplementFlow(
    c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
    ctx,
  );
  return { res, calls, bodies, prComments, waitReasons, jsonRequests };
};

const count = (calls: string[], name: string) =>
  calls.filter((c) => c === name).length;

describe("ImplementHandler acceptance-checker ordering (#243)", () => {
  it("runs acceptance-checker after commit and before push / PR creation / AI label", async () => {
    const { res, calls, bodies } = await runImplement({
      checklist: true,
      acceptance: { verified_indices: [0, 1], unmet_required_indices: [] },
    });
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    const idx = (n: string) => calls.indexOf(n);
    const check = idx("runJson:acceptance-checker.md");
    assert.ok(idx("exportPatch") >= 0 && idx("exportPatch") < check);
    assert.ok(check < idx("commit") && idx("commit") < idx("pushBranch"));
    assert.ok(idx("pushBranch") < idx("createOrUpdatePullRequest"));
    assert.ok(idx("createOrUpdatePullRequest") < idx("addLabels"));
    assert.ok(idx("addLabels") < idx("updateIssueBody"));
    assert.ok(
      idx("updateIssueBody") <
        calls.lastIndexOf(`sync:${KanbanStatus.InReview.getValue()}`),
    );
    assert.equal(
      bodies[0],
      "- [x] A\n- [x] B\nPR: https://github.com/o/r/pull/500",
    );
  });

  it("pushes, creates a PR with unmet comment, updates checklist, and retreats to Wait when required criteria are unmet (#680)", async () => {
    const { res, calls, bodies, prComments, waitReasons } = await runImplement({
      checklist: true,
      acceptance: { verified_indices: [0], unmet_required_indices: [1] },
    });
    assert.equal(res.success, false);
    assert.equal(
      res.message,
      "Unmet required acceptance criteria indices: [1]",
    );
    assert.equal(count(calls, "pushBranch"), 1);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 1);
    assert.equal(count(calls, "addLabels"), 1);
    assert.equal(count(calls, "requestReviewers"), 0);
    assert.deepEqual(bodies, [
      "- [x] A\n- [ ] B\nPR: https://github.com/o/r/pull/500",
    ]);
    assert.equal(prComments.length, 0);
    assert.match(waitReasons[0] ?? "", /\[1\]/);
    assert.match(waitReasons[0] ?? "", /- \[ \] B/);
    assert.match(waitReasons[0] ?? "", /PR: #500/);
    assert.equal(calls.at(-2), `sync:${KanbanStatus.Wait.getValue()}`);
    assert.equal(calls.at(-1), "postWaitComment");
    assert.equal(
      calls.includes(`sync:${KanbanStatus.InReview.getValue()}`),
      false,
    );
  });

  it("skips acceptance-checker when there is no unchecked item and still creates the PR", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
    });
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.equal(count(calls, "runJson:acceptance-checker.md"), 0);
    assert.equal(count(calls, "pushBranch"), 1);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 1);
    assert.equal(count(calls, "addLabels"), 1);
  });

  it("updates the PR with unmet comment without revision-summarizer on the resume path when required criteria are unmet (#680)", async () => {
    const { res, calls, prComments, waitReasons } = await runImplement({
      checklist: true,
      acceptance: { verified_indices: [], unmet_required_indices: [0] },
      resume: true,
    });
    assert.equal(res.success, false);
    assert.equal(count(calls, "pushBranch"), 1);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 1);
    assert.equal(count(calls, "addLabels"), 1);
    assert.equal(count(calls, "runJson:revision-summarizer.md"), 0);
    assert.equal(count(calls, "requestReviewers"), 0);
    assert.equal(prComments.length, 0);
    assert.match(waitReasons[0] ?? "", /\[0\]/);
    assert.equal(count(calls, "updateIssueBody"), 1);
    assert.equal(calls.at(-2), `sync:${KanbanStatus.Wait.getValue()}`);
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("品質ゲート失敗でも変更があれば PR を作成し、Wait + fail にする", async () => {
    const { res, calls } = await runImplement({
      checklist: true,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
    });
    assert.equal(res.success, false);
    assert.equal(res.message, "quality gate failed");
    assert.equal(count(calls, "pushBranch"), 1);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 1);
    assert.equal(count(calls, "addLabels"), 1);
    assert.equal(count(calls, "runJson:acceptance-checker.md"), 0);
    assert.equal(count(calls, "requestReviewers"), 0);
    assert.equal(
      calls.includes(`sync:${KanbanStatus.InReview.getValue()}`),
      false,
    );
    assert.ok(
      calls.indexOf("createOrUpdatePullRequest") <
        calls.indexOf(`sync:${KanbanStatus.Wait.getValue()}`),
    );
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("品質ゲート失敗時は PR に失敗内容をコメントし、Wait コメントに PR 番号と抜粋を含める", async () => {
    const { res, prComments, waitReasons } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
      gateMessage: "Command failed: pnpm test",
    });
    assert.equal(res.success, false);
    assert.equal(prComments.length, 0);
    assert.ok(waitReasons[0]?.includes("#500"));
    assert.ok(waitReasons[0]?.includes("Command failed: pnpm test"));
    assert.ok(waitReasons[0]?.includes("```"));
  });

  it("長大な品質ゲートエラーは末尾側を残して切り詰める", async () => {
    const { prComments, waitReasons } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
      gateMessage: `HEAD${"x".repeat(5000)}TAIL`,
    });
    assert.equal(prComments.length, 0);
    const body = waitReasons[0] ?? "";
    assert.ok(body.includes("TAIL"));
    assert.equal(body.includes("HEAD"), false);
    assert.ok(body.length < 3500);
  });

  it("PR コメント投稿が失敗しても Wait + fail は変わらない", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
      prCommentFail: true,
    });
    assert.equal(res.success, false);
    assert.equal(res.message, "quality gate failed");
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("resume 経路でも品質ゲート失敗時に PR コメントを投稿する", async () => {
    const { prComments, waitReasons } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
      resume: true,
    });
    assert.equal(prComments.length, 0);
    assert.ok(waitReasons.some((c) => c.includes("quality gate failed")));
  });

  it("品質ゲート失敗かつ変更なしの場合は PR を作成せず Wait + fail にする", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
      noChanges: true,
    });
    assert.equal(res.success, false);
    assert.equal(count(calls, "pushBranch"), 0);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 0);
    assert.equal(calls.at(-2), `sync:${KanbanStatus.Wait.getValue()}`);
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("resume 経路でも品質ゲート失敗時は PR を更新して Wait にする", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
      resume: true,
    });
    assert.equal(res.success, false);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 1);
    assert.equal(
      calls.includes(`sync:${KanbanStatus.InReview.getValue()}`),
      false,
    );
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("Push 失敗時は PR を作成せず Wait + fail にする", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      gateFail: true,
      pushFail: true,
    });
    assert.equal(res.success, false);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 0);
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("親 Project の子 Issue PR 作成後に親 Issue へ PR リンクを追記する", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      parent: 200,
    });
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.equal(
      count(calls, "linkParent:200:https://github.com/o/r/pull/500"),
      1,
    );
  });

  it("親が無い単体 Issue の PR では親 Issue を更新しない", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
    });
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.equal(calls.filter((c) => c.startsWith("linkParent")).length, 0);
  });

  it("親が Project でも統合ブランチが無い場合は親 Issue を更新しない", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      parent: 200,
      noProjectBranch: true,
    });
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.equal(calls.filter((c) => c.startsWith("linkParent")).length, 0);
  });

  it("親 Issue の更新に失敗しても実装フローは継続する", async () => {
    const { res, calls } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      parent: 200,
      linkFail: true,
    });
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.ok(calls.includes(`sync:${KanbanStatus.InReview.getValue()}`));
  });

  it("保護パス（ShellExecutor.ts）変更時は push・PR 作成を行わず理由を明示して Wait にする (#585)", async () => {
    const { res, calls, waitReasons } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      changedFilesOutput: "core/entities/utility/ShellExecutor.ts",
    });
    assert.equal(res.success, false);
    assert.match(
      res.message ?? "",
      /Refusing to push changes to protected paths: core\/entities\/utility\/ShellExecutor\.ts/,
    );
    assert.equal(count(calls, "pushBranch"), 0);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 0);
    assert.match(
      waitReasons[0] ?? "",
      /Refusing to push changes to protected paths: core\/entities\/utility\/ShellExecutor\.ts/,
    );
  });

  it("実 ShellExecutor の品質ゲート失敗時に出力末尾を二重表示せず PR コメントと Wait コメントへ載せる (#585)", async () => {
    const { res, prComments, waitReasons } = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      useRealShellRunForGates: true,
    });
    assert.equal(res.success, false);
    assert.equal(prComments.length, 0);
    const waitBody = waitReasons[0] ?? "";
    assert.match(waitBody, /Command failed \(exit 1\):/);
    assert.ok(waitBody.includes("PR: #500"));
    assert.ok(waitBody.includes("lint error: foo"));
    assert.equal(waitBody.split("lint error: foo").length - 1, 1);
  });

  it("runAgent 例外（Reached max turns 等）でも変更があれば品質ゲート後に PR を作成し、失敗コメントを投稿して Wait + fail にする (#680)", async () => {
    const { res, calls, prComments, waitReasons } = await runImplement({
      checklist: true,
      acceptance: { verified_indices: [0, 1], unmet_required_indices: [] },
      agentErrorMessage:
        "Claude Code implementation agent exited with code 1\nError: Reached max turns (50)",
    });
    assert.equal(res.success, false);
    assert.match(res.message ?? "", /Reached max turns \(50\)/);
    assert.equal(count(calls, "runJson:acceptance-checker.md"), 0);
    assert.equal(count(calls, "pushBranch"), 1);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 1);
    assert.equal(count(calls, "addLabels"), 1);
    assert.equal(count(calls, "requestReviewers"), 0);
    assert.equal(prComments.length, 0);
    assert.match(waitReasons[0] ?? "", /PR: #500/);
    assert.match(waitReasons[0] ?? "", /Reached max turns \(50\)/);
    assert.equal(
      calls.includes(`sync:${KanbanStatus.InReview.getValue()}`),
      false,
    );
    assert.equal(calls.at(-2), `sync:${KanbanStatus.Wait.getValue()}`);
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("runAgent 例外かつ変更がない場合は PR を作成せず Wait + fail にする (#680)", async () => {
    const { res, calls } = await runImplement({
      checklist: true,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      agentErrorMessage: "Error: Reached max turns (50)",
      noChanges: true,
    });
    assert.equal(res.success, false);
    assert.equal(res.message, "Error: Reached max turns (50)");
    assert.equal(count(calls, "runJson:acceptance-checker.md"), 0);
    assert.equal(count(calls, "pushBranch"), 0);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 0);
    assert.equal(calls.at(-2), `sync:${KanbanStatus.Wait.getValue()}`);
    assert.equal(calls.at(-1), "postWaitComment");
  });

  it("未達または runAgent 例外でも保護パス変更時は push・PR 作成を行わず Wait にする (#680)", async () => {
    const unmetProt = await runImplement({
      checklist: true,
      acceptance: { verified_indices: [0], unmet_required_indices: [1] },
      changedFilesOutput: "core/entities/utility/ShellExecutor.ts",
    });
    assert.equal(unmetProt.res.success, false);
    assert.equal(count(unmetProt.calls, "pushBranch"), 0);
    assert.equal(count(unmetProt.calls, "createOrUpdatePullRequest"), 0);
    assert.equal(count(unmetProt.calls, "updateIssueBody"), 0);

    const agentProt = await runImplement({
      checklist: false,
      acceptance: { verified_indices: [], unmet_required_indices: [] },
      agentErrorMessage: "Error: Reached max turns (50)",
      changedFilesOutput: ".github/workflows/ci.yml",
    });
    assert.equal(agentProt.res.success, false);
    assert.equal(count(agentProt.calls, "pushBranch"), 0);
    assert.equal(count(agentProt.calls, "createOrUpdatePullRequest"), 0);
  });

  it("acceptance-checker 例外時も変更コミットを push し PR 作成・失敗コメント・Wait 退避を行う (#806)", async () => {
    const { res, calls, prComments, waitReasons, jsonRequests } =
      await runImplement({
        checklist: true,
        acceptance: { verified_indices: [0, 1], unmet_required_indices: [] },
        acceptanceErrorMessage:
          "Claude Code CLI failed (exit 1): Reached maximum number of turns (15)",
      });
    const acReq = jsonRequests.find(
      (r) => r.promptFileName?.getValue() === "acceptance-checker.md",
    );
    assert.equal(acReq?.tools?.getValue(), "");
    assert.equal(acReq?.allowedTools?.getValue(), "");
    assert.equal(acReq?.maxTurns?.getValue(), 1);
    assert.equal(res.success, false);
    assert.match(res.message ?? "", /Reached maximum number of turns \(15\)/);
    assert.equal(count(calls, "runJson:acceptance-checker.md"), 1);
    assert.equal(count(calls, "runJson:revision-summarizer.md"), 0);
    assert.equal(count(calls, "pushBranch"), 1);
    assert.equal(count(calls, "createOrUpdatePullRequest"), 1);
    assert.equal(count(calls, "addLabels"), 1);
    assert.equal(count(calls, "requestReviewers"), 0);
    assert.equal(prComments.length, 0);
    assert.match(
      waitReasons[0] ?? "",
      /Reached maximum number of turns \(15\)/,
    );
    assert.match(waitReasons[0] ?? "", /PR: #500/);
    assert.equal(
      calls.includes(`sync:${KanbanStatus.InReview.getValue()}`),
      false,
    );
    assert.equal(calls.at(-2), `sync:${KanbanStatus.Wait.getValue()}`);
    assert.equal(calls.at(-1), "postWaitComment");
  });
});
