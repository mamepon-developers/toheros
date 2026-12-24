import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  toItemStateVo,
  toLabelNameList,
} from "../core/entities/utility/index.ts";
import {
  BranchName,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
} from "../core/entities/vo/index.ts";
import { PromoteReleaseHandler } from "../src/handler/implement/PromoteReleaseHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "../src/logic/implement/StateTransitionLogic.ts";
import { VersionLogic } from "../src/logic/implement/VersionLogic.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

const kanban = new KanbanLogic(),
  diffLogic = new DiffGuardrailLogic(),
  logic = new ReleasePromotionLogic(new RiskLogic(kanban), diffLogic);
const newConfigLogic = () => new ConfigLogic(new BranchLogic());
const evalPromo = (prState: string, prLabels: string[]) =>
  logic.evaluateReleasePromotion({
    issueNumber: new IssueNumber(1),
    prState: toItemStateVo(prState),
    prLabels: toLabelNameList(prLabels),
  });

describe("evaluateReleasePromotion (#408)", () => {
  it("open・AI・eligible あり → shouldPromote: true", () => {
    assert.equal(
      evalPromo("open", [
        "AI",
        "auto-release:eligible",
      ]).shouldPromote.getValue(),
      true,
    );
  });
  it("eligible / blocked がどちらも無い → 理由付きで Wait", () => {
    const r = evalPromo("open", ["AI"]);
    assert.equal(r.shouldPromote.getValue(), false);
    assert.equal(r.escalateToWait.getValue(), true);
    assert.match(r.reason.getValue(), /auto-release:eligible/);
  });
  it("blocked あり → Wait", () => {
    const r = evalPromo("open", ["AI", "auto-release:blocked"]);
    assert.equal(r.shouldPromote.getValue(), false);
    assert.equal(r.escalateToWait.getValue(), true);
  });
  it("closed → スキップ", () => {
    const r = evalPromo("closed", ["AI", "auto-release:eligible"]);
    assert.equal(r.shouldPromote.getValue(), false);
    assert.equal(r.escalateToWait.getValue(), false);
  });
});

describe("PromoteReleaseHandler (#408)", () => {
  const repo = new RepositorySlug("o/r");
  const build = (labels: string[], squash: () => Promise<void>) => {
    const comments: string[] = [],
      syncs: string[] = [];
    const handler = new PromoteReleaseHandler(
      newConfigLogic() as never,
      logic,
      {} as never,
      { hasConfiguredAuth: () => true } as never,
      {} as never,
      {
        postWaitComment: async (_r: unknown, _n: unknown, b: string) => {
          comments.push(b);
        },
        closeIssue: async () => {},
      } as never,
      { squashMerge: squash, setAutoReleaseGateLabel: async () => {} } as never,
      {
        syncIssueLabels: async (r: { status?: KanbanStatus }) => {
          syncs.push(r.status?.getValue() ?? "-");
        },
      } as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      new VersionLogic(),
      new StateTransitionLogic(),
      new BranchLogic(),
    );
    const config = newConfigLogic().normalizeConfig({});
    const ctx = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: new PullRequestNumber(5),
        linkedIssueNumber: new IssueNumber(1),
        headBranch: new BranchName("feature/issue-1"),
        baseBranch: new BranchName("develop"),
        title: "t",
        body: "",
        labels: labels.map((l) => new LabelName(l)),
      },
      prState: ItemStateVo.Open,
      linkedIssue: {
        repository: repo,
        issueNumber: new IssueNumber(1),
        state: ItemStateVo.Open,
        title: "t",
        body: "",
        labels: [new LabelName("AI")],
        status: KanbanStatus.Ready,
        impact: null,
        severity: null,
      },
      config,
      defaultBranch: new BranchName("develop"),
      mergeable: true,
      mergeableState: "clean",
    };
    return { handler, ctx: ctx as never, comments, syncs };
  };
  it("eligible 付き PR は squashMerge され status:release へ進む", async () => {
    let merged = 0;
    const { handler, ctx, syncs } = build(
      ["AI", "auto-release:eligible"],
      async () => {
        merged++;
      },
    );
    const res = await runPromoteFlow(handler, ctx);
    assert.equal(merged, 1);
    assert.equal(
      res.success ? res.data?.outcome.getValue() : undefined,
      "merged",
    );
    assert.ok(syncs.includes(KanbanStatus.Release.getValue()));
  });
  it("eligible 無しは無言にせず理由コメント付きで Wait", async () => {
    const { handler, ctx, comments, syncs } = build(["AI"], async () => {});
    const res = await runPromoteFlow(handler, ctx);
    assert.equal(
      res.success ? res.data?.outcome.getValue() : undefined,
      "escalated_wait",
    );
    assert.ok(syncs.includes(KanbanStatus.Wait.getValue()));
    assert.match(comments[0] ?? "", /auto-release:eligible/);
  });
});
