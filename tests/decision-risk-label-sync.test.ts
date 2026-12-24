import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type {
  IssueContextDto,
  KanbanLabelSyncRequestDto,
  PatchArtifactDto,
  PullRequestContextDto,
  ThinkResultDto,
  ToherosConfigDto,
} from "../core/entities/dto/index.ts";
import {
  serializePatchArtifact,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
} from "../core/entities/dto/index.ts";
import {
  resolveImplementArtifactPaths,
  resolveRevisePrArtifactPaths,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CommitSha,
  CountVo,
  FlagVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RevisePrPrepareOutcomeVo,
  RiskImpact,
  RiskSeverity,
  TextVo,
  ThinkResultStatusVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildDecideContainer,
  createContainer,
} from "../src/di.config.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IImplementDecideHandler } from "../src/handler/interfaces/IImplementDecideHandler.ts";
import type { IReviseDecideHandler } from "../src/handler/interfaces/IReviseDecideHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { serializeImplementBundle } from "../src/router/implement/stages/DecisionArtifactHelper.ts";
import { serializeRevisePrBundle } from "../src/router/implement/stages/RevisePrBundleSerializer.ts";
import type { IWorkflowRouter } from "../src/router/interfaces/IWorkflowRouter.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import {
  createAutoMergeGate3Context,
  createImplementContext,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createRevisePrReloadableContext,
  createWriteSpecContext,
} from "./helpers/mocks.ts";

const REPO = new RepositorySlug("mamepon-developers/toheros");
const DEV = new BranchName("develop");
const BASE_SHA = CommitSha.of("a".repeat(40));
const NEW_SHA = CommitSha.of("b".repeat(40));

