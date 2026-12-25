import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { LABEL_HUMAN_DECISION_REQUIRED } from "../core/entities/constants/index.ts";
import type {
  AdvanceParentProjectContextDto,
  ClientCreatePullRequestInputDto,
  IssueContextDto,
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
} from "../core/entities/dto/index.ts";
import {
  extractLinkedPullRequestNumbersFromIssueBody,
  extractUnsatisfiedAcceptanceCriteria,
  type IShellExecutor,
  isExemptAcceptanceCriterion,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchCreateResultVo,
  BranchName,
  ClientActorVo,
  CommitSha,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { ISyncKanbanHandler } from "../src/handler/interfaces/ISyncKanbanHandler.ts";
import type { IBranchNamingLogic } from "../src/logic/interfaces/IBranchNamingLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { DeployAndDiscoverContextLoader } from "../src/router/implement/stages/DeployAndDiscoverContextLoader.ts";
import { RevisePrBundleLoader } from "../src/router/implement/stages/RevisePrBundleLoader.ts";
import { SyncKanbanContextLoader } from "../src/router/implement/stages/SyncKanbanContextLoader.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { makeTestPatch, runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createAutoMergeGate3Context,
  createImplementContext,
  createPromoteReleaseContext,
} from "./helpers/mocks.ts";

const REPO = new RepositorySlug("mamepon-developers/toheros");
const DEV = new BranchName("develop");
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

