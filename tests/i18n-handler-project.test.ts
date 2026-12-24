import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PROJECT_DECOMPOSED_MARKER } from "../core/entities/constants/index.ts";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import { createDecomposeProjectContext } from "./helpers/mocks.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros");

function buildProjectHarness(claudeOut: unknown, failLinkAfter = -1) {
  const c = createContainer({}),
    bodies: Array<{ num: number; body: string }> = [],
    comments: string[] = [],
    prs: Array<{ title: string; body: string }> = [],
    vars: Record<string, unknown>[] = [];
  let seq = 500,
    linked = 0;
  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncVersionLabel: async () => {},
    syncIssueLabels: async () => {},
    syncIssueKanban: async () => ({ projectItemId: "P1" }),
  });
  c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
    addLabels: async () => {},
  });
  c.rebind(DI_TYPES.ClientPullRequestApi).toConstantValue({
    listTags: async () => [],
    branchExists: async () => true,
    createBranchFromBase: async () => vo.BranchCreateResultVo.Created,
    findOpenByHead: async () => null,
    create: async (
      _r: unknown,
      inp: { title: vo.TitleVo; body: vo.BodyVo },
    ) => {
      prs.push({ title: inp.title.getValue(), body: inp.body.getValue() });
      return {
        created: new vo.FlagVo(true),
        pullRequest: {
          pullRequestNumber: new vo.PullRequestNumber(910),
          htmlUrl: new vo.TextVo("https://e/pr/910"),
        },
        conflictReason: null,
      };
    },
    requestReviewers: async () => {},
  });
  c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
    updateBody: async (_r: unknown, i: vo.IssueNumber, body: string) =>
      void bodies.push({ num: i.getValue(), body }),
    createComment: async (_r: unknown, _i: unknown, b: string) =>
      void comments.push(b),
    create: async () => {
      const next = ++seq;
      return {
        id: new vo.CountVo(next),
        nodeId: new vo.TextVo(`N_${next}`),
        issueNumber: new vo.IssueNumber(next),
        htmlUrl: new vo.TextVo(`https://e/${next}`),
      };
    },
    linkSubIssue: async () => {
      linked += 1;
      if (failLinkAfter >= 0 && linked > failLinkAfter)
        throw new Error("link failed");
    },
    close: async () => {},
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(inp: {
      variables?: { toPlain(): Record<string, string> };
    }) => {
      vars.push(inp.variables?.toPlain() ?? {});
      return claudeOut as T;
    },
    runAgent: async () => {},
  });
  return {
    bodies,
    comments,
    prs,
    vars,
    cfg: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    issuePres: c.get<IIssuePresenter>(DI_TYPES.IssuePresenter),
    dec: c.get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler),
    adv: c.get<IAdvanceParentProjectHandler>(
      DI_TYPES.AdvanceParentProjectHandler,
    ),
  };
}

