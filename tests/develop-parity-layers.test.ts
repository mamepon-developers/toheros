import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CLAUDE_MAX_TURNS,
  REVISION_SUMMARY_COMMENT_MARKER,
} from "../core/entities/constants/index.ts";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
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
import { createContainer } from "../src/di.config.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../src/logic/interfaces/IDiffGuardrailLogic.ts";
import type { IRevisionLogic } from "../src/logic/interfaces/IRevisionLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { makeTestPatch, runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createImplementContext,
  createMockIssuePresenter,
  createMockPullRequestPresenter,
  createWriteSpecContext,
} from "./helpers/mocks.ts";

describe("6-layer parity with latest develop (#176 / #183 / #168 / #185)", () => {
  it("normalizes gate1.maxChangedLines <= gate2.maxChangedLines (#176) and keeps maxTurns=50 (#183)", () => {
    const c = createContainer({});
    const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const clamped = cfg.normalizeGuardrails({
      gate1: { maxChangedLines: 600 },
      gate2: { maxChangedLines: 450 },
    });
    assert.deepEqual(
      [
        clamped.gate1.maxChangedLines?.getValue() ?? null,
        clamped.gate2.maxChangedLines?.getValue() ?? null,
        clamped.maxChangedLines?.getValue() ?? null,
      ],
      [450, 450, 450],
    );
    const separate = cfg.normalizeGuardrails({
      gate1: { maxChangedLines: 250 },
      gate2: { maxChangedLines: "500" },
    });
    assert.deepEqual(
      [
        separate.gate1.maxChangedLines?.getValue() ?? null,
        separate.gate2.maxChangedLines?.getValue() ?? null,
      ],
      [250, 500],
    );
    const unlimitedG2 = cfg.normalizeGuardrails({
      gate1: { maxChangedLines: 300 },
      gate2: { maxChangedLines: 0 },
    });
    assert.deepEqual(
      [
        unlimitedG2.gate1.maxChangedLines?.getValue() ?? null,
        unlimitedG2.gate2.maxChangedLines?.getValue() ?? null,
      ],
      [300, null],
    );
    assert.deepEqual(
      [CLAUDE_MAX_TURNS.IMPLEMENTER, CLAUDE_MAX_TURNS.PR_REVISER],
      [50, 50],
    );
  });

  it("preserves rename path prefixes in parseNumstat (#185) and evaluates gate2.maxChangedLines (#176)", () => {
    const c = createContainer({});
    const guard = c.get<IDiffGuardrailLogic>(DI_TYPES.DiffGuardrailLogic);
    const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const stats = guard.parseNumstat(
      [
        "5\t2\t.github/{old => new}/ci.yml",
        "3\t1\tsrc/old.ts => src/new.ts",
        "4\t0\tsrc/{sub => }/leaf.ts",
      ].join("\n"),
    );
    assert.deepEqual(
      stats.map((s) => s.filePath.getValue()),
      [".github/new/ci.yml", "src/new.ts", "src/leaf.ts"],
    );
    const blocked = guard.evaluate({
      numstatOutput: "450\t10\tsrc/a.ts",
      guardrails: cfg.normalizeGuardrails({
        gate1: { enabled: true, requireRiskLabels: true, maxChangedLines: 300 },
        gate2: {
          enabled: true,
          checkRiskMatrix: true,
          checkSpecAlignment: true,
          maxChangedLines: 400,
        },
      }),
    });
    assert.equal(blocked.passed.getValue(), false);
    assert.match(
      blocked.violations[0]?.getValue() ?? "",
      /gate2\.maxChangedLines \(400\)/,
    );
    const renameProtected = guard.evaluate({
      numstatOutput: "1\t1\t.github/workflows/{a.yml => b.yml}",
    });
    assert.equal(renameProtected.passed.getValue(), false);
  });

  it("resumes pending PR review from Wait in ImplementHandler and embeds gate1.maxChangedLines in WriteSpecHandler (#168 / #176)", async () => {
    const c = createContainer({});
    const prMerge = c.get<IRevisionLogic>(DI_TYPES.RevisionLogic);
    const reviews = [
      {
        id: new CountVo(7),
        state: PullRequestReviewStateVo.ChangesRequested,
        body: new BodyVo("Please handle null"),
        submittedAt: new TextVo("2026-12-07T10:00:00Z"),
        htmlUrl: new TextVo(
          "https://github.com/o/r/pull/55#pullrequestreview-7",
        ),
        authorAssociation: null,
        user: ClientActorVo.fromPlain({ login: "bob" }),
      },
    ];
    assert.equal(
      prMerge
        .selectPendingRevisionReview({ reviews, prComments: [] })
        ?.id.getValue(),
      7,
    );
    assert.equal(
      prMerge.selectPendingRevisionReview({
        reviews,
        prComments: [
          {
            body: new BodyVo(REVISION_SUMMARY_COMMENT_MARKER),
            createdAt: new TextVo("2026-12-07T10:00:00Z"),
            performedViaApp: {
              id: new CountVo(42),
              slug: new TextVo("toheros-app"),
            },
          },
        ],
        selfApp: { id: new CountVo(42), slug: new TextVo("toheros-app") },
      }),
      null,
    );

    const capturedVars: Record<string, unknown>[] = [],
      prCommentsPosted: string[] = [],
      replies: Array<{ id: number; body: string }> = [],
      commands: string[] = [];
    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
        capturedVars.push(req.variables?.toPlain() ?? {});
        return {
          impact: "Low",
          severity: "Low",
          summary: "Handled null",
          replies: [{ comment_id: 22, reply: "Fixed!" }],
          verified_indices: [],
          unmet_required_indices: [],
        } as T;
      },
      runAgent: async (req) => {
        capturedVars.push(req.variables?.toPlain() ?? {});
      },
    });
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      async ensureLabel() {},
      async syncIssueLabels() {},
      async syncVersionLabel() {},
      async syncIssueKanban() {
        return { projectItemId: "P1" };
      },
    });
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
      createMockIssuePresenter({
        renderSpecBody: () => "spec",
        renderReviewGateComment: () => "gate",
        upsertPullRequestSection: (b, u) => `${u}\n${b}`,
        upsertChildPullRequestLink: (b: string) => b,
        upsertSubIssueProgressLinks: (b: string) => b,
        linkChildPullRequestToParent: async () => {},
        extractUncheckedChecklist: () => [],
        applyVerifiedChecklist: (b) => b,
        formatProjectIntegrationPrLine: () => "",
        upsertProjectIntegrationPrLine: (b) => b,
        postComment: async (_r, num, body) => {
          if (num.getValue() === 55) prCommentsPosted.push(body);
        },
        postWaitComment: async () => {},
        removeAiLabel: async () => {},
        updateIssueBody: async () => {},
        closeIssue: async () => {},
        addLabels: async () => {},
        linkSubIssue: async () => {},
        createIssue: async () => ({
          id: new CountVo(1),
          nodeId: new TextVo("N1"),
          issueNumber: new IssueNumber(1),
          htmlUrl: new TextVo("https://github.com/o/r/issues/1"),
        }),
      }),
    );
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(
      createMockPullRequestPresenter({
        recordCheckRun: async () => true,
        recordRevisionCheckRun: async () => true,
        renderTitle: () => "t",
        ensureLinkedIssueReference: (b) => b,
        renderIssuePr: () => ({
          title: new TitleVo("t"),
          body: new BodyVo("Refs #188"),
        }),
        renderProjectIntegrationPr: () => ({
          title: new TitleVo("t"),
          body: new BodyVo("b"),
        }),
        renderReleaseCandidatePr: () => ({ title: "t", body: "b" }),
        createOrUpdateReleaseCandidatePr: async () => ({
          pullRequestNumber: new PullRequestNumber(1),
          htmlUrl: "",
        }),
        syncVersionLabel: async () => {},
        listTags: async () => [],
        remoteBranchExists: async () => true,
        createRemoteBranchFromBase: async () => ({ created: true }),
        pushBranch: () => {},
        convertToDraft: async () => {},
        removeAiLabel: async () => {},
        upsertBodyNotice: async () => {},
        requestReviewers: async () => {},
        setAutoReleaseGateLabel: async () => {},
        clearAutoReleaseGateLabels: async () => {},
        postComment: async (_r, _num, body) => {
          prCommentsPosted.push(body);
        },
        addLabels: async () => {},
        createOrUpdatePullRequest: async () => ({
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(55),
            htmlUrl: new TextVo("https://github.com/o/r/pull/55"),
          },
          conflictReason: null,
        }),
        replyToReviewComment: async (_r, _p, id, body) => {
          replies.push({ id, body });
        },
        squashMerge: async () => {},
        updatePullRequestBase: async () => {},
      }),
    );
    c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: (cmd) => {
          commands.push(cmd);
        },
        captureFn: (cmd) =>
          cmd.includes("status --porcelain")
            ? "M src/x.ts"
            : cmd.includes("diff --binary")
              ? makeTestPatch("src/x.ts")
              : cmd.includes("--name-only")
                ? "src/x.ts"
                : "a".repeat(40),
      }),
    );

    const repo = new RepositorySlug("mamepon-developers/toheros");
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      guardrails: {
        decision: { enabled: false },
        gate1: { maxChangedLines: 250 },
        gate2: { maxChangedLines: 500 },
      },
    });
    const specIssue: IssueContextDto = {
      repository: repo,
      issueNumber: new IssueNumber(188),
      state: ItemStateVo.Open,
      title: new TextVo("Spec"),
      body: new BodyVo(""),
      labels: [new LabelName("AI")],
      status: KanbanStatus.Backlog,
      impact: null,
      severity: null,
    };
    await c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler).handle(
      createWriteSpecContext({
        issue: specIssue,
        config,
        eventAction: "labeled",
      }),
    );
    assert.equal(capturedVars[0]?.MAX_CHANGED_LINES, "250");

    const readyIssue: IssueContextDto = {
      ...specIssue,
      body: new BodyVo("Spec body"),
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
    const implRes = await runImplementFlow(
      c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
      createImplementContext({
        issue: readyIssue,
        config,
        defaultBranch: new BranchName("develop"),
        detectReviewResume: async () => ({
          pullRequestNumber: new PullRequestNumber(55),
          targetReview: reviews[0],
          inlineComments: [
            {
              id: new CountVo(22),
              inReplyToId: new CountVo(20),
              pullRequestReviewId: new CountVo(7),
              path: new TextVo("src/x.ts"),
              line: new CountVo(12),
              originalLine: null,
              diffHunk: null,
              body: new BodyVo("Check null"),
              authorAssociation: null,
              user: ClientActorVo.fromPlain({ login: "bob" }),
            },
          ],
          reviewFeedbackMarkdown: new TextVo("### 指摘\nPlease handle null"),
          iteration: new CountVo(2),
        }),
      }),
    );
    assert.equal(
      implRes.success && implRes.data?.resumedFromWait?.getValue(),
      true,
    );
    assert.match(
      String(capturedVars[1]?.REVIEW_FEEDBACK_SECTION ?? ""),
      /Wait からの再開/,
    );
    assert.equal(
      commands.some((cmd) => cmd.includes("resumed from Wait")),
      true,
    );
    assert.match(prCommentsPosted[0] ?? "", /Wait` から人間の再開指示/);
    assert.deepEqual(replies, [{ id: 20, body: "Fixed!" }]);
  });
});
