import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import {
  BodyVo,
  BranchName,
  IssueNumber,
  ItemStateVo,
  LabelName,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  type VersionBumpVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IWriteSpecHandler } from "../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import {
  createDecomposeProjectContext,
  createWriteSpecContext,
} from "./helpers/mocks.ts";

const repo = new RepositorySlug("mamepon-developers/toheros");

const makeIssue = (
  n: number,
  labels: string[],
  body = "",
): IssueContextDto => ({
  repository: repo,
  issueNumber: new IssueNumber(n),
  state: ItemStateVo.Open,
  title: new TextVo(`Issue ${n}`),
  body: new BodyVo(body),
  labels: labels.map((l) => new LabelName(l)),
  status: null,
  impact: RiskImpact.Low,
  severity: RiskSeverity.Low,
});

const harness = (json: unknown) => {
  const c = createContainer({});
  const synced: Array<{ n: number; label: string }> = [];
  const specVars: Array<Record<string, string>> = [];
  const bodies: string[] = [];
  c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>() => json as T,
    runAgent: async () => {},
  });
  c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncIssueLabels: async () => {},
    syncVersionLabel: async (
      _r: RepositorySlug,
      n: IssueNumber,
      b: VersionBumpVo,
    ) => {
      synced.push({ n: n.getValue(), label: b.toLabel() });
    },
    syncIssueKanban: async () => ({ projectItemId: "P_1" }),
  } as unknown as IKanbanPresenter);
  c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
    renderSpecBody: (v: Record<string, string>) => {
      specVars.push(v);
      return "spec";
    },
    formatProjectIntegrationPrLine: () => "pr",
    postComment: async () => {},
    postWaitComment: async () => {},
    updateIssueBody: async (_r: unknown, _n: unknown, b: string) => {
      bodies.push(b);
    },
    addLabels: async () => {},
    linkSubIssue: async () => {},
    createIssue: async () => ({
      id: 1,
      nodeId: "N",
      issueNumber: new IssueNumber(400),
      htmlUrl: "u",
      title: "t",
    }),
  } as unknown as IIssuePresenter);
  c.rebind<IPullRequestPresenter>(
    DI_TYPES.PullRequestPresenter,
  ).toConstantValue({
    createRemoteBranchFromBase: async () => ({ created: true }),
  } as unknown as IPullRequestPresenter);
  const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({});
  return { c, config, synced, specVars, bodies };
};

describe("version_bump ラベル付与 (#624)", () => {
  for (const [raw, expected] of [
    ["major", "version:major"],
    ["minor", "version:minor"],
    ["patch", "version:patch"],
    [undefined, "version:minor"],
    ["bogus", "version:minor"],
  ] as const) {
    it(`WriteSpecHandler: version_bump=${String(raw)} → ${expected}`, async () => {
      const h = harness({
        impact: "Low",
        severity: "Low",
        version_bump: raw,
        overview: "o",
      });
      await h.c.get<IWriteSpecHandler>(DI_TYPES.WriteSpecHandler).handle(
        createWriteSpecContext({
          issue: makeIssue(1, ["AI"]),
          config: h.config,
          eventAction: "labeled",
        }),
      );
      assert.deepEqual(h.synced, [{ n: 1, label: expected }]);
      assert.equal(h.specVars[0].VERSION_BUMP, expected);
    });

    it(`DecomposeProjectHandler: 親 version_bump=${String(raw)} → ${expected}`, async () => {
      const h = harness({
        version_bump: raw,
        tasks: [{ title: "C", impact: "Low", severity: "Low" }],
      });
      await h.c
        .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
        .handle(
          createDecomposeProjectContext({
            issue: makeIssue(2, ["AI", "status:taskgroup"]),
            config: h.config,
            defaultBranch: new BranchName("develop"),
          }),
        );
      assert.ok(h.synced.some((s) => s.n === 2 && s.label === expected));
      assert.ok(
        h.synced.some((s) => s.n === 400 && s.label === "version:minor"),
      );
      assert.ok(h.bodies.some((b) => b.includes(`\`${expected}\``)));
    });
  }

  it("DecomposeProjectHandler: 子タスクの version_bump を子 Issue に反映する", async () => {
    const h = harness({
      version_bump: "patch",
      tasks: [
        { title: "C", impact: "Low", severity: "Low", version_bump: "major" },
      ],
    });
    await h.c
      .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
      .handle(
        createDecomposeProjectContext({
          issue: makeIssue(2, ["AI", "status:taskgroup"]),
          config: h.config,
          defaultBranch: new BranchName("develop"),
        }),
      );
    assert.ok(h.synced.some((s) => s.n === 400 && s.label === "version:major"));
  });
});