const withTmpDir = async <T>(fn: (dir: string) => Promise<T>): Promise<T> => {
  const dir = mkdtempSync(join(tmpdir(), "decision-risk-935-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const allowMediumMediumConfig = (c = createContainer({})): ToherosConfigDto =>
  c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    guardrails: {
      gate1: {
        enabled: true,
        riskMatrix: {
          Low: { Low: true, Medium: true, High: false },
          Medium: { Low: true, Medium: true, High: false },
          High: { Low: false, Medium: false, High: false },
        },
      },
      gate3: {
        enabled: true,
        riskMatrix: {
          Low: { Low: true, Medium: false, High: false },
          Medium: { Low: false, Medium: false, High: false },
          High: { Low: false, Medium: false, High: false },
        },
      },
    },
  });

const makeReadyIssue = (
  impact: "low" | "medium" = "low",
  severity: "low" | "medium" = "low",
): IssueContextDto => ({
  repository: REPO,
  issueNumber: new IssueNumber(935),
  state: ItemStateVo.Open,
  title: new TextVo("feat: sync decider risk"),
  body: new BodyVo("## 1. 概要\nspec"),
  labels: [
    "AI",
    "status:ready",
    `impact:${impact}`,
    `severity:${severity}`,
  ].map((l) => new LabelName(l)),
  status: KanbanStatus.Ready,
  impact: impact === "medium" ? RiskImpact.Medium : RiskImpact.Low,
  severity: severity === "medium" ? RiskSeverity.Medium : RiskSeverity.Low,
});

const writeValidPatchAndThink = (
  patchPath: string,
  thinkResultPath: string,
) => {
  const patch: PatchArtifactDto = {
    baseSha: BASE_SHA,
    patch: new TextVo(
      "diff --git a/src/a.ts b/src/a.ts\nindex 1111111..2222222 100644\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1,2 @@\n export const a = 1;\n+export const x = 1;\n",
    ),
    changedFiles: [new TextVo("src/a.ts")],
    modeChanges: [],
  };
  const think: ThinkResultDto = {
    schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
    status: ThinkResultStatusVo.Success,
    qualityGates: [{ name: new TextVo("test"), passed: new FlagVo(true) }],
    acceptanceCriteria: [],
  };
  writeFileSync(patchPath, serializePatchArtifact(patch), "utf8");
  writeFileSync(thinkResultPath, serializeThinkResult(think), "utf8");
};

const runImplementDecideAndApply = async (opts: {
  readonly dir: string;
  readonly issue: IssueContextDto;
  readonly config: ToherosConfigDto;
  readonly deciderOutput?: unknown;
  readonly deciderError?: Error;
  readonly overrideDecisionJson?: string;
}) => {
  const paths = resolveImplementArtifactPaths(opts.dir);
  const prepared = {
    outcome: ImplementPrepareOutcomeVo.Ready,
    workingBranch: new BranchName("feature/issue-935"),
    baseBranch: DEV,
    isProjectBranch: new FlagVo(false),
    lockKey: new TextVo("toheros-mamepon-developers/toheros-issue-935"),
    baseSha: BASE_SHA,
    expectedRemote: null,
    resume: null,
    resumeDiff: new TextVo(""),
    currentIssueBody: opts.issue.body,
    pullRequestNumber: null,
    contextJson: new TextVo("{}"),
    parentIssueNumber: null,
  };
  writeFileSync(
    paths.contextPath,
    serializeImplementBundle(
      createImplementContext({
        issue: opts.issue,
        config: opts.config,
        defaultBranch: DEV,
      }),
      prepared,
    ),
    "utf8",
  );

  // 1. Decide stage
  const decideContainer = buildDecideContainer({
    STAGE_ARTIFACT_DIR: opts.dir,
  });
  decideContainer
    .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
    .toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>() => {
        if (opts.deciderError) throw opts.deciderError;
        return opts.deciderOutput as T;
      },
      runAgent: async () => {},
    });
  const decideRes = await decideContainer
    .get<IImplementDecideHandler>(DI_TYPES.ImplementDecideHandler)
    .decide(
      {
        issue: opts.issue,
        config: opts.config,
        defaultBranch: DEV,
        artifactDir: new TextVo(opts.dir),
      },
      prepared,
    );

  if (opts.overrideDecisionJson !== undefined) {
    writeFileSync(paths.decisionResultPath, opts.overrideDecisionJson, "utf8");
  }
  if (decideRes.success && decideRes.data?.outcome === "proceed") {
    writeValidPatchAndThink(paths.patchPath, paths.thinkResultPath);
  }

  // 2. Apply stage via WorkflowRouter
  const syncCalls: KanbanLabelSyncRequestDto[] = [],
    issueComments: string[] = [],
    waitComments: string[] = [];
  let currentLabels = [...opts.issue.labels];

  const applyContainer = buildApplyContainer({
    STAGE_ARTIFACT_DIR: opts.dir,
    STAGE_DECIDE_JOB_RESULT: "success",
    STAGE_THINK_JOB_RESULT:
      decideRes.success && decideRes.data?.outcome === "proceed"
        ? "success"
        : "skipped",
  });
  applyContainer
    .rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi)
    .toConstantValue({
      getIssue: async () => ({
        id: new CountVo(1),
        nodeId: new TextVo("I_935"),
        issueNumber: opts.issue.issueNumber,
        state: ItemStateVo.Open,
        title: opts.issue.title,
        body: opts.issue.body,
        labels: currentLabels,
      }),
      listComments: async () => [],
      listEvents: async () => [],
    } as unknown as IClientIssueApi);
  applyContainer.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
    fetchBase: () => {},
    checkoutCommit: () => {},
    checkoutBranch: () => {},
    changedFiles: () => ["src/a.ts"],
    headSha: () => NEW_SHA,
  } as unknown as IGitWorkspace);
  applyContainer.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
    applyVerified: () => NEW_SHA,
    push: () => {},
  } as unknown as IGitPublisher);
  applyContainer
    .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
    .toConstantValue({
      renderIssuePr: () => ({
        title: new TextVo("feat: #935"),
        body: new BodyVo("Refs #935"),
      }),
      createOrUpdatePullRequest: async () => ({
        created: new FlagVo(true),
        pullRequest: {
          pullRequestNumber: new PullRequestNumber(950),
          htmlUrl: new TextVo("https://e.test/pull/950"),
        },
        conflictReason: null,
      }),
      addLabels: async () => {},
      syncVersionLabel: async () => {},
      requestReviewers: async () => {},
      setAutoReleaseGateLabel: async () => {},
      postComment: async () => {},
    } as unknown as IPullRequestPresenter);
  applyContainer
    .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
    .toConstantValue({
      applyVerifiedChecklist: (b: string) => b,
      upsertPullRequestSection: (b: string) => `${b}\nPR #950`,
      updateIssueBody: async () => {},
      postComment: async (_r: unknown, _n: unknown, body: string) => {
        issueComments.push(body);
      },
      postWaitComment: async (_r: unknown, _n: unknown, reason: string) => {
        waitComments.push(reason);
      },
    } as unknown as IIssuePresenter);
  applyContainer
    .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
    .toConstantValue({
      syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
        syncCalls.push(req);
        const next = currentLabels.filter((l) => {
          const v = l.getValue();
          if (req.status && v.startsWith("status:")) return false;
          if (req.impact && v.startsWith("impact:")) return false;
          if (req.severity && v.startsWith("severity:")) return false;
          return true;
        });
        if (req.status)
          next.push(new LabelName(`status:${req.status.getValue()}`));
        if (req.impact)
          next.push(
            new LabelName(`impact:${req.impact.getValue().toLowerCase()}`),
          );
        if (req.severity)
          next.push(
            new LabelName(`severity:${req.severity.getValue().toLowerCase()}`),
          );
        currentLabels = next;
      },
    } as unknown as IKanbanPresenter);

  const applyRes = await applyContainer
    .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
    .run("implement-apply");

  return {
    decideRes,
    applyRes,
    syncCalls,
    issueComments,
    waitComments,
    currentLabels: currentLabels.map((l) => l.getValue()),
  };
};

