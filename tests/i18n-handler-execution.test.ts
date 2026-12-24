import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type {
  EvaluateGateReloadableContext,
  IEvaluateGateHandler,
} from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import { runEvaluateGate } from "./helpers/evaluateGateFlow.ts";
import { makeTestPatch, runImplementFlow } from "./helpers/implementFlow.ts";
import { runRevisePrFlow } from "./helpers/revisePrFlow.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros"),
  noop = async () => {};
type AnyH = { handle(x: unknown): Promise<{ success: boolean }> };

function buildHarness(failGate = false, cleanStatus = false) {
  const c = createContainer({}),
    comments: string[] = [],
    prBodies: string[] = [],
    gateLabels: boolean[] = [],
    statuses: string[] = [],
    promptVars: Record<string, unknown>[] = [],
    bind = (t: symbol, v: unknown) => {
      c.rebind(t).toConstantValue(v);
      if (t === DI_TYPES.ClientLabelApi)
        c.rebind(DI_TYPES.ClientPullRequestLabelApi).toConstantValue(v);
    };
  bind(DI_TYPES.KanbanPresenter, {
    ensureLabel: noop,
    syncIssueLabels: async (req: { status?: vo.KanbanStatus | null }) =>
      void (req.status && statuses.push(req.status.getValue())),
    syncIssueKanban: noop,
  });
  bind(DI_TYPES.ClientLabelApi, {
    addLabels: noop,
    listLabels: async () => [],
    removeLabel: noop,
    setLabels: async (_r: unknown, _n: unknown, l: string[]) =>
      void gateLabels.push(l.includes("auto-release:eligible")),
  });
  bind(DI_TYPES.ClientIssueApi, {
    updateBody: noop,
    close: noop,
    createComment: async (_r: unknown, _n: unknown, b: string) =>
      void comments.push(b),
  });
  bind(DI_TYPES.ClientPullRequestApi, {
    listTags: async () => [],
    branchExists: async () => true,
    findOpenByHead: async () => null,
    createComment: noop,
    requestReviewers: noop,
    replyToReviewComment: noop,
    squashMerge: noop,
    create: async (_r: unknown, inp: { body: vo.BodyVo }) => {
      prBodies.push(inp.body.getValue());
      return {
        created: new vo.FlagVo(true),
        pullRequest: {
          pullRequestNumber: new vo.PullRequestNumber(500),
          htmlUrl: new vo.TextVo("https://e/500"),
        },
        conflictReason: null,
      };
    },
  });
  bind(DI_TYPES.ClaudeRepository, {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async (inp: {
      variables?: { toPlain(): Record<string, string> };
    }) => {
      promptVars.push(inp.variables?.toPlain() ?? {});
      return {
        impact: "Low",
        severity: "Low",
        spec_aligned: true,
        reason: "OK",
        verified_indices: [0],
        unmet_required_indices: [],
      };
    },
    runAgent: async (inp: {
      variables?: { toPlain(): Record<string, string> };
    }) => {
      promptVars.push(inp.variables?.toPlain() ?? {});
    },
  });
  bind(
    DI_TYPES.ShellExecutor,
    new ShellExecutor({
      runFn: (cmd) => {
        if (failGate && cmd.includes("test")) throw new Error("ci fail");
      },
      captureFn: (cmd) =>
        !cleanStatus && cmd.includes("status")
          ? "M src/a.ts"
          : cmd.includes("diff --binary")
            ? makeTestPatch()
            : cmd.includes("rev-parse HEAD")
              ? "a".repeat(40)
              : "",
    }),
  );
  const run = (t: symbol, ctx: unknown) =>
    t === DI_TYPES.EvaluateGateHandler
      ? runEvaluateGate(
          c.get<IEvaluateGateHandler>(t),
          ctx as EvaluateGateReloadableContext,
        )
      : t === DI_TYPES.ImplementHandler
        ? runImplementFlow(c.get<IImplementHandler>(t), ctx as never)
        : t === DI_TYPES.RevisePrHandler
          ? runRevisePrFlow(c.get<IRevisePrHandler>(t), ctx as never)
          : t === DI_TYPES.PromoteReleaseHandler
            ? runPromoteFlow(c.get<IPromoteReleaseHandler>(t), ctx as never)
            : c.get<AnyH>(t).handle(ctx);
  return {
    comments,
    prBodies,
    gateLabels,
    statuses,
    promptVars,
    cfg: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    run,
  };
}

