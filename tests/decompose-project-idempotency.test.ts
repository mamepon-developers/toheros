import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PROJECT_DECOMPOSED_MARKER } from "../core/entities/constants/index.ts";
import type {
  ClientEventPayloadDto,
  ClientIssueDto,
} from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import type { IClientBoardApi } from "../src/client/interfaces/IClientBoardApi.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";

import {
  createMockClientBoardApi,
  createMockClientPullRequestApi,
  createMockClientRunContext,
} from "./helpers/mocks.ts";

const REPO = new vo.RepositorySlug("mamepon-developers/toheros");
const DEV = new vo.BranchName("develop");
const noop = async () => {};

function buildHarness(opts?: {
  initialBody?: string;
  initialLabels?: string[];
  triggerLabel?: string;
  initialSubIssues?: ClientIssueDto[];
  parent?: { repository: string; issueNumber: number };
  onBeforeClaude?: (state: { subIssues: ClientIssueDto[] }) => void;
}) {
  const triggerLabel = opts?.triggerLabel ?? "status:taskgroup",
    initialBody = opts?.initialBody ?? "## Project spec",
    initialLabels = opts?.initialLabels ?? ["AI", "status:taskgroup"],
    actor = vo.ClientActorVo.fromPlain({ login: "mamepone" });
  const stalePayload: ClientEventPayloadDto = {
    action: vo.EventActionVo.Labeled,
    label: new vo.LabelName(triggerLabel),
    sender: null,
    issue: {
      issueNumber: new vo.IssueNumber(567),
      id: new vo.CountVo(567),
      nodeId: new vo.TextVo("I_567"),
      title: new vo.TextVo("project: parent"),
      body: new vo.BodyVo(initialBody),
      state: vo.ItemStateVo.Open,
      isPullRequest: new vo.FlagVo(false),
      hasParent: new vo.FlagVo(false),
      subIssueCount: new vo.CountVo(0),
      authorAssociation: vo.AuthorAssociationVo.Member,
      user: actor,
      labels: initialLabels.map((l) => new vo.LabelName(l)),
    },
    pullRequest: null,
    defaultBranch: DEV,
    headCommitMessage: null,
    review: null,
  };
  const live = {
    body: initialBody,
    labels: [...initialLabels],
    subIssues: [...(opts?.initialSubIssues ?? [])],
    nextIssueNum: 600,
    claudeCalls: 0,
    branchCreates: 0,
    createdBranches: [] as string[],
  };
  const c = createContainer({
    STAGE_ISSUE_NUMBER: "567",
    STAGE_TRIGGER_LABEL: triggerLabel,
  });
  c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
    createMockClientRunContext({
      repository: () => REPO,
      runUrl: () => new vo.TextVo("https://e.test/runs/1"),
      outputFilePath: () => null,
      readEventPayload: () => stalePayload,
      resolveDefaultBranch: async () => DEV,
    }),
  );
  c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
    getIssue: async (_r, num) => ({
      issueNumber: num,
      nodeId: new vo.TextVo(`I_${num.getValue()}`),
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("project: parent"),
      body: new vo.BodyVo(live.body),
      labels: live.labels.map((l) => new vo.LabelName(l)),
      isPullRequest: new vo.FlagVo(false),
      hasParent: new vo.FlagVo(false),
      subIssueCount: new vo.CountVo(live.subIssues.length),
      authorAssociation: vo.AuthorAssociationVo.Member,
      user: actor,
    }),
    getHierarchy: async () => ({
      parent: opts?.parent
        ? {
            issueNumber: new vo.IssueNumber(opts.parent.issueNumber),
            nodeId: new vo.TextVo("I_parent"),
            repository: new vo.RepositorySlug(opts.parent.repository),
            labels: [new vo.LabelName("status:taskgroup")],
          }
        : null,
      subIssues: [...live.subIssues],
      parentSubIssues: [],
    }),
    listEvents: async () => [],
    listComments: async () => [],
    listByLabels: async () => [],
    createComment: noop,
    updateBody: async (_r, num, b) => {
      if (num.getValue() === 567) live.body = b;
    },
    close: noop,
    create: async () => {
      const n = ++live.nextIssueNum;
      return {
        id: new vo.CountVo(n),
        nodeId: new vo.TextVo(`I_${n}`),
        issueNumber: new vo.IssueNumber(n),
        htmlUrl: new vo.TextVo(`https://e.test/issues/${n}`),
      };
    },
    getCollaboratorPermission: async () => vo.CollaboratorPermissionVo.None,
    linkSubIssue: async (_r, inp) => {
      live.subIssues.push({
        issueNumber: inp.childIssueNumber,
        nodeId: inp.childNodeId ?? new vo.TextVo(""),
        state: vo.ItemStateVo.Open,
        title: new vo.TextVo("child"),
        body: new vo.BodyVo(""),
        labels: [new vo.LabelName("status:backlog")],
      });
    },
  });
  c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue({
    ensureLabel: noop,
    addLabels: noop,
    setLabels: noop,
    removeLabel: noop,
    listLabels: async () => live.labels.map((l) => new vo.LabelName(l)),
  });
  c.rebind<IClientBoardApi>(DI_TYPES.ClientBoardApi).toConstantValue(
    createMockClientBoardApi({
      resolveBoard: async () => null,
      findItemId: async () => null,
      addItem: async () => ({
        added: new vo.FlagVo(true),
        itemId: new vo.TextVo("PVTI_1"),
        conflictReason: null,
      }),
      updateSingleSelectField: noop,
    }),
  );
  c.rebind<IClientPullRequestApi>(
    DI_TYPES.ClientPullRequestApi,
  ).toConstantValue(
    createMockClientPullRequestApi({
      branchExists: async () => false,
      createBranchFromBase: async (_r, branch: vo.BranchName) => {
        live.branchCreates++;
        live.createdBranches.push(branch.getValue());
        return vo.BranchCreateResultVo.Created;
      },
    }),
  );
  c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runAgent: noop,
    runJson: async <T>() => {
      live.claudeCalls++;
      opts?.onBeforeClaude?.(live);
      return {
        needs_human_decision: false,
        decomposition_summary: "Split",
        tasks: [{ title: "Task 1" }, { title: "Task 2" }],
      } as T;
    },
  });
  return {
    live,
    runOnce: async () =>
      c
        .get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler)
        .handle(
          await c
            .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
            .loadDecomposeProjectContext(),
        ),
  };
}

