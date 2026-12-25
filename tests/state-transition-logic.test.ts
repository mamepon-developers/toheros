import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  STATE_TRANSITIONS,
  TRANSITION_STAGE_NAMES,
} from "../core/entities/constants/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  ClientActorVo,
  CollaboratorPermissionVo,
  CommitSha,
  EventActionVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TransitionEventVo,
  TransitionGuardIdVo,
  TransitionLockScopeVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import {
  createImplementContext,
  createMockClientRunContext,
  createPromoteReleaseContext,
} from "./helpers/mocks.ts";
import {
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const logic = new StateTransitionLogic();
const ev = (v: ConstructorParameters<typeof TransitionEventVo>[0]) =>
  new TransitionEventVo(v);

describe("STATE_TRANSITIONS", () => {
  it("全 9 ワークフローと advance-parent を網羅する", () => {
    const stages = new Set(STATE_TRANSITIONS.map((r) => r.stage.getValue()));
    assert.deepEqual([...stages].sort(), [...TRANSITION_STAGE_NAMES].sort());
    assert.equal(stages.size, 10);
  });
  it("全 VO が妥当で onFailure は Wait", () => {
    for (const r of STATE_TRANSITIONS) {
      assert.ok(r.on.isValid() && r.actor.isValid() && r.guard.isValid());
      assert.ok(r.onFailure.equals(KanbanStatus.Wait));
    }
  });
});

describe("StateTransitionLogic.evaluateTransition", () => {
  it("正常系は accepted で遷移先と遷移元集合を返す", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: true,
      satisfiedGuards: [new TransitionGuardIdVo("risk_matrix_allowed")],
    });
    assert.equal(r.outcome.getValue(), "accepted");
    assert.equal(r.stage?.getValue(), "implementer");
    assert.ok(r.to?.equals(KanbanStatus.InReview));
    assert.ok(r.expectedFrom[0]?.equals(KanbanStatus.Ready));
  });
  it("イベント不一致は skipped_unmatched", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("push"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: true,
    });
    assert.equal(r.outcome.getValue(), "skipped_unmatched");
  });
  it("遷移元ステータス不一致・null は skipped_unmatched", () => {
    for (const currentStatus of [KanbanStatus.Done, null]) {
      const r = logic.evaluateTransition({
        stage: "implementer",
        event: ev("issues.labeled"),
        currentStatus,
        actorTrusted: true,
      });
      assert.equal(r.outcome.getValue(), "skipped_unmatched");
      assert.equal(r.to, null);
    }
  });
  it("信頼されない実行者は skipped_untrusted", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: false,
    });
    assert.equal(r.outcome.getValue(), "skipped_untrusted");
  });
  it("ガード未充足は escalate_wait で Wait へ", () => {
    const r = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.Ready,
      actorTrusted: true,
    });
    assert.equal(r.outcome.getValue(), "escalate_wait");
    assert.ok(r.to?.equals(KanbanStatus.Wait));
  });
});

describe("StateTransitionLogic.assertValidTransition", () => {
  it("表にある遷移と onFailure の Wait は通る", () => {
    logic.assertValidTransition(
      "auto-merge-gate3",
      KanbanStatus.InReview,
      KanbanStatus.Release,
    );
    logic.assertValidTransition(
      "auto-merge-gate3",
      KanbanStatus.InReview,
      KanbanStatus.Wait,
    );
  });
  it("表にない遷移は例外", () => {
    assert.throws(() =>
      logic.assertValidTransition(
        "auto-merge-gate3",
        KanbanStatus.Backlog,
        KanbanStatus.Done,
      ),
    );
    assert.throws(() =>
      logic.assertValidTransition(
        "unknown-stage",
        KanbanStatus.Backlog,
        KanbanStatus.Wait,
      ),
    );
  });
});