describe("Execution handlers i18n", () => {
  it("localizes Implement, EvaluateGate, RevisePr, PromoteRelease, and AdvanceParentProject in en", async () => {
    const dev = new vo.BranchName("develop"),
      lbl = (s: string) => new vo.LabelName(s),
      h = buildHarness(),
      enCfg = h.cfg.normalizeConfig({ language: "en" }),
      issue: IssueContextDto = {
        repository: REPO,
        issueNumber: new vo.IssueNumber(303),
        state: vo.ItemStateVo.Open,
        title: new vo.TextVo("Exec i18n"),
        body: new vo.BodyVo("## 1. Overview\nTest"),
        labels: [lbl("AI"), lbl("impact:low"), lbl("severity:low")],
        status: vo.KanbanStatus.Ready,
        impact: vo.RiskImpact.Low,
        severity: vo.RiskSeverity.Low,
      },
      pr: PullRequestContextDto = {
        repository: REPO,
        pullRequestNumber: new vo.PullRequestNumber(401),
        linkedIssueNumber: issue.issueNumber,
        headBranch: new vo.BranchName("feature/issue-303"),
        baseBranch: dev,
        title: new vo.TextVo("feat"),
        body: new vo.BodyVo("Refs #303"),
        labels: [lbl("AI"), lbl("auto-release:eligible")],
      },
      basePr = { pullRequest: pr, linkedIssue: issue, config: enCfg };

    const imp = await h.run(DI_TYPES.ImplementHandler, {
      issue,
      defaultBranch: dev,
      config: enCfg,
    });
    assert.equal(imp.success, true);
    assert.match(h.prBodies[0], /automatically implemented by Claude Code/);

    const hCi = buildHarness(true);
    await hCi.run(DI_TYPES.EvaluateGateHandler, basePr);
    assert.match(hCi.comments[0], /Gate 2 \(PR #401 CI quality check\) failed/);

    await h.run(DI_TYPES.EvaluateGateHandler, {
      ...basePr,
      numstatOutput: new vo.TextVo("5\t2\tsrc/a.ts"),
      rawDiffOutput: new vo.TextVo("+ok"),
    });
    assert.deepEqual(h.gateLabels, [true]);
    assert.equal(
      h.promptVars.at(-1)?.HUMAN_COMMENTS,
      "(no supplemental comments)",
    );

    const rev = {
      id: new vo.CountVo(1),
      state: vo.PullRequestReviewStateVo.ChangesRequested,
      body: new vo.BodyVo("Fix"),
      submittedAt: null,
      htmlUrl: null,
      authorAssociation: null,
      user: vo.ClientActorVo.fromPlain({ login: "u" }),
    };
    await h.run(DI_TYPES.RevisePrHandler, {
      ...basePr,
      linkedIssue: { ...issue, status: vo.KanbanStatus.InReview },
      prState: vo.ItemStateVo.Open,
      reviews: [rev],
      inlineComments: [],
    });
    assert.match(h.comments.at(-1) ?? "", /PR #401 pushed with review fixes/);

    const noReb = {
      ...enCfg,
      guardrails: {
        ...enCfg.guardrails,
        autoRebaseOnConflict: new vo.FlagVo(false),
      },
    };
    await h.run(DI_TYPES.PromoteReleaseHandler, {
      ...basePr,
      prState: vo.ItemStateVo.Open,
      mergeable: false,
      defaultBranch: dev,
      config: noReb,
    });
    assert.match(h.comments.at(-1) ?? "", /Held auto-merge for PR #401/);

    await h.run(DI_TYPES.AdvanceParentProjectHandler, {
      repository: REPO,
      defaultBranch: dev,
      config: enCfg,
      hierarchy: {
        parent: {
          ...issue,
          issueNumber: new vo.IssueNumber(264),
          labels: [lbl("status:taskgroup")],
        },
        subIssues: [{ ...issue, labels: [lbl("status:release")] }],
        integrationBranch: new vo.BranchName("ai/project-264"),
      },
    });
    assert.match(h.prBodies.at(-1) ?? "", /Sub-issues integrated into/);
    assert.match(h.comments.at(-1) ?? "", /Integration PR Created/);
  });

  it("localizes Implement failure/resume/checklist and EvaluateGate disabled/hard-violation comments with language: English (#312)", async () => {
    const dev = new vo.BranchName("develop"),
      lbl = (s: string) => new vo.LabelName(s),
      hFail = buildHarness(false, true),
      enCfg = hFail.cfg.normalizeConfig({ language: "English" }),
      issue: IssueContextDto = {
        repository: REPO,
        issueNumber: new vo.IssueNumber(312),
        state: vo.ItemStateVo.Open,
        title: new vo.TextVo("Gate2 & Implement i18n"),
        body: new vo.BodyVo("## 3. Acceptance Criteria\n- [ ] Passes check"),
        labels: [lbl("AI"), lbl("impact:low"), lbl("severity:low")],
        status: vo.KanbanStatus.Ready,
        impact: vo.RiskImpact.Low,
        severity: vo.RiskSeverity.Low,
      };
    const failRes = await hFail.run(DI_TYPES.ImplementHandler, {
      issue,
      defaultBranch: dev,
      config: enCfg,
      runUrl: "https://e/run/312",
    });
    assert.equal(failRes.success, false);
    assert.match(
      hFail.comments[0],
      /Human decision required \(Status: `Wait`\)[\s\S]*https:\/\/e\/run\/312/,
    );

    const hResume = buildHarness();
    const resOk = await hResume.run(DI_TYPES.ImplementHandler, {
      issue,
      defaultBranch: dev,
      config: enCfg,
      detectReviewResume: async () => ({
        pullRequestNumber: new vo.PullRequestNumber(412),
        iteration: new vo.CountVo(1),
        targetReview: {
          id: new vo.CountVo(10),
          state: null,
          body: null,
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: vo.ClientActorVo.fromPlain({ login: "rev" }),
        },
        reviewFeedbackMarkdown: new vo.TextVo(""),
        inlineComments: [],
      }),
    });
    assert.equal(resOk.success, true);
    assert.match(
      String(hResume.promptVars[0]?.REVIEW_FEEDBACK_SECTION ?? ""),
      /\(no feedback body\)[\s\S]*\(no diff\)/,
    );
    assert.equal(
      hResume.promptVars[1]?.QUALITY_GATES_STATUS,
      "All quality gates passed",
    );

    const pr: PullRequestContextDto = {
      repository: REPO,
      pullRequestNumber: new vo.PullRequestNumber(412),
      linkedIssueNumber: issue.issueNumber,
      headBranch: new vo.BranchName("feature/issue-312"),
      baseBranch: dev,
      title: new vo.TextVo("feat"),
      body: new vo.BodyVo("Refs #312"),
      labels: [lbl("AI")],
    };
    const hGate = buildHarness();
    await hGate.run(DI_TYPES.EvaluateGateHandler, {
      pullRequest: pr,
      linkedIssue: issue,
      config: {
        ...enCfg,
        guardrails: {
          ...enCfg.guardrails,
          gate2: vo.Gate2ConfigVo.fromPlain({
            ...enCfg.guardrails.gate2.toPlain(),
            enabled: false,
          }),
        },
      },
      numstatOutput: new vo.TextVo("1\t0\tsrc/a.ts"),
      rawDiffOutput: new vo.TextVo("+ok"),
    });
    assert.match(hGate.comments[0], /`auto-release:eligible`/);

    await hGate.run(DI_TYPES.EvaluateGateHandler, {
      pullRequest: pr,
      linkedIssue: issue,
      config: enCfg,
      numstatOutput: new vo.TextVo("1\t0\t.github/workflows/ci.yml"),
      rawDiffOutput: new vo.TextVo("+bad"),
    });
    assert.equal(hGate.statuses.at(-1), vo.KanbanStatus.Wait.getValue());
    assert.deepEqual(hGate.gateLabels, [true, false]);
    assert.equal(hGate.promptVars.length, 0);
  });
});