function makeIssueDto(
  num: number,
  body: string,
  labels: readonly string[] = [
    "AI",
    "impact:low",
    "severity:low",
    "status:ready",
  ],
  status: KanbanStatus | null = KanbanStatus.Ready,
): IssueContextDto {
  return {
    repository: REPO,
    issueNumber: new IssueNumber(num),
    state: ItemStateVo.Open,
    title: new TextVo(`Issue #${num}`),
    body: new BodyVo(body),
    labels: labels.map((l) => new LabelName(l)),
    status,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
}

function buildExecutionContainer(opts: {
  issueBody: string;
  acceptanceResponse: {
    verified_indices: number[];
    unmet_required_indices: number[];
  };
}) {
  const c = createContainer({});
  const updatedBodies: string[] = [];
  const addedIssueLabels: string[][] = [];
  const removedIssueLabels: string[] = [];
  const issueComments: string[] = [];
  const prComments: string[] = [];
  const syncedStatuses: string[] = [];
  const claudePrompts: string[] = [];
  let mergedCount = 0;

  c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runAgent: async (req) => {
      claudePrompts.push(`agent:${req.promptFileName?.getValue()}`);
    },
    runJson: async <T>(req: Parameters<IClaudeRepository["runJson"]>[0]) => {
      const name = req.promptFileName?.getValue() ?? "";
      claudePrompts.push(`json:${name}`);
      if (name === "acceptance-checker.md") {
        return opts.acceptanceResponse as unknown as T;
      }
      return { summary: "Revised summary", replies: [] } as unknown as T;
    },
  });

  c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
    getIssue: async (_s: unknown, n: IssueNumber) => ({
      issueNumber: n,
      nodeId: new TextVo(`I_${n.getValue()}`),
      state: ItemStateVo.Open,
      title: new TextVo(`Issue #${n.getValue()}`),
      body: new BodyVo(updatedBodies.at(-1) ?? opts.issueBody),
      labels: [new LabelName("AI")],
    }),
    updateBody: async (_s: unknown, _n: IssueNumber, b: string) => {
      updatedBodies.push(b);
    },
    createComment: async (_s: unknown, _n: IssueNumber, b: string) => {
      issueComments.push(b);
    },
    close: async () => {},
  } as unknown as IClientIssueApi);

  const labelMock: IClientLabelApi = {
    ensureLabel: async () => {},
    listLabels: async () => [new LabelName("AI")],
    addLabels: async (_s, _n, ls) => {
      addedIssueLabels.push(
        ls.map((l) => (typeof l === "string" ? l : l.getValue())),
      );
    },
    setLabels: async () => {},
    removeLabel: async (_s, _n, l) => {
      removedIssueLabels.push(typeof l === "string" ? l : l.getValue());
    },
  };
  c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue(labelMock);
  c.rebind(DI_TYPES.ClientPullRequestLabelApi).toConstantValue({
    ensureLabel: async () => {},
    listLabels: async () => [new LabelName("AI")],
    addLabels: async () => {},
    setLabels: async () => {},
    removeLabel: async () => {},
  } as never);

  c.rebind<IClientPullRequestApi>(
    DI_TYPES.ClientPullRequestApi,
  ).toConstantValue({
    createBranchFromBase: async () => BranchCreateResultVo.Created,
    findOpenByHead: async () => null,
    create: async () => ({
      created: new FlagVo(true),
      pullRequest: {
        pullRequestNumber: new PullRequestNumber(600),
        htmlUrl: new TextVo("https://github.com/o/r/pull/600"),
      },
      conflictReason: null,
    }),
    update: async () => ({
      pullRequestNumber: new PullRequestNumber(600),
      htmlUrl: new TextVo("https://github.com/o/r/pull/600"),
    }),
    get: async () => ({
      pullRequestNumber: new PullRequestNumber(600),
      state: ItemStateVo.Open,
      title: new TextVo("feat"),
      body: new BodyVo("Refs #884"),
      headBranch: new BranchName("feature/issue-884"),
      headSha: CommitSha.of(SHA_A),
      baseBranch: DEV,
      labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
      mergeable: new FlagVo(true),
      mergeableState: PullRequestMergeableStateVo.Clean,
      merged: new FlagVo(false),
    }),
    listTags: async () => [],
    branchExists: async () => false,
    requestReviewers: async () => {},
    createComment: async (
      _r: RepositorySlug,
      _p: PullRequestNumber,
      b: string,
    ) => {
      prComments.push(b);
    },
    replyToReviewComment: async () => {},
    squashMerge: async () => {
      mergedCount++;
    },
  } as unknown as IClientPullRequestApi);

  c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncVersionLabel: async () => {},
    syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
      syncedStatuses.push(req.status?.getValue() ?? "-");
    },
    syncIssueKanban: async () => ({ projectItemId: "PVTI_1" }),
  } as unknown as IKanbanPresenter);

  const shell = new ShellExecutor({
    runFn: () => {},
    captureFn: (cmd) =>
      cmd.includes("status --porcelain")
        ? "M src/a.ts"
        : cmd.includes("diff --binary")
          ? makeTestPatch("src/a.ts")
          : cmd.includes("rev-parse --verify")
            ? ""
            : SHA_A,
  });
  c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue(shell);
  c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
    checkoutBranch: () => {},
    checkoutCommit: () => {},
    fetchBase: () => {},
    remoteBranchSha: () => CommitSha.of(SHA_A),
    headSha: () => CommitSha.of(SHA_A),
    hasUncommittedChanges: () => true,
    exportPatch: () => ({
      baseSha: CommitSha.of(SHA_A),
      patch: new TextVo(makeTestPatch("src/a.ts")),
      changedFiles: [new TextVo("src/a.ts")],
      modeChanges: [],
    }),
    diffAgainst: () => makeTestPatch("src/a.ts"),
    diffWorkingTreeAgainst: () => makeTestPatch("src/a.ts"),
    changedFiles: () => ["src/a.ts"],
    listChangedAndWorkingTreeFiles: () => ["src/a.ts"],
    changedFilesInLastCommit: () => ["src/a.ts"],
    diffLastCommit: () => makeTestPatch("src/a.ts"),
    numstatAgainst: () => "1\t0\tsrc/a.ts",
    conflictedFiles: () => [],
  });
  c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
    applyVerified: () => CommitSha.of(SHA_B),
    push: () => {},
    rebaseOnto: () => ({
      branch: DEV,
      headSha: CommitSha.of(SHA_A),
      rebased: new FlagVo(false),
      clean: new FlagVo(true),
      conflictedFiles: [],
    }),
  });

  const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    reviewers: ["mamepone"],
    guardrails: { gate3: { enabled: true } },
  });

  return {
    c,
    config,
    updatedBodies,
    addedIssueLabels,
    removedIssueLabels,
    issueComments,
    prComments,
    syncedStatuses,
    claudePrompts,
    mergedCount: () => mergedCount,
  };
}

