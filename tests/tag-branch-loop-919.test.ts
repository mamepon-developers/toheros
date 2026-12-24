import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  PROJECT_DECOMPOSED_MARKER,
  PROJECT_INTEGRATION_PR_LINE_MARKER,
} from "../core/entities/constants/index.ts";
import { Logger, ShellExecutor } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  FlagVo,
  HeadCiStateVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  RepositorySlug,
  TagBranchPatternVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DeployAndDiscoverHandler } from "../src/handler/implement/DeployAndDiscoverHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { DiscoveryLogic } from "../src/logic/implement/DiscoveryLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "../src/logic/implement/ParentAggregationLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "../src/logic/implement/SyncLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import { DeployAndDiscoverContextLoader } from "../src/router/implement/stages/DeployAndDiscoverContextLoader.ts";
import {
  createPromoteReleaseReloadableContext,
  createWiredPromoteReleaseHandler,
} from "./helpers/mocks.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const REPO = new RepositorySlug("mamepon-developers/toheros");
const DEV = new BranchName("develop");
const SHA = CommitSha.of("a".repeat(40));

const stripComments = (src: string): string =>
  src
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n");

describe("Issue #919: feature/tag-* トリガー移行と Bot 自動マージによる Backlog 起票ループ", () => {
  const kanbanLogic = new KanbanLogic();
  const riskLogic = new RiskLogic(kanbanLogic);
  const diffLogic = new DiffGuardrailLogic();
  const branchLogic = new BranchLogic();
  const configLogic = new ConfigLogic(branchLogic);
  const releasePromotionLogic = new ReleasePromotionLogic(riskLogic, diffLogic);
  const discoveryLogic = new DiscoveryLogic();
  const parentAggregationLogic = new ParentAggregationLogic(
    kanbanLogic,
    new SyncLogic(
      kanbanLogic,
      riskLogic,
      new DecompositionLogic(kanbanLogic, riskLogic),
    ),
  );
  const stateTransition = new StateTransitionLogic();
  const versionLogic = new VersionLogic();

  it("release-deploy.yml（self / starter）は非デフォルトブランチへの PR マージ（3 トリガー）と workflow_dispatch で起動し、feature/tag-* リリース候補 PR を除外する", () => {
    for (const relPath of [
      ".github/workflows/release-deploy.yml",
      "templates/caller-repo/child/.github/workflows/release-deploy.yml",
    ]) {
      const body = stripComments(
        readFileSync(join(REPO_ROOT, relPath), "utf8"),
      );
      assert.match(body, /on:\s+pull_request:\s+types:\s*\[closed\]/);
      assert.match(body, /workflow_dispatch:/);
      assert.match(body, /github\.event_name == 'workflow_dispatch'/);
      assert.match(body, /github\.event\.pull_request\.merged == true/);
      assert.match(
        body,
        /github\.event\.pull_request\.base\.ref != github\.event\.repository\.default_branch/,
      );
      assert.match(
        body,
        /!startsWith\(github\.event\.pull_request\.head\.ref,\s*'feature\/tag-'\)/,
      );
    }
  });

  it("release-promote.yml（self / starter）は AI ラベル付き PR の Approve と非デフォルトブランチ手動マージで起動し、feature/tag-* リリース候補 PR を除外する", () => {
    for (const relPath of [
      ".github/workflows/release-promote.yml",
      "templates/caller-repo/child/.github/workflows/release-promote.yml",
    ]) {
      const body = stripComments(
        readFileSync(join(REPO_ROOT, relPath), "utf8"),
      );
      assert.match(
        body,
        /!startsWith\(github\.event\.pull_request\.head\.ref,\s*'feature\/tag-'\)/,
      );
      assert.match(
        body,
        /contains\(github\.event\.pull_request\.labels\.\*\.name,\s*'AI'\)/,
      );
      assert.doesNotMatch(
        body,
        /startsWith\(github\.event\.pull_request\.head\.ref,\s*'feature\/base-issue-'\)/,
      );
    }
  });

  it("ReleasePromotionLogic.evaluateReleasePromotion はリリース候補 PR (feature/tag-*) と AI ラベル無し PR を拒否し、AI 付き親統合 PR は CI 成功で昇格・CI 失敗でも親を Wait 退避しない", () => {
    const tagPattern = new TagBranchPatternVo("feature/tag-{{VERSION}}");
    const rcDecision = releasePromotionLogic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(999),
      prState: ItemStateVo.Open,
      prLabels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
      headCiState: HeadCiStateVo.Succeeded,
      headBranch: new BranchName("feature/tag-3.2.2"),
      tagPattern,
    });
    assert.equal(rcDecision.shouldPromote.getValue(), false);
    assert.equal(rcDecision.escalateToWait.getValue(), false);

    const parentNoAi = releasePromotionLogic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(1250),
      prState: ItemStateVo.Open,
      prLabels: [new LabelName("version:patch")],
      linkedIssueLabels: [new LabelName("status:taskgroup")],
      headCiState: HeadCiStateVo.Succeeded,
      headBranch: new BranchName("feature/base-issue-1250"),
      tagPattern,
      isProjectIntegrationPr: new FlagVo(true),
    });
    assert.equal(parentNoAi.shouldPromote.getValue(), false);
    assert.equal(parentNoAi.escalateToWait.getValue(), false);

    const parentOk = releasePromotionLogic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(1250),
      prState: ItemStateVo.Open,
      prLabels: [new LabelName("AI"), new LabelName("version:patch")],
      linkedIssueLabels: [
        new LabelName("AI"),
        new LabelName("status:taskgroup"),
      ],
      headCiState: HeadCiStateVo.Succeeded,
      headBranch: new BranchName("feature/base-issue-1250"),
      tagPattern,
      isProjectIntegrationPr: new FlagVo(true),
    });
    assert.equal(parentOk.shouldPromote.getValue(), true);
    assert.equal(parentOk.escalateToWait.getValue(), false);

    const parentCiFail = releasePromotionLogic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(1250),
      prState: ItemStateVo.Open,
      prLabels: [new LabelName("AI"), new LabelName("version:patch")],
      linkedIssueLabels: [
        new LabelName("AI"),
        new LabelName("status:taskgroup"),
      ],
      headCiState: HeadCiStateVo.Failed,
      headBranch: new BranchName("feature/base-issue-1250"),
      tagPattern,
      isProjectIntegrationPr: new FlagVo(true),
    });
    assert.equal(parentCiFail.shouldPromote.getValue(), false);
    assert.equal(parentCiFail.escalateToWait.getValue(), false);
  });

  it("PromoteReleaseHandler は Open の親 TaskGroup 統合 PR が人間 Approve されたとき、親本文の未チェック項目に阻害されず Squash Merge し RC PR を更新する", async () => {
    const mergedPrs: Array<{ pr: number; sha?: string }> = [];
    const rcCalls: Array<{
      head: string;
      base: string;
      closes?: readonly number[];
    }> = [];
    const syncedStatuses: Array<{ issue: number; status: string }> = [];
    let closedCount = 0;
    let waitCount = 0;

    const handler = createWiredPromoteReleaseHandler(
      configLogic,
      releasePromotionLogic,
      diffLogic,
      { hasConfiguredAuth: () => false } as never,
      {} as never,
      {
        postComment: async () => {},
        postWaitComment: async () => {
          waitCount += 1;
        },
        closeIssue: async () => {
          closedCount += 1;
        },
      } as never,
      {
        squashMerge: async (_r, prNum, _title, expectedSha) => {
          mergedPrs.push({
            pr: prNum.getValue(),
            sha: expectedSha?.getValue(),
          });
        },
        createOrUpdateReleaseCandidatePr: async (_r, inp) => {
          rcCalls.push({
            head: inp.headBranch.getValue(),
            base: inp.baseBranch.getValue(),
            closes: inp.closesIssueNumbers,
          });
          return {
            pullRequestNumber: new PullRequestNumber(1300),
            htmlUrl: "https://github.com/mamepon-developers/toheros/pull/1300",
          };
        },
        setAutoReleaseGateLabel: async () => {},
      } satisfies Partial<IPullRequestPresenter> as unknown as IPullRequestPresenter,
      {
        syncIssueLabels: async (inp: {
          issueNumber: IssueNumber;
          status?: KanbanStatus;
        }) => {
          syncedStatuses.push({
            issue: inp.issueNumber.getValue(),
            status: inp.status?.getValue() ?? "",
          });
        },
      } as never,
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
      {} as never,
      undefined,
      undefined,
      versionLogic,
      stateTransition,
      branchLogic,
    );

    const config = configLogic.normalizeConfig({
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        issue: "feature/issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });
    const linkedIssue = {
      repository: REPO,
      issueNumber: new IssueNumber(1250),
      state: ItemStateVo.Open,
      title: new TextVo("fix(ci): parent taskgroup"),
      body: new BodyVo(
        `## 3. 受け入れ条件 (Acceptance Criteria)\n- [ ] 分割前の未チェック項目\n\n${PROJECT_DECOMPOSED_MARKER}`,
      ),
      labels: [
        new LabelName("AI"),
        new LabelName("status:taskgroup"),
        new LabelName("version:patch"),
      ],
      status: KanbanStatus.TaskGroup,
      impact: null,
      severity: null,
    };
    const ctx = createPromoteReleaseReloadableContext({
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(1268),
        linkedIssueNumber: new IssueNumber(1250),
        headBranch: new BranchName("feature/base-issue-1250"),
        headSha: SHA,
        baseBranch: new BranchName("feature/tag-3.2.2"),
        title: new TextVo("TaskGroup #1250 integration"),
        body: new BodyVo("Closes #1250"),
        labels: [new LabelName("AI"), new LabelName("version:patch")],
      },
      prState: ItemStateVo.Open,
      linkedIssue,
      config,
      defaultBranch: DEV,
      mergeable: true,
      mergeableState: "clean",
      headCiState: HeadCiStateVo.Succeeded,
      reloadLatestState: async () => ({
        prState: ItemStateVo.Open,
        headSha: SHA,
        approvedCommitId: SHA,
        linkedIssue,
        prLabels: [new LabelName("AI"), new LabelName("version:patch")],
        prMerged: new FlagVo(false),
        headCiState: HeadCiStateVo.Succeeded,
      }),
    });

    const prep = await handler.prepare(ctx);
    assert.ok(prep.success && prep.data);
    assert.equal(
      prep.data.outcome.equals(PromoteReleasePrepareOutcomeVo.ReadyDirect),
      true,
    );

    const applied = await handler.apply(ctx, prep.data, null);
    assert.ok(applied.success && applied.data);
    assert.equal(applied.data.outcome.getValue(), "merged");
    assert.deepEqual(mergedPrs, [{ pr: 1268, sha: SHA.getValue() }]);
    assert.equal(rcCalls.length, 1);
    assert.equal(rcCalls[0]?.head, "feature/tag-3.2.2");
    assert.equal(rcCalls[0]?.base, "develop");
    assert.equal(rcCalls[0]?.closes, undefined);
    assert.deepEqual(syncedStatuses, [{ issue: 1250, status: "done" }]);
    // tag マージ直後に親 Issue も即 Close する（Policy 5）
    assert.equal(closedCount, 1);
    assert.equal(waitCount, 0);
  });

  it("feature/tag-* 上の DeployAndDiscoverContextLoader + DeployAndDiscoverHandler が単体 Release・マージ済み親 TaskGroup・tag マージ済み Wait を完了させ次 Backlog Issue を起票する", async () => {
    const config = configLogic.normalizeConfig({
      commands: { smokeTest: "true" },
      loop: { enabled: true, maxOpenAiBacklogIssues: 2 },
      branches: {
        projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
        issue: "feature/issue-{{ISSUE_NUMBER}}",
        tag: "feature/tag-{{VERSION}}",
      },
    });

    const singleRelease981 = {
      issueNumber: new IssueNumber(981),
      state: ItemStateVo.Open,
      title: new TextVo("feat: dynamic routing"),
      body: new BodyVo(
        "<!-- toheros:pr-section:start -->\n- Refs #1274\n<!-- toheros:pr-section:end -->",
      ),
      labels: [new LabelName("AI"), new LabelName("status:release")],
    };
    const parentTaskGroup1250 = {
      issueNumber: new IssueNumber(1250),
      state: ItemStateVo.Open,
      title: new TextVo("TaskGroup 1250"),
      body: new BodyVo(
        `${PROJECT_INTEGRATION_PR_LINE_MARKER}\n## Pull Request\n\n- https://github.com/mamepon-developers/toheros/pull/1268\n\n${PROJECT_DECOMPOSED_MARKER}`,
      ),
      labels: [new LabelName("status:taskgroup")],
    };
    const waitOnTag877 = {
      issueNumber: new IssueNumber(877),
      state: ItemStateVo.Open,
      title: new TextVo("fix: recovered on tag"),
      body: new BodyVo(
        "<!-- toheros:pr-section:start -->\n- Refs #1270\n<!-- toheros:pr-section:end -->",
      ),
      labels: [new LabelName("status:wait")],
    };
    const waitChildOnOpenProject900 = {
      issueNumber: new IssueNumber(900),
      state: ItemStateVo.Open,
      title: new TextVo("feat: child on open project branch"),
      body: new BodyVo(
        "<!-- toheros:pr-section:start -->\n- Refs #1267\n<!-- toheros:pr-section:end -->",
      ),
      labels: [new LabelName("status:wait")],
    };

    const issueMap = new Map([
      [981, singleRelease981],
      [1250, parentTaskGroup1250],
      [877, waitOnTag877],
      [900, waitChildOnOpenProject900],
    ]);

    const mockIssueApi = {
      listByLabels: async (
        _s: unknown,
        opts?: { labels?: readonly LabelName[] },
      ) => {
        const names = (opts?.labels ?? []).map((l) => l.getValue());
        if (names.includes("status:release")) return [singleRelease981];
        if (names.includes("status:taskgroup")) return [parentTaskGroup1250];
        if (names.includes("status:wait"))
          return [waitOnTag877, waitChildOnOpenProject900];
        if (names.includes("status:backlog")) return [];
        return [...issueMap.values()];
      },
    } as unknown as IClientIssueApi;

    const mockPrApi = {
      get: async (_r: unknown, prNum: PullRequestNumber) => {
        const n = prNum.getValue();
        return {
          pullRequestNumber: prNum,
          state: ItemStateVo.Closed,
          title: new TextVo(`PR #${n}`),
          body: new BodyVo(""),
          headBranch: new BranchName(`feature/issue-${n}`),
          baseBranch:
            n === 1267
              ? new BranchName("feature/base-issue-1300")
              : new BranchName("feature/tag-3.2.2"),
          labels: [],
          mergeable: null,
          mergeableState: null,
          merged: new FlagVo(true),
        };
      },
      // feature/tag-3.2.2 も未マージ親統合ブランチ feature/base-issue-1300 もリモートに存在する状態
      branchExists: async () => true,
    } as unknown as IClientPullRequestApi;

    const loader = new DeployAndDiscoverContextLoader(
      {
        repo: () => REPO,
        loadConfig: () => config,
        readEventPayload: () => ({
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(1268),
            state: ItemStateVo.Closed,
            title: new TextVo("TaskGroup #1250 integration"),
            body: new BodyVo("Closes #1250"),
            headBranch: new BranchName("feature/base-issue-1250"),
            headSha: SHA,
            baseBranch: new BranchName("feature/tag-3.2.2"),
            labels: [],
            mergeable: null,
            mergeableState: null,
            merged: new FlagVo(true),
          },
        }),
        resolveDefaultBranch: async () => DEV,
        runUrl: () => new TextVo("https://github.com/o/r/actions/runs/1"),
      } as never,
      {
        fetchIssue: async (_r: RepositorySlug, num: IssueNumber) => {
          const found = issueMap.get(num.getValue());
          assert.ok(found);
          return {
            dto: {
              repository: REPO,
              issueNumber: found.issueNumber,
              state: found.state,
              title: found.title,
              body: found.body,
              labels: found.labels,
              status: kanbanLogic.resolveLatestStatus(found.labels),
              impact: null,
              severity: null,
            },
            raw: { isPullRequest: new FlagVo(false) },
          };
        },
      } as never,
      {
        buildParentAdvanceContext: async () => null,
        resolveCrossRepoParentTarget: async () => null,
      } as never,
      riskLogic,
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
      mockIssueApi,
      {},
      mockPrApi,
      discoveryLogic,
      releasePromotionLogic,
    );

    const ctx = await loader.load();
    assert.equal(ctx.mergeTriggerMatched, true);
    assert.equal(ctx.mergeTriggerKind, "project_to_tag");
    assert.deepEqual(
      ctx.releaseTargets.map((t) => t.issueNumber.getValue()),
      [],
    );

    const synced: Array<{ issue: number; status: string }> = [];
    const closed: number[] = [];
    const createdIssues: Array<{ title: string; labels: string[] }> = [];

    const deployHandler = new DeployAndDiscoverHandler(
      configLogic,
      discoveryLogic,
      {
        extractJson: <T>(s: string) => JSON.parse(s) as T,
        runJson: async <T>() =>
          ({
            should_create: true,
            reason: "improvement needed",
            title: "refactor: next backlog improvement on tag branch",
          }) as T,
        runAgent: async () => {},
      } as never,
      {
        postComment: async () => {},
        postWaitComment: async () => {},
        closeIssue: async (_r: RepositorySlug, n: IssueNumber) => {
          closed.push(n.getValue());
        },
        createIssue: async (
          _r: RepositorySlug,
          inp: { title: string; labels: readonly (LabelName | string)[] },
        ) => {
          createdIssues.push({
            title: inp.title,
            labels: inp.labels.map((l) =>
              typeof l === "string" ? l : l.getValue(),
            ),
          });
          return {
            id: new CountVo(1400),
            nodeId: new TextVo("N_1400"),
            issueNumber: new IssueNumber(1400),
            htmlUrl: new TextVo("https://github.com/o/r/issues/1400"),
          };
        },
      } as never,
      {
        ensureLabel: async () => {},
        syncIssueLabels: async (inp: {
          issueNumber: IssueNumber;
          status?: KanbanStatus;
        }) => {
          synced.push({
            issue: inp.issueNumber.getValue(),
            status: inp.status?.getValue() ?? "",
          });
        },
      } as never,
      new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
      stateTransition,
      parentAggregationLogic,
      new Logger(),
    );

    const res = await deployHandler.handle(ctx);
    assert.ok(res.success && res.data);
    assert.deepEqual(
      res.data.releasedIssueNumbers.map((n) => n.getValue()),
      [],
    );
    assert.deepEqual(synced, []);
    assert.deepEqual(closed, []);
    assert.equal(res.data.discoveredIssueNumber?.getValue(), 1400);
    assert.deepEqual(createdIssues, [
      {
        title: "refactor: next backlog improvement on tag branch",
        labels: ["AI", "ai-discovered"],
      },
    ]);
  });
});
