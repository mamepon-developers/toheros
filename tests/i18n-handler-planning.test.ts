import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import {
  createDecomposeProjectContext,
  createDeployAndDiscoverContext,
  createWriteSpecContext,
} from "./helpers/mocks.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros");

function buildHarness(
  claudeOut: unknown,
  failShell = false,
  failClaude = false,
) {
  const c = createContainer({}),
    bodies: string[] = [],
    comments: string[] = [],
    promptVars: Record<string, unknown>[] = [];
  let n = 400;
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
    createBranchFromBase: async () => vo.BranchCreateResultVo.Created,
  });
  c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
    updateBody: async (_r: unknown, _i: unknown, b: string) =>
      void bodies.push(b),
    createComment: async (_r: unknown, _i: unknown, b: string) =>
      void comments.push(b),
    create: async () => {
      const next = ++n;
      return {
        id: new vo.CountVo(next),
        nodeId: new vo.TextVo(`N_${next}`),
        issueNumber: new vo.IssueNumber(next),
        htmlUrl: new vo.TextVo(`https://e/${next}`),
      };
    },
    linkSubIssue: async () => {},
    close: async () => {},
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(inp: {
      variables?: { toPlain(): Record<string, string> };
    }) => {
      promptVars.push(inp.variables?.toPlain() ?? {});
      if (failClaude) throw new Error("claude failed");
      return claudeOut as T;
    },
    runAgent: async () => {},
  });
  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: () => {
        if (failShell) throw new Error("fail");
      },
      captureFn: () => "",
    }),
  );
  return {
    bodies,
    comments,
    promptVars,
    cfg: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    spec: c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler),
    dec: c.get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler),
    dep: c.get<IDeployAndDiscoverHandler>(DI_TYPES.DeployAndDiscoverHandler),
  };
}