describe("Project handlers i18n (#311)", () => {
  it("localizes DecomposeProject banners, comments, prompt fallbacks, and partial-failure Wait notice in English", async () => {
    const h = buildProjectHarness({
      decomposition_summary: "Split into 2 tasks",
      tasks: [
        {
          title: "AI child",
          impact: "Low",
          severity: "Low",
          ai_eligible: true,
        },
        {
          title: "Human child",
          impact: "Low",
          severity: "Low",
          ai_eligible: false,
        },
      ],
    });
    const enCfg = h.cfg.normalizeConfig({ language: "English" });
    const parent: IssueContextDto = {
      repository: REPO,
      issueNumber: new vo.IssueNumber(264),
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("i18n project"),
      body: new vo.BodyVo(""),
      labels: [new vo.LabelName("AI"), new vo.LabelName("status:taskgroup")],
      status: vo.KanbanStatus.TaskGroup,
      impact: null,
      severity: null,
    };
    const res = await h.dec.handle(
      createDecomposeProjectContext({
        issue: parent,
        defaultBranch: new vo.BranchName("develop"),
        config: enCfg,
      }),
    );
    assert.equal(res.success && res.data?.outcome.getValue(), "decomposed");
    assert.equal(h.vars[0]?.ISSUE_BODY, "(no body)");
    assert.match(h.bodies[0].body, /\*\*Parent TaskGroup\*\*: #264/);
    assert.match(h.bodies[1].body, /Human-handled task/);
    assert.match(h.bodies[2].body, /## Decomposed Sub-issues/);
    assert.ok(
      h.bodies[2].body.startsWith(
        `${h.issuePres.formatProjectIntegrationPrLine(null, "en")}\n\n`,
      ),
      "pending integration PR line is placed at the top of the parent body",
    );
    assert.match(h.comments[0], /TaskGroup Task Decomposition Complete/);

    const hErr = buildProjectHarness(
      { tasks: [{ title: "c1" }, { title: "c2" }] },
      1,
    );
    const errRes = await hErr.dec.handle(
      createDecomposeProjectContext({
        issue: parent,
        defaultBranch: new vo.BranchName("develop"),
        config: enCfg,
        runUrl: "https://e/run/1",
      }),
    );
    assert.equal(errRes.success, false);
    assert.match(
      hErr.comments[0],
      /Human decision required \(Status: `Wait`\)[\s\S]*#501/,
    );
  });

  it("localizes AdvanceParentProject in English while preserving compatibility with Japanese Sub-issues headings", async () => {
    const h = buildProjectHarness({});
    const enCfg = h.cfg.normalizeConfig({ language: "English" });
    const jaParentBody = [
      "Unified i18n goal",
      "",
      "---",
      "",
      PROJECT_DECOMPOSED_MARKER,
      "## 分割された子 Issue（Sub-issues）",
      h.issuePres.formatProjectIntegrationPrLine(null, "ja"),
      "1. #501 Child task",
    ].join("\n");

    const advRes = await h.adv.handle({
      repository: REPO,
      defaultBranch: new vo.BranchName("develop"),
      config: enCfg,
      hierarchy: {
        parent: {
          repository: REPO,
          issueNumber: new vo.IssueNumber(264),
          title: new vo.TextVo("i18n project"),
          body: new vo.BodyVo(jaParentBody),
          state: vo.ItemStateVo.Open,
          labels: [new vo.LabelName("status:taskgroup")],
          status: vo.KanbanStatus.TaskGroup,
          impact: null,
          severity: null,
        },
        subIssues: [
          {
            repository: REPO,
            issueNumber: new vo.IssueNumber(501),
            title: new vo.TextVo("Child task"),
            body: new vo.BodyVo(""),
            state: vo.ItemStateVo.Closed,
            labels: [new vo.LabelName("status:release")],
            status: vo.KanbanStatus.Release,
            impact: null,
            severity: null,
          },
        ],
        integrationBranch: new vo.BranchName("ai/project-264"),
      },
    });
    assert.equal(
      advRes.success && advRes.data?.action.getValue(),
      "opened_integration_pr",
    );
    assert.match(h.prs[0].title, /Merge integration branch/);
    assert.match(h.prs[0].body, /Unified i18n goal/);
    assert.doesNotMatch(h.prs[0].body, /分割された子 Issue/);
    assert.doesNotMatch(h.prs[0].body, /## Pull Request/);
    assert.doesNotMatch(h.prs[0].body, /未作成/);
    assert.match(
      h.bodies[0].body,
      /## Pull Request\n- Integration PR: https:\/\/e\/pr\/910/,
    );
    assert.doesNotMatch(h.bodies[0].body, /未作成/);
    assert.match(h.comments[0], /all sub-issues reached `Release`/i);
  });

  it("統合 PR の存在は PR 検索の結果で判定し、本文の行マーカー有無に依存しない (#854)", async () => {
    const h = buildProjectHarness({});
    const cfg = h.cfg.normalizeConfig({ language: "English" });
    const res = await h.adv.handle({
      repository: REPO,
      defaultBranch: new vo.BranchName("develop"),
      config: cfg,
      existingIntegrationPrNumber: new vo.PullRequestNumber(910),
      hierarchy: {
        parent: {
          repository: REPO,
          issueNumber: new vo.IssueNumber(264),
          title: new vo.TextVo("i18n project"),
          body: new vo.BodyVo("marker-less body"),
          state: vo.ItemStateVo.Open,
          labels: [new vo.LabelName("status:taskgroup")],
          status: vo.KanbanStatus.TaskGroup,
          impact: null,
          severity: null,
        },
        subIssues: [
          {
            repository: REPO,
            issueNumber: new vo.IssueNumber(501),
            title: new vo.TextVo("Child task"),
            body: new vo.BodyVo(""),
            state: vo.ItemStateVo.Closed,
            labels: [new vo.LabelName("status:release")],
            status: vo.KanbanStatus.Release,
            impact: null,
            severity: null,
          },
        ],
        integrationBranch: new vo.BranchName("ai/project-264"),
      },
    });
    assert.equal(res.success && res.data?.action.getValue(), "already_open");
    assert.equal(h.prs.length, 0);
  });
});