describe("Issue #936: 受け入れ条件の自動チェック・未達退避・対象外除外・統合PR一覧・Wait状態同期", () => {
  it("ケースC（対象外項目）: ~~取り消し線~~ および (N/A) / （N/A） を満たしたものとして扱い、部分取り消し線は除外しない", () => {
    assert.equal(isExemptAcceptanceCriterion("~~不要になった条件~~"), true);
    assert.equal(
      isExemptAcceptanceCriterion("**~~ケースC / 対象外~~** (今回は見送り)"),
      true,
    );
    assert.equal(isExemptAcceptanceCriterion("既存互換の確認 (N/A)"), true);
    assert.equal(isExemptAcceptanceCriterion("マイグレーション（n/a）"), true);
    assert.equal(
      isExemptAcceptanceCriterion("条件A（~~旧仕様~~ 新仕様に合わせる）"),
      false,
    );
    assert.equal(isExemptAcceptanceCriterion("通常の必須条件"), false);

    const md = [
      "## 3. 実装仕様・受け入れ条件",
      "- [x] 既に完了した項目",
      "- [ ] ~~取り消し線で無効化した項目~~",
      "- [ ] 設定変更がないため対象外 (N/A)",
      "- [ ] まだ満たしていない必須項目",
    ].join("\n");
    const unsatisfied = extractUnsatisfiedAcceptanceCriteria(md);
    assert.equal(unsatisfied.length, 1);
    assert.equal(unsatisfied[0]?.index.getValue(), 2);
    assert.equal(unsatisfied[0]?.text.getValue(), "まだ満たしていない必須項目");
  });

  it("ケースA・B（implementer）: acceptance-checker が verified にも unmet にも入れなかった未チェック項目（#884 型）を未達として検知し、達成分にチェックを入れたうえで human-decision-required 付き Wait に退避する", async () => {
    const issueBody = [
      "- [ ] 境界値テストを追加した",
      "- [ ] 統合が不足している経路があれば修正した",
      "- [ ] ~~不要になった旧項目~~",
      "- [ ] 対象外項目 (N/A)",
    ].join("\n");
    // index 0 は verified、index 1 は verified にも unmet_required_indices にも含まれない（#884 の再現）
    const h = buildExecutionContainer({
      issueBody,
      acceptanceResponse: { verified_indices: [0], unmet_required_indices: [] },
    });
    const res = await runImplementFlow(
      h.c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
      createImplementContext({
        issue: makeIssueDto(884, issueBody),
        config: h.config,
        defaultBranch: DEV,
      }),
    );
    assert.equal(res.success, false);
    assert.match(res.message ?? "", /\[1\]/);
    // 満たした項目 0 にはチェックが入り、未達の項目 1 は未チェックのまま更新される
    assert.equal(h.updatedBodies.length, 1);
    assert.match(h.updatedBodies[0] ?? "", /- \[x\] 境界値テストを追加した/);
    assert.match(
      h.updatedBodies[0] ?? "",
      /- \[ \] 統合が不足している経路があれば修正した/,
    );
    // InReview には一切遷移せず、human-decision-required を付与して Wait に退避する
    assert.equal(
      h.syncedStatuses.includes(KanbanStatus.InReview.getValue()),
      false,
    );
    assert.equal(h.syncedStatuses.at(-1), KanbanStatus.Wait.getValue());
    assert.ok(
      h.addedIssueLabels.some((ls) =>
        ls.includes(LABEL_HUMAN_DECISION_REQUIRED),
      ),
    );
    assert.ok(h.removedIssueLabels.includes("AI"));
    assert.equal(h.prComments.length, 0);
    assert.ok(
      h.issueComments.some((b) =>
        b.includes("統合が不足している経路があれば修正した"),
      ),
    );
    assert.match(
      h.updatedBodies[0] ?? "",
      /<!-- toheros:pr-section:start -->\n## Pull Request/,
    );
  });

  it("ケースA・C（implementer）: 残りの未チェック項目が ~~取り消し線~~ と (N/A) のみであれば満たしたものとして InReview へ進む", async () => {
    const issueBody = [
      "- [ ] 境界値テストを追加した",
      "- [ ] ~~取り消し線の項目~~",
      "- [ ] ドキュメント更新 (N/A)",
    ].join("\n");
    const h = buildExecutionContainer({
      issueBody,
      acceptanceResponse: { verified_indices: [0], unmet_required_indices: [] },
    });
    const res = await runImplementFlow(
      h.c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
      createImplementContext({
        issue: makeIssueDto(936, issueBody),
        config: h.config,
        defaultBranch: DEV,
      }),
    );
    assert.equal(res.success && res.data?.outcome.getValue(), "implemented");
    assert.equal(h.syncedStatuses.at(-1), KanbanStatus.InReview.getValue());
    assert.match(h.updatedBodies[0] ?? "", /- \[x\] 境界値テストを追加した/);
  });

  it("ケースA・B（revise-pr 3-job）: InProgress -> InReview 移行時に acceptance-checker を実行して Issue 本文を更新し、未達項目が残っていれば InReview に進まず Wait に退避する", async () => {
    const issueBody = "- [ ] 指摘Aを修正した\n- [ ] 指摘Bのテストを追加した";
    // 1. 未達が残るケース（index 0 のみ達成、index 1 が未達）
    const dirUnmet = mkdtempSync(join(tmpdir(), "revise-ac-unmet-"));
    try {
      const h = buildExecutionContainer({
        issueBody,
        acceptanceResponse: {
          verified_indices: [0],
          unmet_required_indices: [1],
        },
      });
      const revise = h.c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler);
      const linkedIssue = makeIssueDto(
        901,
        issueBody,
        ["AI", "impact:low", "severity:low", "status:inreview"],
        KanbanStatus.InReview,
      );
      const baseCtx = {
        pullRequest: {
          repository: REPO,
          pullRequestNumber: new PullRequestNumber(600),
          linkedIssueNumber: linkedIssue.issueNumber,
          headBranch: new BranchName("feature/issue-901"),
          baseBranch: DEV,
          title: new TextVo("feat: #901"),
          body: new BodyVo("Refs #901"),
          labels: [new LabelName("AI")],
        },
        prState: ItemStateVo.Open,
        linkedIssue,
        config: h.config,
        reviews: [
          {
            id: new CountVo(10),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("Please fix A and B"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: ClientActorVo.fromPlain({ login: "mamepone" }),
          },
        ],
        inlineComments: [],
        artifactDir: new TextVo(dirUnmet),
      };
      const prep = await revise.prepare(baseCtx);
      assert.ok(prep.success && prep.data);
      const think = await revise.think(baseCtx, prep.data);
      assert.equal(think.success, true);
      assert.ok(h.claudePrompts.includes("json:acceptance-checker.md"));

      const bundleLoader = new RevisePrBundleLoader(
        {
          load: async () => baseCtx,
          createReloader: () => async () => ({
            prState: ItemStateVo.Open,
            headSha: CommitSha.of(SHA_A),
            linkedIssue,
          }),
        } as never,
        h.c.get(DI_TYPES.ConfigLogic),
        h.c.get(DI_TYPES.KanbanLogic),
        h.c.get(DI_TYPES.ReleasePromotionLogic),
        h.c.get(DI_TYPES.RevisionLogic),
        {
          repo: () => REPO,
          runUrl: () => new TextVo("https://e/run/1"),
        } as never,
        h.c.get(DI_TYPES.IssueContextResolver),
        h.c.get(DI_TYPES.ThinkPatchArtifactReader),
        { STAGE_ARTIFACT_DIR: dirUnmet, STAGE_THINK_JOB_RESULT: "success" },
      );
      const applyIn = await bundleLoader.loadApplyInput();
      assert.ok(applyIn.patch);
      const applyRes = await revise.apply(
        applyIn.context,
        applyIn.prepared,
        applyIn.patch,
      );
      assert.equal(applyRes.success, false);
      assert.equal(h.updatedBodies.length, 1);
      assert.equal(
        h.updatedBodies[0],
        "- [x] 指摘Aを修正した\n- [ ] 指摘Bのテストを追加した",
      );
      assert.equal(
        h.syncedStatuses.includes(KanbanStatus.InReview.getValue()),
        false,
      );
      assert.equal(h.syncedStatuses.at(-1), KanbanStatus.Wait.getValue());
      assert.ok(
        h.addedIssueLabels.some((ls) =>
          ls.includes(LABEL_HUMAN_DECISION_REQUIRED),
        ),
      );
    } finally {
      rmSync(dirUnmet, { recursive: true, force: true });
    }

    // 2. 全項目達成ケース（すべてチェックが入り InReview へ遷移する）
    const dirMet = mkdtempSync(join(tmpdir(), "revise-ac-met-"));
    try {
      const h = buildExecutionContainer({
        issueBody,
        acceptanceResponse: {
          verified_indices: [0, 1],
          unmet_required_indices: [],
        },
      });
      const revise = h.c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler);
      const linkedIssue = makeIssueDto(
        902,
        issueBody,
        ["AI", "impact:low", "severity:low", "status:inreview"],
        KanbanStatus.InReview,
      );
      const baseCtx = {
        pullRequest: {
          repository: REPO,
          pullRequestNumber: new PullRequestNumber(600),
          linkedIssueNumber: linkedIssue.issueNumber,
          headBranch: new BranchName("feature/issue-902"),
          baseBranch: DEV,
          title: new TextVo("feat: #902"),
          body: new BodyVo("Refs #902"),
          labels: [new LabelName("AI")],
        },
        prState: ItemStateVo.Open,
        linkedIssue,
        config: h.config,
        reviews: [
          {
            id: new CountVo(11),
            state: PullRequestReviewStateVo.ChangesRequested,
            body: new BodyVo("Fix both"),
            submittedAt: null,
            htmlUrl: null,
            authorAssociation: null,
            user: ClientActorVo.fromPlain({ login: "mamepone" }),
          },
        ],
        inlineComments: [],
        artifactDir: new TextVo(dirMet),
      };
      const prep = await revise.prepare(baseCtx);
      assert.ok(prep.success && prep.data);
      const think = await revise.think(baseCtx, prep.data);
      assert.equal(think.success, true);

      const bundleLoader = new RevisePrBundleLoader(
        {
          load: async () => baseCtx,
          createReloader: () => async () => ({
            prState: ItemStateVo.Open,
            headSha: CommitSha.of(SHA_A),
            linkedIssue,
          }),
        } as never,
        h.c.get(DI_TYPES.ConfigLogic),
        h.c.get(DI_TYPES.KanbanLogic),
        h.c.get(DI_TYPES.ReleasePromotionLogic),
        h.c.get(DI_TYPES.RevisionLogic),
        {
          repo: () => REPO,
          runUrl: () => new TextVo("https://e/run/2"),
        } as never,
        h.c.get(DI_TYPES.IssueContextResolver),
        h.c.get(DI_TYPES.ThinkPatchArtifactReader),
        { STAGE_ARTIFACT_DIR: dirMet, STAGE_THINK_JOB_RESULT: "success" },
      );
      const applyIn = await bundleLoader.loadApplyInput();
      assert.ok(applyIn.patch);
      const applyRes = await revise.apply(
        applyIn.context,
        applyIn.prepared,
        applyIn.patch,
      );
      assert.equal(
        applyRes.success && applyRes.data?.outcome.getValue(),
        "revised",
      );
      assert.equal(
        h.updatedBodies[0],
        "- [x] 指摘Aを修正した\n- [x] 指摘Bのテストを追加した",
      );
      assert.equal(h.syncedStatuses.at(-1), KanbanStatus.InReview.getValue());
    } finally {
      rmSync(dirMet, { recursive: true, force: true });
    }
  });

  it("ケースB・C（Release 遷移ガード）: 未チェック項目が残る Issue の PR は approve-release / auto-merge-gate3 でマージせず Wait に退避し、対象外項目のみならマージを許可する", async () => {
    const unmetBody = "- [x] 実装完了\n- [ ] PR に調査結果を記載した";
    const hUnmet = buildExecutionContainer({
      issueBody: unmetBody,
      acceptanceResponse: { verified_indices: [], unmet_required_indices: [] },
    });
    const linkedUnmet = makeIssueDto(
      884,
      unmetBody,
      ["AI", "impact:low", "severity:low", "status:inreview"],
      KanbanStatus.InReview,
    );
    const prDto = {
      repository: REPO,
      pullRequestNumber: new PullRequestNumber(600),
      linkedIssueNumber: linkedUnmet.issueNumber,
      headBranch: new BranchName("feature/issue-884"),
      baseBranch: DEV,
      title: new TextVo("feat: #884"),
      body: new BodyVo("Refs #884"),
      labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
    };

    // 1. approve-release (applyDirect) でマージ拒否 → Wait
    const promote = hUnmet.c.get<IPromoteReleaseHandler>(
      DI_TYPES.PromoteReleaseHandler,
    );
    const prep = await promote.prepare(
      createPromoteReleaseContext({
        pullRequest: prDto,
        prState: ItemStateVo.Open,
        linkedIssue: linkedUnmet,
        config: hUnmet.config,
        defaultBranch: DEV,
        mergeable: true,
        mergeableState: "clean",
      }),
    );
    assert.ok(prep.success && prep.data);
    const applied = await promote.apply(
      createPromoteReleaseContext({
        pullRequest: prDto,
        prState: ItemStateVo.Open,
        linkedIssue: linkedUnmet,
        config: hUnmet.config,
        defaultBranch: DEV,
        mergeable: true,
        mergeableState: "clean",
      }),
      prep.data,
      null,
    );
    assert.equal(
      applied.success && applied.data?.outcome.getValue(),
      "escalated_wait",
    );
    assert.equal(hUnmet.mergedCount(), 0);
    assert.equal(hUnmet.syncedStatuses.at(-1), KanbanStatus.Wait.getValue());

    // 2. auto-merge-gate3 でもマージ拒否 → EscalatedWait
    const gate3 = hUnmet.c.get<IAutoMergeGate3Handler>(
      DI_TYPES.AutoMergeGate3Handler,
    );
    const gate3Res = await gate3.handle(
      createAutoMergeGate3Context({
        pullRequest: prDto,
        prState: ItemStateVo.Open,
        linkedIssue: linkedUnmet,
        config: hUnmet.config,
        defaultBranch: DEV,
        changedFiles: 1,
        changedLines: 10,
        changedFileStats: [
          {
            filename: new TextVo("src/a.ts"),
            additions: new CountVo(10),
            deletions: new CountVo(0),
          },
        ],
        protectedPathChanged: false,
        mergeable: true,
        mergeableState: "clean",
        ciSucceeded: true,
        unresolvedReviewComments: 0,
        isParentProjectPr: false,
        isProjectChildPr: false,
      }),
    );
    assert.equal(
      gate3Res.success && gate3Res.data?.outcome.getValue(),
      "escalated_wait",
    );
    assert.equal(hUnmet.mergedCount(), 0);

    // 3. 残項目が ~~取り消し線~~ / (N/A) のみならマージ成功 → Release
    const exemptOnlyBody =
      "- [x] 実装完了\n- [ ] ~~不要条件~~\n- [ ] 対象外 (N/A)";
    const hMet = buildExecutionContainer({
      issueBody: exemptOnlyBody,
      acceptanceResponse: { verified_indices: [], unmet_required_indices: [] },
    });
    const linkedMet = makeIssueDto(
      884,
      exemptOnlyBody,
      ["AI", "impact:low", "severity:low", "status:inreview"],
      KanbanStatus.InReview,
    );
    const gate3Met = await hMet.c
      .get<IAutoMergeGate3Handler>(DI_TYPES.AutoMergeGate3Handler)
      .handle(
        createAutoMergeGate3Context({
          pullRequest: prDto,
          prState: ItemStateVo.Open,
          linkedIssue: linkedMet,
          config: hMet.config,
          defaultBranch: DEV,
          changedFiles: 1,
          changedLines: 10,
          changedFileStats: [
            {
              filename: new TextVo("src/a.ts"),
              additions: new CountVo(10),
              deletions: new CountVo(0),
            },
          ],
          protectedPathChanged: false,
          mergeable: true,
          mergeableState: "clean",
          ciSucceeded: true,
          unresolvedReviewComments: 0,
          isParentProjectPr: false,
          isProjectChildPr: false,
        }),
      );
    assert.equal(
      gate3Met.success && gate3Met.data?.outcome.getValue(),
      "merged",
    );
    assert.equal(hMet.mergedCount(), 1);
    assert.equal(hMet.syncedStatuses.at(-1), KanbanStatus.Release.getValue());
  });

  it("ケースD（統合 PR）: 親 Project の統合 PR 本文に子 Issue ごとの未チェック項目一覧が出力され、達成済み・対象外項目は除外される", async () => {
    const c = createContainer({});
    let capturedPrBody = "";
    c.rebind<IClientPullRequestApi>(
      DI_TYPES.ClientPullRequestApi,
    ).toConstantValue({
      branchExists: async () => false,
      createBranchFromBase: async () => BranchCreateResultVo.Created,
      listTags: async () => [],
      findOpenByHead: async () => null,
      create: async (
        _r: RepositorySlug,
        inp: ClientCreatePullRequestInputDto,
      ) => {
        capturedPrBody = inp.body.getValue();
        return {
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(923),
            htmlUrl: new TextVo("https://github.com/o/r/pull/923"),
          },
          conflictReason: null,
        };
      },
      requestReviewers: async () => {},
    } as unknown as IClientPullRequestApi);
    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      updateBody: async () => {},
      createComment: async () => {},
    } as unknown as IClientIssueApi);
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
      syncVersionLabel: async () => {},
      syncIssueLabels: async () => {},
    } as unknown as IKanbanPresenter);

    const config = c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({});
    const parent = makeIssueDto(
      878,
      "## 1. 概要・目的\nレイヤー 3 を接続する。",
      ["status:taskgroup"],
      KanbanStatus.TaskGroup,
    );
    const child1 = makeIssueDto(
      883,
      "- [x] ローダーを追加した\n- [ ] ~~旧経路の互換シム~~\n- [ ] 移行不要 (N/A)",
      ["status:release"],
      KanbanStatus.Release,
    );
    const child2 = makeIssueDto(
      884,
      "- [x] 境界値テストがある\n- [ ] 統合が不足している経路があれば修正した",
      ["status:release"],
      KanbanStatus.Release,
    );
    const child3 = makeIssueDto(
      887,
      "- [ ] ディスパッチテストがある\n- [ ] README.md が整合している",
      ["status:release"],
      KanbanStatus.Release,
    );

    const integrationBranch = c
      .get<IBranchNamingLogic>(DI_TYPES.BranchNamingLogic)
      .buildProjectBaseBranch(parent.issueNumber, config.branches.projectBase);
    const advCtx: AdvanceParentProjectContextDto = {
      repository: REPO,
      config,
      defaultBranch: DEV,
      hierarchy: {
        parent,
        subIssues: [child3, child1, child2],
        integrationBranch,
      },
    };
    const res = await c
      .get<IAdvanceParentProjectHandler>(DI_TYPES.AdvanceParentProjectHandler)
      .handle(advCtx);
    assert.equal(
      res.success && res.data?.action.getValue(),
      "opened_integration_pr",
    );
    assert.match(capturedPrBody, /### 子 Issue の未チェック受け入れ条件/);
    // child1 (#883) は達成済み + 取り消し線 + (N/A) のみなので未チェック一覧には出ない
    assert.doesNotMatch(
      capturedPrBody.split("### 子 Issue の未チェック受け入れ条件")[1] ?? "",
      /#883/,
    );
    // child2 (#884) と child3 (#887) の未チェック項目が子 Issue ごとに列挙される
    assert.match(
      capturedPrBody,
      /- #884 Issue #884\n {2}- \[ \] 統合が不足している経路があれば修正した/,
    );
    assert.match(
      capturedPrBody,
      /- #887 Issue #887\n {2}- \[ \] ディスパッチテストがある\n {2}- \[ \] README\.md が整合している/,
    );

    // すべての子 Issue が全項目チェック済みの場合は (なし) が出力される
    const prPres = c.get<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter);
    const allDoneRendered = prPres.renderProjectIntegrationPr({
      parentIssueNumber: parent.issueNumber,
      parentTitle: parent.title,
      parentBody: parent.body,
      subIssues: [child1],
      headBranch: new BranchName("feature/base-issue-878"),
      baseBranch: DEV,
    });
    assert.match(
      allDoneRendered.body.getValue(),
      /### 子 Issue の未チェック受け入れ条件\n\n\(なし\)/,
    );
  });

  it("ケースE（状態の同期）: 関連 PR がマージ済みで status:wait のまま残っている単体 Issue / 親 Project を検知し、遷移表に従って Release または Done に同期する", async () => {
    // 1. Issue 本文からの関連 PR 番号抽出（子 PR リンクやタイトル末尾の (#Issue) は誤抽出しない）
    assert.deepEqual(
      extractLinkedPullRequestNumbersFromIssueBody(
        "<!-- toheros:pr-section:start -->\n## Pull Request\n- Refs #896 feat: test (#884)\n<!-- toheros:pr-section:end -->",
      ),
      [896],
    );
    assert.deepEqual(
      extractLinkedPullRequestNumbersFromIssueBody(
        "## Pull Request\n\n- https://github.com/mamepon-developers/toheros/pull/894\n\n## 1. 概要",
      ),
      [894],
    );
    assert.deepEqual(
      extractLinkedPullRequestNumbersFromIssueBody(
        "統合 PR: [#923](https://github.com/mamepon-developers/toheros/pull/923) <!-- toheros:project-integration-pr -->\n\n<!-- toheros:pr-section:start -->\n## Pull Request\n- Refs #890: Refs #899 feat\n<!-- toheros:pr-section:end -->",
      ),
      [923],
    );

    // 2. SyncKanbanContextLoader + SyncKanbanHandler による Wait Issue（単体タスク -> Release、親 Project -> Done）の一括検知・同期
    const c = createContainer({});
    const config = c
      .get<IConfigLogic>(DI_TYPES.ConfigLogic)
      .normalizeConfig({});
    const kanbanUpdates: Array<{ issue: number; status: string }> = [];
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      ensureLabel: async () => {},
      syncIssueLabels: async () => {},
      syncIssueKanban: async (req: KanbanSyncRequestDto) => {
        kanbanUpdates.push({
          issue: req.issueNumber.getValue(),
          status: req.status?.getValue() ?? "none",
        });
        return { projectItemId: "PVTI_1" };
      },
    } as unknown as IKanbanPresenter);

    const waitTask877 = {
      issueNumber: new IssueNumber(877),
      nodeId: new TextVo("I_877"),
      state: ItemStateVo.Open,
      title: new TextVo("test(arch): wiring"),
      body: new BodyVo(
        "## Pull Request\n\n- https://github.com/mamepon-developers/toheros/pull/894",
      ),
      labels: [
        new LabelName("status:wait"),
        new LabelName("human-decision-required"),
      ],
      hasParent: new FlagVo(false),
      subIssueCount: new CountVo(0),
    };
    const waitProject950 = {
      issueNumber: new IssueNumber(950),
      nodeId: new TextVo("I_950"),
      state: ItemStateVo.Open,
      title: new TextVo("project: parent"),
      body: new BodyVo("統合 PR: #960 <!-- toheros:project-integration-pr -->"),
      labels: [new LabelName("status:wait")],
      hasParent: new FlagVo(false),
      subIssueCount: new CountVo(3),
    };
    const waitOpenPr919 = {
      issueNumber: new IssueNumber(919),
      nodeId: new TextVo("I_919"),
      state: ItemStateVo.Open,
      title: new TextVo("feat: still open PR"),
      body: new BodyVo(
        "<!-- toheros:pr-section:start -->\n## Pull Request\n- Refs #922 feat (#919)\n<!-- toheros:pr-section:end -->",
      ),
      labels: [new LabelName("status:wait")],
      hasParent: new FlagVo(false),
      subIssueCount: new CountVo(0),
    };

    const mockIssueApi = {
      getIssue: async (_s: unknown, n: IssueNumber) =>
        n.getValue() === 877
          ? waitTask877
          : n.getValue() === 950
            ? waitProject950
            : waitOpenPr919,
      listEvents: async () => [],
      listByLabels: async () => [waitTask877, waitProject950, waitOpenPr919],
    } as unknown as IClientIssueApi;
    const mockPrApi = {
      get: async (_r: unknown, prNum: PullRequestNumber) => ({
        pullRequestNumber: prNum,
        state: prNum.getValue() === 922 ? ItemStateVo.Open : ItemStateVo.Closed,
        title: new TextVo("pr"),
        body: new BodyVo(""),
        headBranch: new BranchName("feature/x"),
        headSha: CommitSha.of(SHA_A),
        baseBranch: DEV,
        labels: [],
        mergeable: null,
        mergeableState: null,
        merged: new FlagVo(
          prNum.getValue() === 894 || prNum.getValue() === 960,
        ),
      }),
      branchExists: async () => false,
    } as unknown as IClientPullRequestApi;

    const dir = mkdtempSync(join(tmpdir(), "sync-wait-merged-"));
    try {
      const evPath = join(dir, "event.json");
      writeFileSync(
        evPath,
        JSON.stringify({
          action: "labeled",
          label: { name: "human-decision-required" },
          issue: {
            number: 877,
            state: "open",
            title: "test(arch): wiring",
            body: waitTask877.body.getValue(),
            labels: [
              { name: "status:wait" },
              { name: "human-decision-required" },
            ],
          },
        }),
      );
      const syncLoader = new SyncKanbanContextLoader(
        {
          repo: () => REPO,
          loadConfig: () => config,
          readEventPayload: () => null,
        } as never,
        {
          resolveTriggerIssue: async () => ({
            dto: makeIssueDto(
              877,
              waitTask877.body.getValue(),
              ["status:wait", "human-decision-required"],
              KanbanStatus.Wait,
            ),
            raw: {
              hasParent: new FlagVo(false),
              subIssueCount: new CountVo(0),
            },
            events: [],
          }),
          fetchIssue: async () => ({
            dto: makeIssueDto(
              877,
              waitTask877.body.getValue(),
              ["status:wait", "human-decision-required"],
              KanbanStatus.Wait,
            ),
            raw: {},
          }),
          toIssueDto: (
            _r: RepositorySlug,
            raw: { number: number; labels: LabelName[]; body?: string },
          ) =>
            makeIssueDto(
              raw.number,
              raw.body ?? "",
              raw.labels.map((l) => l.getValue()),
              KanbanStatus.Wait,
            ),
        } as never,
        {
          fetchHierarchy: async (_r: unknown, n: IssueNumber) => ({
            parent: null,
            subIssues:
              n.getValue() === 950
                ? [makeIssueDto(951, ""), makeIssueDto(952, "")]
                : [],
            parentSubIssues: [],
          }),
          buildParentAdvanceContext: async () => null,
        } as never,
        {
          STAGE_ISSUE_NUMBER: "877",
          STAGE_EVENT_ACTION: "labeled",
          STAGE_TRIGGER_LABEL: "human-decision-required",
          GITHUB_EVENT_PATH: evPath,
        },
        mockIssueApi,
        mockPrApi,
      );

      const syncCtx = await syncLoader.load();
      const syncRes = await c
        .get<ISyncKanbanHandler>(DI_TYPES.SyncKanbanHandler)
        .handle(syncCtx);
      assert.equal(syncRes.success && syncRes.data?.synced.getValue(), true);
      // 単体タスク #877 は Release、親 Project #950 は Done へ同期され、未マージ PR の #919 は同期されない
      assert.deepEqual(
        kanbanUpdates.sort((a, b) => a.issue - b.issue),
        [
          { issue: 877, status: "release" },
          { issue: 950, status: "done" },
        ],
      );

      // 3. DeployAndDiscoverContextLoader は即時クローズ統一後 releaseTargets を空配列とし、クローズ責務を持たない
      const deployLoader = new DeployAndDiscoverContextLoader(
        {
          repo: () => REPO,
          loadConfig: () => config,
          readEventPayload: () => null,
          resolveDefaultBranch: async () => DEV,
          runUrl: () => new TextVo("https://e/run/deploy"),
        } as never,
        {} as never,
        {} as never,
        c.get(DI_TYPES.RiskLogic),
        new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        {
          listByLabels: async (
            _s: unknown,
            opts?: { labels?: readonly LabelName[] },
          ) => {
            const names = (opts?.labels ?? []).map((l) => l.getValue());
            if (names.includes("status:wait"))
              return [waitTask877, waitOpenPr919];
            return [];
          },
        } as unknown as IClientIssueApi,
        {},
        mockPrApi,
      );
      const deployCtx = await deployLoader.load();
      assert.deepEqual(
        deployCtx.releaseTargets.map((t) => t.issueNumber.getValue()),
        [],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
