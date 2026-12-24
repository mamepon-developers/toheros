import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import {
  BodyVo,
  BranchName,
  ClientActorVo,
  CountVo,
  FlagVo,
  IssueEventTypeVo,
  IssueNumber,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RiskImpact,
  RiskSeverity,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "../src/logic/implement/BranchNamingLogic.ts";
import { CacheLogic } from "../src/logic/implement/CacheLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { DiscoveryLogic } from "../src/logic/implement/DiscoveryLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { ParentSplitLogic } from "../src/logic/implement/ParentSplitLogic.ts";
import { ProtectedPathLogic } from "../src/logic/implement/ProtectedPathLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import type { IBranchNamingLogic } from "../src/logic/interfaces/IBranchNamingLogic.ts";
import type { IDecompositionLogic } from "../src/logic/interfaces/IDecompositionLogic.ts";
import type { IDiscoveryLogic } from "../src/logic/interfaces/IDiscoveryLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IParentAggregationLogic } from "../src/logic/interfaces/IParentAggregationLogic.ts";
import type { IReleasePromotionLogic } from "../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IRevisionLogic } from "../src/logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";

const STATUSES = {
  project: "Project",
  backlog: "Backlog",
  ready: "Ready",
  inprogress: "InProgress",
  inreview: "InReview",
  release: "Release",
  done: "Done",
  wait: "Wait",
} as const;
const buildContainer = (): Container => {
  const c = new Container();
  for (const [t, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.CacheLogic, CacheLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.DiscoveryLogic, DiscoveryLogic],
    [DI_TYPES.RevisionLogic, RevisionLogic],
    [DI_TYPES.ReleasePromotionLogic, ReleasePromotionLogic],
    [DI_TYPES.ProtectedPathLogic, ProtectedPathLogic],
    [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
    [DI_TYPES.DecompositionLogic, DecompositionLogic],
    [DI_TYPES.SyncLogic, SyncLogic],
    [DI_TYPES.ParentAggregationLogic, ParentAggregationLogic],
    [DI_TYPES.ParentSplitLogic, ParentSplitLogic],
  ] as const)
    c.bind(t)
      .to(impl as never)
      .inSingletonScope();
  return c;
};

describe("Logic workflow rules layer (Risk / Kanban / Project / PrMerge)", () => {
  it("keeps all src/logic/ modules free of external I/O, process.env, and sibling src/ layers", () => {
    const root = join(import.meta.dirname, "..", "src", "logic");
    for (const sub of ["interfaces", "implement"])
      for (const f of readdirSync(join(root, sub))) {
        const src = readFileSync(join(root, sub, f), "utf8");
        assert.doesNotMatch(
          src,
          /node:(fs|child_process|http|https|net|os)|\bfetch\s*\(|process\.env/,
          f,
        );
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(router|handler|presenter|repository|stages|policies|types)\//,
          f,
        );
      }
  });
  it("evaluates RiskLogic, KanbanLogic, ProjectLogic & PrMergeLogic rules via DI", () => {
    const c = buildContainer(),
      risk = c.get<IRiskLogic>(DI_TYPES.RiskLogic),
      kanban = c.get<IKanbanLogic>(DI_TYPES.KanbanLogic),
      decomp = c.get<IDecompositionLogic>(DI_TYPES.DecompositionLogic),
      branchNaming = c.get<IBranchNamingLogic>(DI_TYPES.BranchNamingLogic),
      parentAgg = c.get<IParentAggregationLogic>(
        DI_TYPES.ParentAggregationLogic,
      ),
      relPromo = c.get<IReleasePromotionLogic>(DI_TYPES.ReleasePromotionLogic),
      rev = c.get<IRevisionLogic>(DI_TYPES.RevisionLogic),
      disc = c.get<IDiscoveryLogic>(DI_TYPES.DiscoveryLogic),
      num = new IssueNumber(158);
    assert.equal(
      risk.evaluateGate1({ labels: ["status:ready"] }).skipWithoutEscalation,
      true,
    );
    assert.equal(
      risk
        .evaluateGate1({
          labels: [
            "AI",
            "human-decision-required",
            "impact:low",
            "severity:low",
          ],
        })
        .nextStatusOnReject?.equals(KanbanStatus.Wait),
      true,
    );
    assert.equal(
      risk.evaluateGate1({ labels: ["AI", "impact:low", "severity:medium"] })
        .eligible,
      true,
    );
    assert.equal(
      risk
        .evaluateGate1({ labels: ["AI", "impact:high", "severity:low"] })
        .nextStatusOnReject?.equals(KanbanStatus.Wait),
      true,
    );
    assert.equal(
      risk
        .evaluateGate2({
          guardrailResult: { passed: new FlagVo(true) },
          aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
        })
        .nextStatus.equals(KanbanStatus.InReview),
      true,
    );
    assert.equal(
      risk
        .evaluateGate2({
          guardrailResult: { passed: new FlagVo(false) },
          aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
        })
        .nextStatus.equals(KanbanStatus.Wait),
      true,
    );
    assert.equal(
      risk.evaluateSpecInitialStatus().equals(KanbanStatus.Backlog) &&
        risk.shouldDeferBlankIssueSpec({
          needsHumanDecision: true,
          issueBody: "<!-- note -->",
        }),
      true,
    );
    assert.equal(
      risk.evaluateSpecWriteEligibility({
        eventAction: "labeled",
        issueState: "open",
        issueBody: "",
        currentLabels: ["AI", "status:backlog"],
      }).eligible,
      true,
    );
    assert.equal(
      risk.evaluateSpecWriteEligibility({
        eventAction: "labeled",
        issueState: "open",
        issueBody: "",
        currentLabels: ["AI", "status:backlog", "human-decision-required"],
      }).eligible,
      false,
    );
    assert.equal(
      kanban
        .resolveLatestStatus(
          ["status:ready", "status:inprogress"],
          [
            {
              id: new CountVo(10),
              event: IssueEventTypeVo.Labeled,
              label: new LabelName("status:inprogress"),
            },
            {
              id: new CountVo(20),
              event: IssueEventTypeVo.Labeled,
              label: new LabelName("status:ready"),
            },
          ],
        )
        ?.equals(KanbanStatus.Ready),
      true,
    );
    assert.equal(
      kanban
        .resolveKanbanSyncIntent({
          eventAction: "closed",
          currentLabels: ["status:taskgroup"],
          subIssueCount: 2,
        })
        .status?.equals(KanbanStatus.Done),
      true,
    );
    assert.equal(
      kanban
        .resolveKanbanSyncIntent({
          eventAction: "closed",
          currentLabels: ["status:inreview"],
          hasParent: true,
        })
        .status?.equals(KanbanStatus.Release),
      true,
    );
    assert.match(
      kanban.formatHumanIssueComments([
        {
          body: new BodyVo("⚠️ **auto**"),
          user: ClientActorVo.fromPlain({ login: "u" }),
        },
        {
          body: new BodyVo("bot"),
          user: ClientActorVo.fromPlain({ login: "app[bot]", type: "Bot" }),
        },
        {
          body: new BodyVo("Use feature branch"),
          user: ClientActorVo.fromPlain({ login: "alice" }),
        },
      ]),
      /@alice[\s\S]*Use feature branch/,
    );
    assert.equal(
      decomp.evaluateDecompositionEligibility({
        issueState: "open",
        currentLabels: ["AI", "status:taskgroup"],
      }).eligible,
      true,
    );
    const child = decomp.normalizeDecomposedChildTask({
      title: " High task ",
      impact: "High",
      severity: "Low",
      ai_eligible: true,
    });
    assert.equal(
      !child.aiEligible.getValue() &&
        child.initialStatus.equals(KanbanStatus.Backlog) &&
        child.impact.equals(RiskImpact.High) &&
        child.severity.equals(RiskSeverity.Low),
      true,
    );
    assert.equal(
      branchNaming
        .resolveImplementationBaseBranch({
          defaultBranch: new BranchName("develop"),
          parentIssueNumber: new IssueNumber(152),
          parentLabels: ["status:taskgroup"],
          projectBranchExists: true,
          projectBranchPattern: "feature/base-issue-{{ISSUE_NUMBER}}",
        })
        .baseBranch.getValue(),
      "feature/base-issue-152",
    );
    assert.equal(
      parentAgg.evaluateParentProjectCompletion({
        parentState: "open",
        parentLabels: ["status:taskgroup"],
        subIssues: [
          { issueNumber: new IssueNumber(154), labels: ["status:release"] },
        ],
      }).shouldComplete,
      true,
    );
    assert.equal(
      parentAgg
        .evaluateProjectIntegrationAction({
          projectBranchExists: true,
          existingIntegrationPrNumber: null,
        })
        .action.getValue(),
      "open_integration_pr",
    );
    assert.equal(
      parentAgg
        .evaluateProjectIntegrationAction({
          projectBranchExists: true,
          existingIntegrationPrNumber: new PullRequestNumber(170),
        })
        .action.getValue(),
      "already_open",
    );
    const mixed = parentAgg.evaluateParentProjectCompletion({
      parentState: "open",
      parentLabels: ["status:taskgroup"],
      subIssues: [
        {
          issueNumber: new IssueNumber(1),
          labels: ["status:release"],
          repository: "o/a",
        },
        {
          issueNumber: new IssueNumber(2),
          labels: ["status:done"],
          repository: "o/b",
        },
      ],
    });
    assert.equal(mixed.shouldComplete, true);
    const pendingRepo = parentAgg.evaluateParentProjectCompletion({
      parentState: "open",
      parentLabels: ["status:taskgroup"],
      subIssues: [
        {
          issueNumber: new IssueNumber(1),
          labels: ["status:done"],
          repository: "o/a",
        },
        {
          issueNumber: new IssueNumber(3),
          labels: ["status:inreview"],
          repository: "o/b",
        },
        { issueNumber: new IssueNumber(4), labels: ["status:inreview"] },
      ],
    });
    assert.equal(pendingRepo.shouldComplete, false);
    assert.ok(pendingRepo.reason.includes("o/b#3"));
    assert.ok(pendingRepo.reason.includes(", #4"));
    assert.equal(
      relPromo.extractLinkedIssueNumber("Closes #158")?.getValue(),
      158,
    );
    const mkRev = (id: number, body: string) => ({
      id: new CountVo(id),
      state: PullRequestReviewStateVo.ChangesRequested,
      body: new BodyVo(body),
      submittedAt: null,
      htmlUrl: null,
      authorAssociation: null,
      user: ClientActorVo.fromPlain({ login: "bob" }),
    });
    assert.equal(
      rev.evaluateReviewRevision({
        prState: "open",
        prLabels: ["AI"],
        reviews: [mkRev(1, "Split interface")],
        maxReviewIterations: 2,
      }).shouldRevise,
      true,
    );
    assert.equal(
      rev.evaluateReviewRevision({
        prState: "open",
        prLabels: ["AI"],
        reviews: [mkRev(1, "a"), mkRev(2, "b")],
        maxReviewIterations: 1,
      }).escalateToWait,
      true,
    );
    assert.equal(
      relPromo
        .evaluateReleasePromotion({
          issueNumber: new IssueNumber(158),
          prState: "open",
          prLabels: ["AI", "auto-release:eligible"],
        })
        .shouldPromote.getValue(),
      true,
    );
    assert.equal(
      relPromo
        .evaluateMergeConflictAction({
          mergeable: false,
          mergeableState: "dirty",
          autoRebaseOnConflict: true,
        })
        .action.getValue(),
      "rebase_and_merge",
    );
    assert.equal(
      relPromo.canAttemptAiConflictResolution({
        conflictedFiles: [".github/workflows/ci.yml"],
        protectedGlobs: [".github/**"],
        hasAnthropicAuth: true,
      }).allowed,
      false,
    );
    assert.equal(
      relPromo.shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: "feature/base-issue-152",
        defaultBranch: "develop",
      }),
      true,
    );
    assert.equal(
      disc.evaluateDiscoveryQuota({
        loopConfig: { enabled: true, maxOpenAiBacklogIssues: 2 },
        openAiBacklogCount: 2,
      }).shouldDiscover,
      false,
    );
  });
  it("renders Gate 1 Wait reasons in Japanese without the legacy English sentences", () => {
    const risk = buildContainer().get<IRiskLogic>(DI_TYPES.RiskLogic);
    const matrixReject = risk.evaluateGate1({
      labels: ["AI", "impact:high", "severity:low"],
    });
    assert.equal(matrixReject.eligible, false);
    assert.equal(matrixReject.skipWithoutEscalation, false);
    assert.equal(
      matrixReject.nextStatusOnReject?.equals(KanbanStatus.Wait),
      true,
    );
    assert.doesNotMatch(matrixReject.reason, /Risk requires human handling/);
    assert.match(matrixReject.reason, /人間の対応が必要です/);
    assert.ok(matrixReject.reason.includes("`Low × Low`"));

    const humanDecision = risk.evaluateGate1({
      labels: ["AI", "human-decision-required", "impact:low", "severity:low"],
    });
    assert.equal(humanDecision.eligible, false);
    assert.equal(humanDecision.skipWithoutEscalation, false);
    assert.equal(
      humanDecision.nextStatusOnReject?.equals(KanbanStatus.Wait),
      true,
    );
    assert.match(humanDecision.reason, /human-decision-required/);
    assert.doesNotMatch(humanDecision.reason, /Carries/);
    assert.match(humanDecision.reason, /人間の対応が必要です/);
  });
  it("親が別リポジトリの場合に限り子 Repo 側 Issue を Project として再分解できる", () => {
    const proj = buildContainer().get<IDecompositionLogic>(
      DI_TYPES.DecompositionLogic,
    );
    const base = {
      issueState: "open",
      currentLabels: ["AI", "status:taskgroup"],
      hasParent: true,
      existingSubIssueCount: 0,
    };
    // 子 Repo 側の子 Project（親は別リポジトリ）は 1 段階だけ再分解可能
    assert.equal(
      proj.evaluateDecompositionEligibility({
        ...base,
        parentInDifferentRepository: true,
      }).eligible,
      true,
    );
    // 未指定時は既定 false として分解不可（後方互換・同一リポジトリの孫 Project 禁止）
    assert.equal(proj.evaluateDecompositionEligibility(base).eligible, false);
    // 子 Repo の Project から分解された孫 Issue（親が同一リポジトリ = false）は分解不可
    assert.equal(
      proj.evaluateDecompositionEligibility({
        ...base,
        parentInDifferentRepository: false,
      }).eligible,
      false,
    );
    for (const override of [
      { existingSubIssueCount: 1 },
      { issueState: "closed" },
      { currentLabels: ["status:taskgroup"] },
      { currentLabels: ["AI", "status:backlog"] },
    ])
      assert.equal(
        proj.evaluateDecompositionEligibility({
          ...base,
          parentInDifferentRepository: true,
          ...override,
        }).eligible,
        false,
      );
  });
  it("別リポジトリに親を持つ子 Project の終端ステータスは Done になる", () => {
    const proj = buildContainer().get<IParentAggregationLogic>(
      DI_TYPES.ParentAggregationLogic,
    );
    const childProject = {
      currentLabels: ["status:taskgroup"],
      hasParent: true,
      subIssueCount: 2,
    };
    assert.equal(
      proj
        .resolveTerminalStatus({
          ...childProject,
          parentInDifferentRepository: true,
        })
        .equals(KanbanStatus.Done),
      true,
    );
    assert.equal(
      proj
        .resolveTerminalStatus({
          currentLabels: ["status:taskgroup"],
          hasParent: true,
          subIssueCount: 0,
          parentInDifferentRepository: true,
        })
        .equals(KanbanStatus.Done),
      true,
    );
    assert.equal(
      proj.isProjectIssue({
        ...childProject,
        parentInDifferentRepository: true,
      }),
      true,
    );
    // 別リポジトリに親を持つ子 Repo の単体タスク（非 Project）は Release のまま
    assert.equal(
      proj
        .resolveTerminalStatus({
          currentLabels: ["AI", "status:inreview"],
          hasParent: true,
          subIssueCount: 0,
          parentInDifferentRepository: true,
        })
        .equals(KanbanStatus.Release),
      true,
    );
    // 同一リポジトリに親を持つ子 Issue（未指定 / false）は Release のまま
    assert.equal(
      proj.resolveTerminalStatus(childProject).equals(KanbanStatus.Release),
      true,
    );
    assert.equal(
      proj
        .resolveTerminalStatus({
          ...childProject,
          parentInDifferentRepository: false,
        })
        .equals(KanbanStatus.Release),
      true,
    );
  });
});
