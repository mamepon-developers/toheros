import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  ClientEventPayloadDto,
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import { makeTestPatch, runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createImplementContext,
  createMockClientPullRequestApi,
  createMockClientRunContext,
} from "./helpers/mocks.ts";
import { runRevisePrFlow } from "./helpers/revisePrFlow.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros");
const DEV = new vo.BranchName("develop");
const noop = async () => {};
const empty = async () => [];

function buildHarness(opts?: {
  env?: NodeJS.ProcessEnv;
  ev?: ClientEventPayloadDto | null;
  openPr?: number | null;
}) {
  const c = createContainer(opts?.env ?? {});
  const issueLog = {
    listComments: [] as number[],
    createComment: [] as Array<{ n: number; isIssue: boolean; body: string }>,
    listEvents: [] as number[],
  };
  const prLog = {
    listComments: [] as Array<{ n: number; isPr: boolean }>,
    createComment: [] as Array<{ n: number; isPr: boolean; body: string }>,
  };
  const labelLog = {
    issueAdds: [] as Array<{ n: number; labels: string[] }>,
    prAdds: [] as Array<{ n: number; labels: string[] }>,
  };

  c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
    createMockClientRunContext({
      repository: () => REPO,
      runUrl: () => new vo.TextVo("https://e.test/runs/1"),
      outputFilePath: () => null,
      readEventPayload: () => opts?.ev ?? null,
      resolveDefaultBranch: async () => DEV,
    }),
  );

  c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
    getIssue: async (_r, num) => ({
      issueNumber: num,
      nodeId: new vo.TextVo(`I_${num.getValue()}`),
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("Issue"),
      body: new vo.BodyVo("## Spec"),
      labels: ["AI", "impact:low", "severity:low", "status:ready"].map(
        (n) => new vo.LabelName(n),
      ),
      isPullRequest: new vo.FlagVo(false),
      hasParent: new vo.FlagVo(false),
      subIssueCount: new vo.CountVo(0),
    }),
    listEvents: async (_r, n) => {
      issueLog.listEvents.push(n.getValue());
      return [];
    },
    listComments: async (_r, n) => {
      assert.equal(n instanceof vo.IssueNumber, true);
      issueLog.listComments.push(n.getValue());
      return [];
    },
    listByLabels: empty,
    getHierarchy: async () => ({
      parent: null,
      subIssues: [],
      parentSubIssues: [],
    }),
    createComment: async (_r, n, body) => {
      issueLog.createComment.push({
        n: n.getValue(),
        isIssue: n instanceof vo.IssueNumber,
        body,
      });
    },
    updateBody: noop,
    close: noop,
    create: async () => ({
      id: new vo.CountVo(1),
      nodeId: new vo.TextVo("I_1"),
      issueNumber: new vo.IssueNumber(1),
      htmlUrl: new vo.TextVo("https://e.test/1"),
    }),
    getCollaboratorPermission: async () => vo.CollaboratorPermissionVo.None,
    linkSubIssue: noop,
  });

  const prRef = (n: number) => ({
    pullRequestNumber: new vo.PullRequestNumber(n),
    htmlUrl: new vo.TextVo(`https://e.test/p/${n}`),
  });
  c.rebind<IClientPullRequestApi>(
    DI_TYPES.ClientPullRequestApi,
  ).toConstantValue(
    createMockClientPullRequestApi({
      branchExists: async () => false,
      createBranchFromBase: async () => vo.BranchCreateResultVo.Created,
      listTags: async () => [],
      findOpenByHead: async () => (opts?.openPr ? prRef(opts.openPr) : null),
      get: async (_r, pullRequestNumber) => ({
        pullRequestNumber,
        state: vo.ItemStateVo.Open,
        title: new vo.TextVo("PR"),
        body: new vo.BodyVo("Refs #419"),
        headBranch: new vo.BranchName("feature/issue-419"),
        baseBranch: DEV,
        labels: [new vo.LabelName("AI")],
        mergeable: new vo.FlagVo(true),
        mergeableState: vo.PullRequestMergeableStateVo.Clean,
      }),
      listReviews: async () => [
        {
          id: new vo.CountVo(77),
          state: vo.PullRequestReviewStateVo.ChangesRequested,
          body: new vo.BodyVo("Fix"),
          submittedAt: new vo.TextVo("2026-12-09T00:00:00Z"),
          htmlUrl: null,
          authorAssociation: vo.AuthorAssociationVo.Member,
          user: vo.ClientActorVo.fromPlain({ login: "rev" }),
        },
      ],
      listReviewComments: empty,
      getSelfAppIdentity: () => null,
      listComments: async (_r, p) => {
        prLog.listComments.push({
          n: p.getValue(),
          isPr: p instanceof vo.PullRequestNumber,
        });
        return [];
      },
      createComment: async (_r, p, body) => {
        prLog.createComment.push({
          n: p.getValue(),
          isPr: p instanceof vo.PullRequestNumber,
          body,
        });
      },
      create: async () => ({
        created: new vo.FlagVo(true),
        pullRequest: prRef(901),
        conflictReason: null,
      }),
      update: async (_r, p) => prRef(p.getValue()),
      requestReviewers: noop,
      replyToReviewComment: noop,
      listChangedFiles: async () => [],
      isHeadCiSucceeded: async () => false,
      countUnresolvedReviewThreads: async () => 0,
      getCollaboratorPermission: async (_r, login) =>
        login === "rev"
          ? vo.CollaboratorPermissionVo.Write
          : vo.CollaboratorPermissionVo.None,
      squashMerge: noop,
    }),
  );

  const labelApiMock: IClientLabelApi = {
    ensureLabel: noop,
    addLabels: async (_r, t, ls) => {
      const labels = ls.map((l) =>
        l instanceof vo.LabelName ? l.getValue() : String(l),
      );
      if (t instanceof vo.PullRequestNumber)
        labelLog.prAdds.push({ n: t.getValue(), labels });
      else if (t instanceof vo.IssueNumber)
        labelLog.issueAdds.push({ n: t.getValue(), labels });
    },
    setLabels: noop,
    removeLabel: noop,
    listLabels: async (_r, t) =>
      t instanceof vo.PullRequestNumber
        ? [new vo.LabelName("version:minor")]
        : [],
  };
  c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue(
    labelApiMock,
  );
  c.rebind(DI_TYPES.ClientPullRequestLabelApi).toConstantValue(
    labelApiMock as never,
  );

  c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runAgent: noop,
    runJson: async <T>() =>
      ({
        summary: "Fixed",
        replies: [],
        verified_indices: [],
        unmet_required_indices: [],
      }) as T,
  });
  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: () => {},
      captureFn: (cmd) =>
        cmd.includes("status")
          ? "M a.ts"
          : cmd.includes("diff --binary")
            ? makeTestPatch("a.ts")
            : cmd.includes("rev-parse --verify")
              ? ""
              : "a".repeat(40),
    }),
  );

  return {
    issueLog,
    prLog,
    labelLog,
    config: c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({}),
    loader: c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader),
    implement: c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
    revise: c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler),
  };
}