describe("Planning handlers i18n", () => {
  it("localizes WriteSpec, DecomposeProject, and DeployAndDiscover in English", async () => {
    const h = buildHarness({ impact: "Low", severity: "Low", overview: "EN" }),
      enCfg = h.cfg.normalizeConfig({
        language: "English",
        guardrails: { decision: { enabled: false } },
      }),
      issue: IssueContextDto = {
        repository: REPO,
        issueNumber: new vo.IssueNumber(302),
        state: vo.ItemStateVo.Open,
        title: new vo.TextVo("EN spec"),
        body: new vo.BodyVo(""),
        labels: [new vo.LabelName("AI"), new vo.LabelName("status:backlog")],
        status: vo.KanbanStatus.Backlog,
        impact: null,
        severity: null,
      };
    const res = await h.spec.handle(
      createWriteSpecContext({
        eventAction: "labeled",
        issue,
        config: enCfg,
      }),
    );
    assert.equal(res.success && res.data?.outcome.getValue(), "written");
    assert.match(h.bodies[0], /## 1\. Overview[\s\S]*pass without errors\./);

    const hB = buildHarness({
      impact: "Low",
      severity: "Low",
      needs_human_decision: true,
    });
    const resB = await hB.spec.handle(
      createWriteSpecContext({
        eventAction: "labeled",
        issue,
        config: enCfg,
      }),
    );
    assert.equal(resB.success && resB.data?.outcome.getValue(), "written");
    assert.equal(hB.comments.length, 1);
    assert.match(hB.comments[0], /Human decision required/);

    const hD = buildHarness({
      decomposition_summary: "1 task",
      tasks: [
        { title: "cfg", impact: "Low", severity: "Low", ai_eligible: false },
      ],
    });
    const parent: IssueContextDto = {
      ...issue,
      issueNumber: new vo.IssueNumber(264),
      body: new vo.BodyVo("Parent"),
      labels: [new vo.LabelName("AI"), new vo.LabelName("status:taskgroup")],
      status: vo.KanbanStatus.TaskGroup,
    };
    const dec = await hD.dec.handle(
      createDecomposeProjectContext({
        issue: parent,
        defaultBranch: new vo.BranchName("develop"),
        config: enCfg,
      }),
    );
    assert.equal(dec.success && dec.data?.outcome.getValue(), "decomposed");
    assert.match(
      hD.bodies[0],
      /\*\*Parent TaskGroup\*\*: #264[\s\S]*Human-handled task/,
    );
    assert.match(
      hD.bodies[1],
      /## Decomposed Sub-issues[\s\S]*Integration branch:/,
    );
    assert.match(hD.comments[0], /TaskGroup Task Decomposition Complete/);

    const tgt = [{ issueNumber: new vo.IssueNumber(302), isAiTask: true }],
      baseDep = {
        repository: REPO,
        releaseTargets: tgt,
        openAiBacklogCount: 0,
        recentIssueTitles: [],
      },
      enLoopOff = enCfg;
    const hOk = buildHarness({});
    await hOk.dep.handle(
      createDeployAndDiscoverContext({
        ...baseDep,
        config: {
          ...enLoopOff,
          loop: { ...enLoopOff.loop, enabled: new vo.FlagVo(false) },
        },
      }),
    );
    assert.match(hOk.comments[0], /smoke health check succeeded/);

    const hErr = buildHarness({}, true);
    await hErr.dep.handle(
      createDeployAndDiscoverContext({
        ...baseDep,
        config: {
          ...enCfg,
          commands: vo.RepoCommandsVo.fromPlain({
            ...enCfg.commands.toPlain(),
            smokeTest: "run",
          }),
        },
        runUrl: "https://e/run/9",
      }),
    );
    assert.match(hErr.comments[0], /run log: https:\/\/e\/run\/9/);
  });

  it("localizes prompt fallback variables, catalog blocks, and error comments in WriteSpec & DeployAndDiscover (#310)", async () => {
    const h = buildHarness({
      impact: "Low",
      severity: "Low",
      overview: "EN overview",
    });
    const baseCfg = h.cfg.normalizeConfig({
      language: "English",
      guardrails: { decision: { enabled: false } },
    });
    const enCfg = {
      ...baseCfg,
      guardrails: {
        ...baseCfg.guardrails,
        maxChangedFiles: null,
        gate1: vo.Gate1ConfigVo.fromPlain({
          ...baseCfg.guardrails.gate1.toPlain(),
          maxChangedFiles: null,
          maxChangedLines: null,
        }),
      },
      loop: { ...baseCfg.loop, enabled: new vo.FlagVo(true), focusAreas: [] },
    };
    const blankIssue: IssueContextDto = {
      repository: REPO,
      issueNumber: new vo.IssueNumber(310),
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("EN fallback test"),
      body: new vo.BodyVo(""),
      labels: [new vo.LabelName("AI"), new vo.LabelName("status:backlog")],
      status: vo.KanbanStatus.Backlog,
      impact: null,
      severity: null,
    };
    await h.spec.handle(
      createWriteSpecContext({
        eventAction: "labeled",
        issue: blankIssue,
        config: enCfg,
      }),
    );
    assert.equal(h.promptVars[0]?.OUTPUT_LANGUAGE, "English");
    assert.equal(h.promptVars[0]?.ISSUE_NOTES, "(none)");
    assert.equal(h.promptVars[0]?.MAX_CHANGED_FILES, "unlimited");
    assert.equal(h.promptVars[0]?.MAX_CHANGED_LINES, "unlimited");
    assert.match(h.bodies[0], /## 1\. Overview[\s\S]*EN overview/);

    const hSpecErr = buildHarness({}, false, true);
    const errRes = await hSpecErr.spec.handle(
      createWriteSpecContext({
        eventAction: "labeled",
        issue: blankIssue,
        config: enCfg,
      }),
    );
    assert.equal(errRes.success, false);
    assert.match(
      hSpecErr.comments[0],
      /error occurred during pre-investigation/i,
    );

    const hDisc = buildHarness({ title: "fix: discovered task" });
    await hDisc.dep.handle(
      createDeployAndDiscoverContext({
        repository: REPO,
        releaseTargets: [],
        openAiBacklogCount: 0,
        recentIssueTitles: [],
        discoverOnly: true,
        config: enCfg,
      }),
    );
    assert.equal(
      hDisc.promptVars[0]?.FOCUS_AREAS,
      "Entire repository (excluding protected paths)",
    );
    assert.equal(hDisc.promptVars[0]?.RECENT_ISSUES_LIST, "(none)");
    assert.equal(hDisc.promptVars[0]?.OUTPUT_LANGUAGE, "English");
  });

  it("passes gate1.maxChangedFiles to MAX_CHANGED_FILES in WriteSpecHandler and DecomposeProjectHandler (#401)", async () => {
    const h = buildHarness({
      impact: "Low",
      severity: "Low",
      overview: "spec",
      decomposition_summary: "1 task",
      tasks: [{ title: "child", impact: "Low", severity: "Low" }],
    });
    const finiteCfg = h.cfg.normalizeConfig({
      language: "English",
      guardrails: {
        decision: { enabled: false },
        gate1: { maxChangedFiles: 5 },
        gate2: { maxChangedFiles: 15 },
      },
    });
    const specIssue: IssueContextDto = {
      repository: REPO,
      issueNumber: new vo.IssueNumber(401),
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("Separate gate file limits"),
      body: new vo.BodyVo(""),
      labels: [new vo.LabelName("AI"), new vo.LabelName("status:backlog")],
      status: vo.KanbanStatus.Backlog,
      impact: null,
      severity: null,
    };
    const projectIssue: IssueContextDto = {
      ...specIssue,
      issueNumber: new vo.IssueNumber(402),
      body: new vo.BodyVo("Project body"),
      labels: [new vo.LabelName("AI"), new vo.LabelName("status:taskgroup")],
      status: vo.KanbanStatus.TaskGroup,
    };

    await h.spec.handle(
      createWriteSpecContext({
        eventAction: "labeled",
        issue: specIssue,
        config: finiteCfg,
      }),
    );
    await h.dec.handle(
      createDecomposeProjectContext({
        issue: projectIssue,
        defaultBranch: new vo.BranchName("develop"),
        config: finiteCfg,
      }),
    );
    assert.equal(h.promptVars[0]?.MAX_CHANGED_FILES, "5");
    assert.equal(h.promptVars[1]?.MAX_CHANGED_FILES, "5");

    const unlimitedCfg = h.cfg.normalizeConfig({
      language: "English",
      guardrails: {
        decision: { enabled: false },
        gate1: { maxChangedFiles: 0 },
        gate2: { maxChangedFiles: null },
      },
    });
    await h.spec.handle(
      createWriteSpecContext({
        eventAction: "labeled",
        issue: specIssue,
        config: unlimitedCfg,
      }),
    );
    await h.dec.handle(
      createDecomposeProjectContext({
        issue: projectIssue,
        defaultBranch: new vo.BranchName("develop"),
        config: unlimitedCfg,
      }),
    );
    assert.equal(h.promptVars[2]?.MAX_CHANGED_FILES, "unlimited");
    assert.equal(h.promptVars[3]?.MAX_CHANGED_FILES, "unlimited");
  });
});