describe("DecomposeProject Cross-Repo 親判定の配線 (#1115)", () => {
  it("親が別リポジトリの Issue は再分解可能で、統合ブランチは自 Repo の Issue 番号で作られる", async () => {
    const h = buildHarness({
      parent: { repository: "other-org/parent-repo", issueNumber: 10 },
    });
    const r = await h.runOnce();
    assert.ok(r.success && r.data?.outcome.getValue() === "decomposed");
    assert.equal(h.live.createdBranches.length, 1);
    assert.ok(h.live.createdBranches[0]?.endsWith("567"));
    assert.ok(!h.live.createdBranches[0]?.endsWith("10"));
  });

  it("親が同一リポジトリの孫 Issue の再分解は拒否される", async () => {
    const h = buildHarness({
      parent: { repository: "mamepon-developers/toheros", issueNumber: 10 },
    });
    const r = await h.runOnce();
    assert.ok(r.success && r.data?.outcome.getValue() === "skipped");
    assert.equal(h.live.claudeCalls, 0);
    assert.equal(h.live.branchCreates, 0);
  });
});

describe("DecomposeProject single-execution guarantees (#567)", () => {
  it("skips 2nd run via API with stale event payload and when marker was deleted by human", async () => {
    const h = buildHarness();
    const r1 = await h.runOnce();
    assert.ok(r1.success && r1.data?.outcome.getValue() === "decomposed");
    assert.equal(r1.data.createdChildNumbers.length, 2);

    const r2 = await h.runOnce();
    assert.ok(r2.success && r2.data?.outcome.getValue() === "skipped");
    assert.equal(r2.data.createdChildNumbers.length, 0);

    h.live.body = "## Edited by human without marker";
    const r3 = await h.runOnce();
    assert.ok(r3.success && r3.data?.outcome.getValue() === "skipped");
    assert.equal(h.live.claudeCalls, 1);
  });

  it("aborts before child creation and logs reason when concurrent run creates sub-issues", async () => {
    const logs: string[] = [],
      orig = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((s: string | Uint8Array) => {
      logs.push(String(s));
      return true;
    }) as typeof process.stdout.write;
    try {
      const h = buildHarness({
        onBeforeClaude: (s) =>
          s.subIssues.push({
            issueNumber: new vo.IssueNumber(777),
            nodeId: new vo.TextVo("I_777"),
            state: vo.ItemStateVo.Open,
            title: new vo.TextVo("c"),
            body: new vo.BodyVo(""),
            labels: [],
          }),
      });
      const res = await h.runOnce();
      assert.ok(
        res.success && res.data?.outcome.getValue() === "skipped_stale_state",
      );
      assert.equal(res.data.createdChildNumbers.length, 0);
      assert.equal(h.live.branchCreates, 0);
      assert.ok(logs.some((l) => /Aborting child creation.*#567/.test(l)));
    } finally {
      process.stdout.write = orig;
    }
  });

  it("decomposes strictly once when body mentions PROJECT_DECOMPOSED_MARKER or transitions from status:wait", async () => {
    const h = buildHarness({
      initialBody: `Bug note: \`${PROJECT_DECOMPOSED_MARKER}\` appeared twice`,
      initialLabels: ["AI", "status:taskgroup", "status:wait"],
    });
    const r1 = await h.runOnce(),
      r2 = await h.runOnce();
    assert.ok(r1.success && r1.data?.outcome.getValue() === "decomposed");
    assert.equal(r1.data.createdChildNumbers.length, 2);
    assert.ok(r2.success && r2.data?.outcome.getValue() === "skipped");
    assert.equal(h.live.claudeCalls, 1);
  });

  it("本文にマーカーがあっても子が 0 件なら未分割として分割する (#854)", async () => {
    const h = buildHarness({
      initialBody: `${PROJECT_DECOMPOSED_MARKER}\n\nspec`,
    });
    const r = await h.runOnce();
    assert.ok(r.success && r.data?.outcome.getValue() === "decomposed");
    assert.equal(h.live.claudeCalls, 1);
  });

  it("子が 1 件以上ならマーカー無しでも分割済みとして二重実行しない (#854)", async () => {
    const h = buildHarness({
      initialBody: "## Project spec (no marker)",
      initialSubIssues: [
        {
          issueNumber: new vo.IssueNumber(701),
          nodeId: new vo.TextVo("I_701"),
          state: vo.ItemStateVo.Open,
          title: new vo.TextVo("existing child"),
          body: new vo.BodyVo(""),
          labels: [],
        },
      ],
    });
    const r = await h.runOnce();
    assert.ok(r.success && r.data?.outcome.getValue() === "skipped");
    assert.equal(h.live.claudeCalls, 0);
    assert.equal(r.data.createdChildNumbers.length, 0);
  });
});