describe("PR / Issue client boundary & STAGE_TRIGGER_LABEL (#419)", () => {
  const readyLabels = ["AI", "impact:low", "severity:low", "status:ready"];
  const readyIssue: IssueContextDto = {
    repository: REPO,
    issueNumber: new vo.IssueNumber(419),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("Boundary"),
    body: new vo.BodyVo("## Spec"),
    labels: readyLabels.map((n) => new vo.LabelName(n)),
    status: vo.KanbanStatus.Ready,
    impact: vo.RiskImpact.Low,
    severity: vo.RiskSeverity.Low,
  };
  const makeEvent = (labels: readonly string[]): ClientEventPayloadDto => ({
    action: vo.EventActionVo.Labeled,
    label: new vo.LabelName("AI"),
    sender: null,
    issue: {
      issueNumber: new vo.IssueNumber(419),
      id: null,
      nodeId: null,
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("Boundary"),
      body: new vo.BodyVo("## Spec"),
      isPullRequest: new vo.FlagVo(false),
      hasParent: new vo.FlagVo(false),
      subIssueCount: new vo.CountVo(0),
      authorAssociation: null,
      user: null,
      labels: labels.map((name) => new vo.LabelName(name)),
    },
    pullRequest: null,
    defaultBranch: null,
    headCommitMessage: null,
    review: null,
  });

  it("routes ImplementHandler (normal + Wait resume) and detectReviewResume PR comments/labels only to PR APIs", async () => {
    const hNorm = buildHarness({ openPr: null });
    const norm = await runImplementFlow(
      hNorm.implement,
      createImplementContext({
        issue: readyIssue,
        config: hNorm.config,
        defaultBranch: DEV,
      }),
    );
    assert.equal(norm.success && norm.data?.outcome.getValue(), "implemented");
    assert.deepEqual(hNorm.labelLog.prAdds, [{ n: 901, labels: ["AI"] }]);
    assert.equal(
      hNorm.labelLog.issueAdds.some((e) => e.n === 901),
      false,
    );
    assert.deepEqual(hNorm.issueLog.createComment, []);

    const hRes = buildHarness({
      env: { STAGE_ISSUE_NUMBER: "419", STAGE_TRIGGER_LABEL: "status:ready" },
      ev: makeEvent(readyLabels),
      openPr: 900,
    });
    const res = await runImplementFlow(
      hRes.implement,
      await hRes.loader.loadImplementContext(),
    );
    assert.equal(res.success && res.data?.resumedFromWait?.getValue(), true);
    assert.deepEqual(hRes.prLog.listComments, [{ n: 900, isPr: true }]);
    assert.deepEqual(hRes.issueLog.listComments, [419]);
    assert.equal(hRes.prLog.createComment.length, 1);
    assert.equal(hRes.prLog.createComment[0]?.n, 900);
    assert.equal(hRes.prLog.createComment[0]?.isPr, true);
    assert.deepEqual(hRes.issueLog.createComment, []);
    assert.deepEqual(hRes.labelLog.prAdds, [{ n: 900, labels: ["AI"] }]);
    assert.equal(
      hRes.labelLog.issueAdds.some((e) => e.n === 900),
      false,
    );
  });

  it("routes RevisePrHandler PR summary to IClientPullRequestApi and Issue notice to IClientIssueApi", async () => {
    const h = buildHarness();
    const pr: PullRequestContextDto = {
      repository: REPO,
      pullRequestNumber: new vo.PullRequestNumber(902),
      linkedIssueNumber: readyIssue.issueNumber,
      headBranch: new vo.BranchName("feature/issue-419"),
      baseBranch: DEV,
      title: new vo.TextVo("refactor: #419"),
      body: new vo.BodyVo("Refs #419"),
      labels: [new vo.LabelName("AI")],
    };
    const res = await runRevisePrFlow(h.revise, {
      pullRequest: pr,
      prState: vo.ItemStateVo.Open,
      linkedIssue: {
        ...readyIssue,
        status: vo.KanbanStatus.InReview,
      },
      config: h.config,
      reviews: [
        {
          id: new vo.CountVo(88),
          state: vo.PullRequestReviewStateVo.ChangesRequested,
          body: new vo.BodyVo("Fix"),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: vo.ClientActorVo.fromPlain({ login: "alice" }),
        },
      ],
      inlineComments: [],
    });
    assert.equal(res.success && res.data?.outcome.getValue(), "revised");
    assert.equal(h.prLog.createComment.length, 1);
    assert.equal(h.prLog.createComment[0]?.n, 902);
    assert.equal(h.prLog.createComment[0]?.isPr, true);
    assert.equal(h.issueLog.createComment.length, 1);
    assert.equal(h.issueLog.createComment[0]?.n, 419);
    assert.equal(h.issueLog.createComment[0]?.isIssue, true);
  });

  it("applies STAGE_TRIGGER_LABEL across decompose-project, write-spec, and implement context loaders", async () => {
    const cases = [
      [
        "status:taskgroup",
        ["AI", "status:taskgroup", "status:wait"],
        vo.KanbanStatus.TaskGroup,
        "loadDecomposeProjectContext",
      ],
      [
        "status:backlog",
        ["AI", "status:backlog", "status:wait"],
        vo.KanbanStatus.Backlog,
        "loadWriteSpecContext",
      ],
      [
        "status:ready",
        [...readyLabels, "status:wait"],
        vo.KanbanStatus.Ready,
        "loadImplementContext",
      ],
    ] as const;

    for (const [trig, labels, expected, method] of cases) {
      const h = buildHarness({
        env: { STAGE_ISSUE_NUMBER: "419", STAGE_TRIGGER_LABEL: trig },
        ev: makeEvent(labels),
      });
      const ctx = await h.loader[method]();
      assert.equal(ctx.issue.status?.equals(expected), true, trig);
      assert.deepEqual(h.issueLog.listEvents, []);
    }
  });
});