describe("遷移表とロックキーの単一正本化 (#791)", () => {
  const repo = new RepositorySlug("mamepon-developers/toheros");

  it("全ルールの lockScope VO が妥当であり、同一ステージ内で一貫したスコープを持つ", () => {
    const scopeByStage = new Map<string, string>();
    for (const r of STATE_TRANSITIONS) {
      assert.ok(r.lockScope instanceof TransitionLockScopeVo);
      assert.ok(r.lockScope.isValid());
      const st = r.stage.getValue();
      const sc = r.lockScope.getValue();
      const prev = scopeByStage.get(st);
      if (prev !== undefined) {
        assert.equal(sc, prev, `${st} lockScope must be consistent`);
      } else {
        scopeByStage.set(st, sc);
      }
    }
    assert.equal(
      new TransitionLockScopeVo("invalid" as never).isValid(),
      false,
    );
  });

  it("表の全ルールについて resolveTargetStatus / resolveFailureStatus が to / onFailure と完全一致する", () => {
    for (const r of STATE_TRANSITIONS) {
      const stage = r.stage.getValue();
      for (const from of r.from) {
        const to = logic.resolveTargetStatus(stage, from, r.on);
        const onFailure = logic.resolveFailureStatus(stage, from, r.on);
        assert.ok(to.equals(r.to), `${stage} (${from.getValue()}) to`);
        assert.ok(
          onFailure.equals(r.onFailure),
          `${stage} (${from.getValue()}) onFailure`,
        );
      }
    }
  });

  it("未定義 stage / 未定義 from / 未定義 event の入力で例外を投げる", () => {
    assert.throws(
      () => logic.getRulesForStage("non-existent-stage"),
      /状態遷移表に未定義のステージ/,
    );
    assert.throws(
      () => logic.resolveTargetStatus("non-existent-stage"),
      /状態遷移表に未定義のステージ/,
    );
    assert.throws(
      () => logic.resolveFailureStatus("implementer", KanbanStatus.Done),
      /状態遷移表にない遷移元ステータス/,
    );
    assert.throws(
      () => logic.resolveRule("implementer", KanbanStatus.Ready, ev("push")),
      /状態遷移表にないステージ／イベント/,
    );
    assert.throws(
      () =>
        logic.assertValidTransition(
          "implementer",
          KanbanStatus.Backlog,
          KanbanStatus.InReview,
        ),
      /状態遷移表にない遷移/,
    );
  });

  it("resolveLockKey は全ステージで .github/workflows/reusable-*.yml の concurrency.group 規則と整合する", () => {
    const workflowsDir = join(
      import.meta.dirname,
      "..",
      ".github",
      "workflows",
    );
    const gha = (inner: string) => `${"$"}{{ ${inner} }}`;

    // 1. Issue スコープ (spec-writer / project-decomposer / implementer / kanban-sync)
    for (const stage of [
      "spec-writer",
      "project-decomposer",
      "implementer",
      "kanban-sync",
    ] as const) {
      assert.equal(
        logic
          .resolveLockKey({
            stage,
            repository: repo,
            issueNumber: new IssueNumber(42),
          })
          .getValue(),
        "toheros-mamepon-developers/toheros-issue-42",
      );
      assert.throws(() =>
        logic.resolveLockKey({ stage, repository: repo, issueNumber: null }),
      );
    }

    // 2. Issue or PR フォールバック (review-gate / revise-pr / approve-release / auto-merge-gate3)
    for (const stage of [
      "review-gate",
      "revise-pr",
      "approve-release",
      "auto-merge-gate3",
    ] as const) {
      assert.equal(
        logic
          .resolveLockKey({
            stage,
            repository: repo,
            issueNumber: new IssueNumber(42),
            pullRequestNumber: new PullRequestNumber(99),
          })
          .getValue(),
        "toheros-mamepon-developers/toheros-issue-42",
      );
      assert.equal(
        logic
          .resolveLockKey({
            stage,
            repository: repo,
            issueNumber: null,
            pullRequestNumber: new PullRequestNumber(99),
          })
          .getValue(),
        "toheros-mamepon-developers/toheros-pr-99",
      );
      assert.throws(() =>
        logic.resolveLockKey({
          stage,
          repository: repo,
          issueNumber: null,
          pullRequestNumber: null,
        }),
      );
    }

    // 3. 親 Issue スコープ (advance-parent) と デプロイスコープ (deploy-and-loop)
    assert.equal(
      logic
        .resolveLockKey({
          stage: "advance-parent",
          repository: repo,
          parentIssueNumber: new IssueNumber(100),
        })
        .getValue(),
      "toheros-mamepon-developers/toheros-issue-100",
    );
    assert.equal(
      logic
        .resolveLockKey({ stage: "deploy-and-loop", repository: repo })
        .getValue(),
      "toheros-mamepon-developers/toheros-deploy",
    );

    // 4. reusable-*.yml の concurrency.group との静的照合
    const readJobs = (file: string) => {
      const parsed = parseWorkflowYaml(
        readFileSync(join(workflowsDir, file), "utf8"),
      ) as unknown as YamlObject;
      return (parsed.jobs ?? {}) as Record<
        string,
        { concurrency?: { group?: string } }
      >;
    };
    const issueGroup = `toheros-${gha("github.repository")}-issue-${gha("inputs.issue-number")}`;
    assert.equal(
      readJobs("reusable-issue-write-spec.yml")["write-spec"]?.concurrency
        ?.group,
      issueGroup,
    );
    assert.equal(
      readJobs("reusable-issue-decompose-project.yml")["decompose-project"]
        ?.concurrency?.group,
      issueGroup,
    );
    assert.equal(
      readJobs("reusable-board-sync.yml")["sync-kanban"]?.concurrency?.group,
      issueGroup,
    );
    assert.equal(
      readJobs("reusable-release-deploy.yml")["deploy-verify-and-loop"]
        ?.concurrency?.group,
      `toheros-${gha("github.repository")}-deploy`,
    );
  });

  it("WorkflowContextLoader.resolveAcceptance と 3 ジョブ系ハンドラー (Implement / RevisePr / PromoteRelease) が同一 Issue / PR に対し同一の lockKey を返す", async () => {
    const c = createContainer({});
    const config = c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({});
    const dev = new BranchName("develop");
    const sha = CommitSha.of("a".repeat(40));

    c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
      checkoutBranch: () => {},
      headSha: () => sha,
      remoteBranchSha: () => sha,
      diffAgainst: () => "",
      diffWorkingTreeAgainst: () => "",
      conflictedFiles: () => [],
    } as unknown as IGitWorkspace);
    c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({ runFn: () => {}, captureFn: () => sha.getValue() }),
    );
    c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
      createMockClientRunContext({
        repository: () => repo,
        runUrl: () => new TextVo("https://e.test/runs/1"),
        outputFilePath: () => null,
        readEventPayload: () => ({
          action: EventActionVo.Labeled,
          label: null,
          sender: ClientActorVo.fromPlain({ login: "dev", type: "User" }),
          issue: {
            issueNumber: new IssueNumber(791),
            id: null,
            nodeId: null,
            title: null,
            body: null,
            state: null,
            isPullRequest: new FlagVo(false),
            hasParent: null,
            subIssueCount: null,
            authorAssociation: null,
            user: null,
            labels: [new LabelName("AI"), new LabelName("status:ready")],
          },
          pullRequest: null,
          defaultBranch: null,
          headCommitMessage: null,
          review: null,
        }),
        resolveDefaultBranch: async () => dev,
      }),
    );
    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      getCollaboratorPermission: async () =>
        CollaboratorPermissionVo.from("write"),
    } as unknown as IClientIssueApi);
    c.rebind<IClientPullRequestApi>(
      DI_TYPES.ClientPullRequestApi,
    ).toConstantValue({
      listTags: async () => [],
      branchExists: async () => true,
    } as unknown as IClientPullRequestApi);

    const loader = c.get<IWorkflowContextLoader>(
      DI_TYPES.WorkflowContextLoader,
    );
    const issueDto = {
      repository: repo,
      issueNumber: new IssueNumber(791),
      state: ItemStateVo.Open,
      title: new TextVo("Unified state transitions"),
      body: new BodyVo(""),
      labels: [
        new LabelName("AI"),
        new LabelName("status:ready"),
        new LabelName("impact:low"),
        new LabelName("severity:low"),
      ],
      status: KanbanStatus.Ready,
      impact: RiskImpact.Low,
      severity: RiskSeverity.Low,
    };
    const prDto = {
      repository: repo,
      pullRequestNumber: new PullRequestNumber(850),
      linkedIssueNumber: new IssueNumber(791),
      headBranch: new BranchName("feature/issue-791"),
      baseBranch: dev,
      title: new TextVo("feat"),
      body: new BodyVo("Closes #791"),
      labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
    };

    const acc = await loader.resolveAcceptance({
      stage: "implementer",
      event: ev("issues.labeled"),
    });
    const impPrep = await c
      .get<IImplementHandler>(DI_TYPES.ImplementHandler)
      .prepare(
        createImplementContext({ issue: issueDto, config, defaultBranch: dev }),
      );
    const revPrep = await c
      .get<IRevisePrHandler>(DI_TYPES.RevisePrHandler)
      .prepare({
        pullRequest: prDto,
        prState: ItemStateVo.Open,
        linkedIssue: { ...issueDto, status: KanbanStatus.InReview },
        config,
        reviews: [],
        inlineComments: [],
      });
    const promoPrep = await c
      .get<IPromoteReleaseHandler>(DI_TYPES.PromoteReleaseHandler)
      .prepare(
        createPromoteReleaseContext({
          pullRequest: prDto,
          prState: ItemStateVo.Open,
          linkedIssue: { ...issueDto, status: KanbanStatus.InReview },
          config,
          defaultBranch: dev,
          mergeable: true,
          mergeableState: "clean",
        }),
      );

    const expectedKey = "toheros-mamepon-developers/toheros-issue-791";
    assert.equal(acc.lockKey.getValue(), expectedKey);
    assert.equal(
      impPrep.success && impPrep.data?.lockKey.getValue(),
      expectedKey,
    );
    assert.equal(
      revPrep.success && revPrep.data?.lockKey?.getValue(),
      expectedKey,
    );
    assert.equal(
      promoPrep.success && promoPrep.data?.lockKey?.getValue(),
      expectedKey,
    );

    // Issue 未紐付け PR は pr キーにフォールバック
    const unlinkedPr = {
      ...prDto,
      linkedIssueNumber: null,
      headBranch: new BranchName("release/manual-850"),
      body: new BodyVo(""),
    };
    const unlinkedPromo = await c
      .get<IPromoteReleaseHandler>(DI_TYPES.PromoteReleaseHandler)
      .prepare(
        createPromoteReleaseContext({
          pullRequest: unlinkedPr,
          prState: ItemStateVo.Open,
          linkedIssue: null,
          config,
          defaultBranch: dev,
          mergeable: true,
          mergeableState: "clean",
        }),
      );
    assert.equal(
      unlinkedPromo.success && unlinkedPromo.data?.lockKey?.getValue(),
      "toheros-mamepon-developers/toheros-pr-850",
    );
  });

  it("src/handler/ 配下に KanbanStatus.<Status> の直書きや旧ロックキープレフィックスが残っていない", () => {
    const handlerImplDir = join(
      import.meta.dirname,
      "..",
      "src",
      "handler",
      "implement",
    );
    const transitionHandlers = [
      "WriteSpecHandler.ts",
      "DecomposeProjectHandler.ts",
      "ImplementHandler.ts",
      "ImplementApplyHandler.ts",
      "EvaluateGateHandler.ts",
      "RevisePrHandler.ts",
      "PromoteReleaseHandler.ts",
      "AutoMergeGate3Handler.ts",
      "SyncKanbanHandler.ts",
      "DeployAndDiscoverHandler.ts",
      "AdvanceParentProjectHandler.ts",
    ];
    for (const file of readdirSync(handlerImplDir).filter((f) =>
      f.endsWith(".ts"),
    )) {
      const src = readFileSync(join(handlerImplDir, file), "utf8");
      assert.doesNotMatch(
        src,
        /\bKanbanStatus\.[A-Za-z]+\b/,
        `${file} must not hardcode KanbanStatus.<Status>`,
      );
      assert.doesNotMatch(
        src,
        /`(?:implement|revise-pr|promote-release):\$\{/,
        `${file} must not construct legacy handler-local lockKey strings`,
      );
    }
    for (const file of transitionHandlers) {
      const src = readFileSync(join(handlerImplDir, file), "utf8");
      assert.match(
        src,
        /\bIStateTransitionLogic\b/,
        `${file} must reference IStateTransitionLogic`,
      );
    }
  });
});

describe("受け入れ条件ガード acceptance_criteria_satisfied と Wait 同期ルール (#936)", () => {
  it("implementer / revise-pr (InProgress -> InReview) は acceptance_criteria_satisfied 未充足時に escalate_wait (Wait) となり、充足時に accepted (InReview) となる", () => {
    const gAcc = new TransitionGuardIdVo("acceptance_criteria_satisfied");

    const impUnmet = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.InProgress,
      actorTrusted: true,
      satisfiedGuards: [],
    });
    assert.equal(impUnmet.outcome.getValue(), "escalate_wait");
    assert.ok(impUnmet.to?.equals(KanbanStatus.Wait));

    const impMet = logic.evaluateTransition({
      stage: "implementer",
      event: ev("issues.labeled"),
      currentStatus: KanbanStatus.InProgress,
      actorTrusted: true,
      satisfiedGuards: [gAcc],
    });
    assert.equal(impMet.outcome.getValue(), "accepted");
    assert.ok(impMet.to?.equals(KanbanStatus.InReview));

    for (const [onEv, fromSt] of [
      ["pull_request_review.submitted", KanbanStatus.InReview],
      ["pull_request_review.submitted", KanbanStatus.Wait],
      ["pull_request_review.submitted", KanbanStatus.InProgress],
      ["workflow_run.completed", KanbanStatus.InReview],
      ["workflow_run.completed", KanbanStatus.InProgress],
    ] as const) {
      const unmet = logic.evaluateTransition({
        stage: "revise-pr",
        event: ev(onEv),
        currentStatus: fromSt,
        actorTrusted: true,
        satisfiedGuards: [],
      });
      assert.equal(unmet.outcome.getValue(), "escalate_wait", onEv);
      assert.ok(unmet.to?.equals(KanbanStatus.Wait), onEv);

      const met = logic.evaluateTransition({
        stage: "revise-pr",
        event: ev(onEv),
        currentStatus: fromSt,
        actorTrusted: true,
        satisfiedGuards: [gAcc],
      });
      assert.equal(met.outcome.getValue(), "accepted", onEv);
      assert.ok(met.to?.equals(KanbanStatus.InReview), onEv);
    }
  });

  it("approve-release / auto-merge-gate3 (-> Release) は既存ガードに加えて acceptance_criteria_satisfied の両方が揃ったときのみ accepted (Release) になる", () => {
    const gReview = new TransitionGuardIdVo("review_gate_passed");
    const gGate3 = new TransitionGuardIdVo("gate3_passed");
    const gAcc = new TransitionGuardIdVo("acceptance_criteria_satisfied");

    const approveMissingAcc = logic.evaluateTransition({
      stage: "approve-release",
      event: ev("pull_request_review.submitted"),
      currentStatus: KanbanStatus.InReview,
      actorTrusted: true,
      satisfiedGuards: [gReview],
    });
    assert.equal(approveMissingAcc.outcome.getValue(), "escalate_wait");
    assert.ok(approveMissingAcc.to?.equals(KanbanStatus.Wait));

    const approveMet = logic.evaluateTransition({
      stage: "approve-release",
      event: ev("pull_request_review.submitted"),
      currentStatus: KanbanStatus.InReview,
      actorTrusted: true,
      satisfiedGuards: [gReview, gAcc],
    });
    assert.equal(approveMet.outcome.getValue(), "accepted");
    assert.ok(approveMet.to?.equals(KanbanStatus.Release));

    const gate3MissingAcc = logic.evaluateTransition({
      stage: "auto-merge-gate3",
      event: ev("pull_request.labeled"),
      currentStatus: KanbanStatus.InReview,
      actorTrusted: true,
      satisfiedGuards: [gGate3],
    });
    assert.equal(gate3MissingAcc.outcome.getValue(), "escalate_wait");
    assert.ok(gate3MissingAcc.to?.equals(KanbanStatus.Wait));

    const gate3Met = logic.evaluateTransition({
      stage: "auto-merge-gate3",
      event: ev("pull_request.labeled"),
      currentStatus: KanbanStatus.InReview,
      actorTrusted: true,
      satisfiedGuards: [gGate3, gAcc],
    });
    assert.equal(gate3Met.outcome.getValue(), "accepted");
    assert.ok(gate3Met.to?.equals(KanbanStatus.Release));
  });

  it("kanban-sync は関連 PR マージ済み (pull_request.closed) による Wait -> Release / Done 遷移を許可し、isAcceptanceCriteriaSatisfied は対象外項目を充足扱いにする", () => {
    logic.assertValidTransition(
      "kanban-sync",
      KanbanStatus.Wait,
      KanbanStatus.Release,
    );
    logic.assertValidTransition(
      "kanban-sync",
      KanbanStatus.Wait,
      KanbanStatus.Done,
    );
    assert.equal(
      logic.isAcceptanceCriteriaSatisfied(
        new BodyVo("- [x] 達成済み\n- [ ] ~~取り消し線~~\n- [ ] 対象外 (N/A)"),
      ),
      true,
    );
    assert.equal(
      logic.isAcceptanceCriteriaSatisfied(
        new BodyVo("- [x] 達成済み\n- [ ] 未達項目"),
      ),
      false,
    );
  });
});