describe("判断モデル（decider）のリスク見積もりの上方向ラベル反映 (#935)", () => {
  it("ケースA（引き上げ）& ケースF（Gate 3）: Low×Low ラベルで decider が Medium×Medium・proceed のときラベルを impact:medium / severity:medium に更新して根拠コメントを投稿し、後続の Gate 3 は自動マージしない", () =>
    withTmpDir(async (dir) => {
      const config = allowMediumMediumConfig();
      const r = await runImplementDecideAndApply({
        dir,
        issue: makeReadyIssue("low", "low"),
        config,
        deciderOutput: {
          can_implement: true,
          should_wait: false,
          touches_protected_paths: false,
          estimated_impact: "Medium",
          estimated_severity: "Medium",
          candidate_paths: ["src/handler/implement/ImplementApplyHandler.ts"],
          reason: "Gate 3 判定に関わる複数ハンドラを変更するため",
        },
      });

      assert.equal(r.decideRes.success && r.decideRes.data?.outcome, "proceed");
      assert.equal(r.applyRes.success, true);
      assert.ok(r.currentLabels.includes("impact:medium"));
      assert.ok(r.currentLabels.includes("severity:medium"));
      assert.equal(r.currentLabels.includes("impact:low"), false);
      assert.equal(r.currentLabels.includes("severity:low"), false);
      assert.equal(r.issueComments.length, 1);
      assert.match(r.issueComments[0] ?? "", /Impact: `Low` → `Medium`/);
      assert.match(r.issueComments[0] ?? "", /Severity: `Low` → `Medium`/);
      assert.match(
        r.issueComments[0] ?? "",
        /Gate 3 判定に関わる複数ハンドラを変更するため/,
      );

      // ケースF: 引き上げ後のラベルを持つ Issue の PR を Gate 3 で評価すると自動マージされない
      const c = createContainer({});
      const prComments: string[] = [];
      let merged = false;
      c.rebind<IPullRequestPresenter>(
        DI_TYPES.PullRequestPresenter,
      ).toConstantValue({
        postComment: async (_r: unknown, _p: unknown, body: string) => {
          prComments.push(body);
        },
        squashMerge: async () => {
          merged = true;
        },
      } as unknown as IPullRequestPresenter);
      const prDto: PullRequestContextDto = {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(950),
        linkedIssueNumber: new IssueNumber(935),
        headBranch: new BranchName("feature/issue-935"),
        baseBranch: DEV,
        title: new TextVo("feat: #935"),
        body: new BodyVo("Refs #935"),
        labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
      };
      const gate3Res = await c
        .get<IAutoMergeGate3Handler>(DI_TYPES.AutoMergeGate3Handler)
        .handle(
          createAutoMergeGate3Context({
            pullRequest: prDto,
            prState: ItemStateVo.Open,
            linkedIssue: {
              ...makeReadyIssue("medium", "medium"),
              labels: r.currentLabels.map((l) => new LabelName(l)),
              status: KanbanStatus.InReview,
            },
            config,
            defaultBranch: DEV,
            mergeable: true,
            mergeableState: "clean",
            changedFiles: 2,
            changedLines: 30,
            protectedPathChanged: false,
            ciSucceeded: true,
            unresolvedReviewComments: 0,
            isParentProjectPr: false,
            isProjectChildPr: false,
          }),
        );
      assert.ok(gate3Res.success);
      assert.equal(gate3Res.data?.outcome.getValue(), "held");
      assert.equal(gate3Res.data?.reasonCode.getValue(), "risk_not_allowed");
      assert.equal(merged, false);
      assert.equal(prComments.length, 0);
    }));

  it("ケースA（revise-pr 経路）: revise-decider が高いリスクを見積もって proceed したときも linkedIssue のラベルを引き上げて根拠コメントを投稿する", () =>
    withTmpDir(async (dir) => {
      const config = allowMediumMediumConfig();
      const issue = {
        ...makeReadyIssue("low", "low"),
        labels: ["AI", "status:inreview", "impact:low", "severity:low"].map(
          (l) => new LabelName(l),
        ),
        status: KanbanStatus.InReview,
      };
      const pr: PullRequestContextDto = {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(951),
        linkedIssueNumber: issue.issueNumber,
        headBranch: new BranchName("feature/issue-935"),
        baseBranch: DEV,
        title: new TextVo("feat: #935"),
        body: new BodyVo("Refs #935"),
        labels: [new LabelName("AI")],
      };
      const review = {
        id: new CountVo(10),
        state: PullRequestReviewStateVo.ChangesRequested,
        body: new BodyVo("エッジケースも対応してください"),
        submittedAt: null,
        htmlUrl: null,
        authorAssociation: AuthorAssociationVo.Member,
        user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
      };
      const prepared = {
        outcome: RevisePrPrepareOutcomeVo.Ready,
        iteration: new CountVo(1),
        maxIterations: new CountVo(3),
        feedbackMarkdown: new TextVo("エッジケースも対応してください"),
        expectedRemote: BASE_SHA,
        contextJson: new TextVo("{}"),
        lockKey: new TextVo("toheros-mamepon-developers/toheros-issue-935"),
      };
      const paths = resolveRevisePrArtifactPaths(dir);
      writeFileSync(
        paths.contextPath,
        serializeRevisePrBundle(
          createRevisePrReloadableContext({
            pullRequest: pr,
            prState: ItemStateVo.Open,
            linkedIssue: issue,
            config,
            reviews: [review],
            inlineComments: [],
            targetReviewId: new CountVo(10),
          }),
          prepared,
        ),
        "utf8",
      );

      const decideContainer = buildDecideContainer({
        STAGE_ARTIFACT_DIR: dir,
      });
      decideContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runJson: async <T>() =>
            ({
              can_revise: true,
              should_wait: false,
              touches_protected_paths: false,
              estimated_impact: "Medium",
              estimated_severity: "Medium",
              candidate_paths: ["src/handler/implement/RevisePrHandler.ts"],
              reason: "追加要件により影響範囲が拡大したため",
            }) as T,
          runAgent: async () => {},
        });
      const decRes = await decideContainer
        .get<IReviseDecideHandler>(DI_TYPES.ReviseDecideHandler)
        .decide(
          {
            pullRequest: pr,
            prState: ItemStateVo.Open,
            linkedIssue: issue,
            config,
            reviews: [review],
            inlineComments: [],
            targetReviewId: new CountVo(10),
            artifactDir: new TextVo(dir),
          },
          prepared,
        );
      assert.equal(decRes.success && decRes.data?.outcome, "proceed");
      writeValidPatchAndThink(paths.patchPath, paths.thinkResultPath);

      const syncCalls: KanbanLabelSyncRequestDto[] = [],
        issueComments: string[] = [];
      const applyContainer = buildApplyContainer({
        STAGE_ARTIFACT_DIR: dir,
        STAGE_DECIDE_JOB_RESULT: "success",
        STAGE_THINK_JOB_RESULT: "success",
      });
      applyContainer
        .rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi)
        .toConstantValue({
          getIssue: async () => ({
            id: new CountVo(1),
            nodeId: new TextVo("I_935"),
            issueNumber: issue.issueNumber,
            state: ItemStateVo.Open,
            title: issue.title,
            body: issue.body,
            labels: issue.labels,
          }),
          listComments: async () => [],
          listEvents: async () => [],
        } as unknown as IClientIssueApi);
      applyContainer.rebind(DI_TYPES.ClientPullRequestApi).toConstantValue({
        get: async () => ({
          pullRequestNumber: pr.pullRequestNumber,
          state: ItemStateVo.Open,
          title: pr.title,
          body: pr.body,
          headBranch: pr.headBranch,
          headSha: BASE_SHA,
          baseBranch: pr.baseBranch,
          labels: pr.labels,
          mergeable: new FlagVo(true),
          mergeableState: null,
        }),
      });
      applyContainer
        .rebind<IGitWorkspace>(DI_TYPES.GitWorkspace)
        .toConstantValue({
          checkoutBranch: () => {},
          headSha: () => NEW_SHA,
          changedFilesInLastCommit: () => ["src/a.ts"],
        } as unknown as IGitWorkspace);
      applyContainer
        .rebind<IGitPublisher>(DI_TYPES.GitPublisher)
        .toConstantValue({
          applyVerified: () => NEW_SHA,
          push: () => {},
        } as unknown as IGitPublisher);
      applyContainer
        .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
        .toConstantValue({
          clearAutoReleaseGateLabels: async () => {},
          postComment: async () => {},
          recordRevisionCheckRun: async () => {},
          requestReviewers: async () => {},
          setAutoReleaseGateLabel: async () => {},
        } as unknown as IPullRequestPresenter);
      applyContainer
        .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
        .toConstantValue({
          postComment: async (_r: unknown, _n: unknown, body: string) => {
            issueComments.push(body);
          },
          postWaitComment: async () => {},
        } as unknown as IIssuePresenter);
      applyContainer
        .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
        .toConstantValue({
          syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
            syncCalls.push(req);
          },
        } as unknown as IKanbanPresenter);

      const revRes = await applyContainer
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("revise-pr-apply");
      assert.equal(revRes.success, true);
      const finalSync = syncCalls.at(-1);
      assert.equal(finalSync?.impact?.getValue(), "Medium");
      assert.equal(finalSync?.severity?.getValue(), "Medium");
      assert.ok(
        issueComments.some((c) =>
          c.includes("追加要件により影響範囲が拡大したため"),
        ),
      );
    }));

  it("ケースB（引き下げない）: ラベルが Medium×Medium で decider の見積もりが Low×Low のときラベルは変わらず引き上げコメントも付かない", () =>
    withTmpDir(async (dir) => {
      const config = allowMediumMediumConfig();
      const r = await runImplementDecideAndApply({
        dir,
        issue: makeReadyIssue("medium", "medium"),
        config,
        deciderOutput: {
          can_implement: true,
          should_wait: false,
          touches_protected_paths: false,
          estimated_impact: "Low",
          estimated_severity: "Low",
          candidate_paths: ["src/a.ts"],
          reason: "",
        },
      });
      assert.equal(r.decideRes.success && r.decideRes.data?.outcome, "proceed");
      assert.equal(r.applyRes.success, true);
      assert.ok(r.currentLabels.includes("impact:medium"));
      assert.ok(r.currentLabels.includes("severity:medium"));
      assert.equal(r.currentLabels.includes("impact:low"), false);
      assert.equal(r.currentLabels.includes("severity:low"), false);
      assert.deepEqual(r.issueComments, []);
      assert.equal(r.syncCalls.at(-1)?.impact, undefined);
      assert.equal(r.syncCalls.at(-1)?.severity, undefined);
    }));

  it("ケースC（spec の proceed）: spec-writer が Low、spec-decider が Medium、canDraft=true のとき仕様本文と付与ラベルが Medium になる（逆方向は引き下げない）", async () => {
    const runSpec = async (
      deciderRisk: { impact: string; severity: string },
      writerRisk: { impact: string; severity: string },
      decisionEnabled = true,
    ) => {
      const c = createContainer({});
      const syncs: KanbanLabelSyncRequestDto[] = [],
        specVars: Array<Record<string, string>> = [],
        addedLabels: string[] = [];
      c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
        extractJson: <T>(s: string) => JSON.parse(s) as T,
        runJson: async <T>(
          req: Parameters<IClaudeRepository["runJson"]>[0],
        ) => {
          const name = req.promptFileName?.getValue();
          if (name === "spec-decider.md") {
            return {
              can_proceed: true,
              needs_human_decision: false,
              impact: deciderRisk.impact,
              severity: deciderRisk.severity,
              candidate_paths: [],
              reason: "",
            } as T;
          }
          return {
            impact: writerRisk.impact,
            severity: writerRisk.severity,
            needs_human_decision: false,
            overview: "概要",
          } as T;
        },
        runAgent: async () => {},
      });
      c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
        syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
          syncs.push(req);
        },
        syncVersionLabel: async () => {},
      } as unknown as IKanbanPresenter);
      c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
        renderSpecBody: (vars: Record<string, string>) => {
          specVars.push(vars);
          return `IMPACT=${vars.IMPACT},SEVERITY=${vars.SEVERITY}`;
        },
        updateIssueBody: async () => {},
        postComment: async () => {},
        addLabels: async (_r: unknown, _n: unknown, labels: string[]) => {
          addedLabels.push(...labels);
        },
      } as unknown as IIssuePresenter);
      const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
        guardrails: { decision: { enabled: decisionEnabled } },
      });
      const res = await c
        .get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler)
        .handle(
          createWriteSpecContext({
            issue: {
              repository: REPO,
              issueNumber: new IssueNumber(936),
              state: ItemStateVo.Open,
              title: new TextVo("feat: spec merge"),
              body: new BodyVo(""),
              labels: [new LabelName("AI")],
              status: KanbanStatus.Backlog,
              impact: null,
              severity: null,
            },
            config,
            eventAction: "labeled",
          }),
        );
      return { res, syncs, specVars, addedLabels };
    };

    // spec-writer=Low, spec-decider=Medium -> Medium
    const elevated = await runSpec(
      { impact: "Medium", severity: "Medium" },
      { impact: "Low", severity: "Low" },
    );
    assert.equal(elevated.res.success, true);
    assert.equal(elevated.specVars[0]?.IMPACT, "Medium");
    assert.equal(elevated.specVars[0]?.SEVERITY, "Medium");
    assert.equal(elevated.syncs[0]?.impact?.getValue(), "Medium");
    assert.equal(elevated.syncs[0]?.severity?.getValue(), "Medium");

    // spec-writer=Medium, spec-decider=Low -> Medium（引き下げない）
    const preserved = await runSpec(
      { impact: "Low", severity: "Low" },
      { impact: "Medium", severity: "Medium" },
    );
    assert.equal(preserved.specVars[0]?.IMPACT, "Medium");
    assert.equal(preserved.specVars[0]?.SEVERITY, "Medium");
    assert.equal(preserved.syncs[0]?.impact?.getValue(), "Medium");
    assert.equal(preserved.syncs[0]?.severity?.getValue(), "Medium");

    // ケースD（decision.enabled=false）: spec-decider バイパスで従来どおり spec-writer の Low×Low
    const bypassed = await runSpec(
      { impact: "High", severity: "High" },
      { impact: "Low", severity: "Low" },
      false,
    );
    assert.equal(bypassed.specVars[0]?.IMPACT, "Low");
    assert.equal(bypassed.specVars[0]?.SEVERITY, "Low");
    assert.equal(bypassed.syncs[0]?.impact?.getValue(), "Low");
    assert.equal(bypassed.syncs[0]?.severity?.getValue(), "Low");
  });

  it("ケースD（無効化）: decision.enabled=false のとき implement 経路でも従来どおりラベルを変更しない", () =>
    withTmpDir(async (dir) => {
      const base = allowMediumMediumConfig();
      const c = createContainer({});
      const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
        guardrails: {
          decision: { enabled: false },
          gate1: {
            enabled: true,
            riskMatrix: {
              Low: { Low: true, Medium: true, High: false },
              Medium: { Low: true, Medium: true, High: false },
              High: { Low: false, Medium: false, High: false },
            },
          },
        },
      });
      void base;
      const r = await runImplementDecideAndApply({
        dir,
        issue: makeReadyIssue("low", "low"),
        config,
        deciderOutput: {
          can_implement: true,
          should_wait: false,
          touches_protected_paths: false,
          estimated_impact: "Medium",
          estimated_severity: "Medium",
          candidate_paths: [],
          reason: "must be ignored when disabled",
        },
      });
      assert.equal(r.decideRes.success && r.decideRes.data?.outcome, "proceed");
      assert.equal(r.applyRes.success, true);
      assert.ok(r.currentLabels.includes("impact:low"));
      assert.ok(r.currentLabels.includes("severity:low"));
      assert.deepEqual(r.issueComments, []);
    }));

  it("ケースE（decider の失敗）: decider の出力が不正な場合はリスクラベルを変更せず従来の失敗扱い（Wait / human-decision-required）になる", () =>
    withTmpDir(async (dir) => {
      const config = allowMediumMediumConfig();
      const r = await runImplementDecideAndApply({
        dir,
        issue: makeReadyIssue("low", "low"),
        config,
        deciderOutput: {
          can_implement: true,
          should_wait: false,
          touches_protected_paths: false,
          estimated_impact: "INVALID_LEVEL",
          estimated_severity: "Medium",
          candidate_paths: [],
          reason: "",
        },
      });
      assert.equal(r.decideRes.success && r.decideRes.data?.outcome, "wait");
      assert.ok(r.currentLabels.includes("impact:low"));
      assert.ok(r.currentLabels.includes("severity:low"));
      assert.ok(r.currentLabels.includes("status:wait"));
      assert.deepEqual(r.issueComments, []);
      assert.equal(r.waitComments.length, 1);

      // spec-decider の不正出力時も impact/severity ラベルを変更せずエラー退避する
      const c = createContainer({});
      const syncs: KanbanLabelSyncRequestDto[] = [],
        added: string[] = [];
      c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
        extractJson: <T>(s: string) => JSON.parse(s) as T,
        runJson: async <T>() =>
          ({
            can_proceed: true,
            needs_human_decision: false,
            impact: "BROKEN",
            severity: "Low",
          }) as T,
        runAgent: async () => {},
      });
      c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
        createMockKanbanPresenter({
          syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
            syncs.push(req);
          },
          syncVersionLabel: async () => {},
        }),
      );
      c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
        createMockIssuePresenter({
          renderSpecBody: () => "spec",
          updateIssueBody: async () => {},
          postComment: async () => {},
          postWaitComment: async () => {
            added.push("human-decision-required");
          },
          addLabels: async (
            _r: unknown,
            _n: unknown,
            labels: readonly (LabelName | string)[],
          ) => {
            for (const l of labels)
              added.push(typeof l === "string" ? l : l.getValue());
          },
        }),
      );
      const specFail = await c
        .get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler)
        .handle(
          createWriteSpecContext({
            issue: {
              repository: REPO,
              issueNumber: new IssueNumber(938),
              state: ItemStateVo.Open,
              title: new TextVo("broken decider"),
              body: new BodyVo(""),
              labels: [new LabelName("AI")],
              status: KanbanStatus.Backlog,
              impact: null,
              severity: null,
            },
            config,
            eventAction: "labeled",
          }),
        );
      assert.equal(specFail.success, false);
      assert.ok(added.includes("human-decision-required"));
      assert.equal(syncs.at(-1)?.impact, undefined);
      assert.equal(syncs.at(-1)?.severity, undefined);
    }));
});
