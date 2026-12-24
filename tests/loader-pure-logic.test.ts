import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientPullRequestReviewDto } from "../core/entities/dto/index.ts";
import {
  ClientActorVo,
  CommitSha,
  CountVo,
  LabelName,
  PullRequestReviewStateVo,
} from "../core/entities/vo/index.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RevisionLogic } from "../src/logic/implement/RevisionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";

const kanban = new KanbanLogic(),
  risk = new RiskLogic(kanban),
  prMerge = new ReleasePromotionLogic(risk, new DiffGuardrailLogic()),
  revision = new RevisionLogic(risk, kanban),
  branch = new BranchLogic(),
  sha = (c: string) => new CommitSha(c.repeat(40)),
  review = (
    id: number,
    state: PullRequestReviewStateVo,
    login = "alice",
    commit?: string,
    type?: string,
  ): ClientPullRequestReviewDto => ({
    id: new CountVo(id),
    state,
    body: null,
    submittedAt: null,
    htmlUrl: null,
    authorAssociation: null,
    user: ClientActorVo.fromPlain({ login, type }),
    commitId: commit ? sha(commit) : null,
  });

describe("BranchLogic 追加メソッド", () => {
  const p = "feature/base-issue-{{ISSUE_NUMBER}}";
  it("isProjectIntegrationBranch: 一致・不一致・メタ文字", () => {
    assert.equal(
      branch.isProjectIntegrationBranch(p, "feature/base-issue-12"),
      true,
    );
    assert.equal(
      branch.isProjectIntegrationBranch(p, "feature/base-issue-x"),
      false,
    );
    assert.equal(
      branch.isProjectIntegrationBranch(p, "feature/base-issue-1/z"),
      false,
    );
    assert.equal(
      branch.isProjectIntegrationBranch("a.b-{{ISSUE_NUMBER}}", "aXb-1"),
      false,
    );
  });
  it("extractIssueNumberFromBranch: 最初に一致したパターンの番号を返す", () => {
    const pats = ["feature/issue-{{ISSUE_NUMBER}}", p];
    assert.equal(
      branch.extractIssueNumberFromBranch("feature/issue-7", pats)?.getValue(),
      7,
    );
    assert.equal(
      branch
        .extractIssueNumberFromBranch("feature/base-issue-9", pats)
        ?.getValue(),
      9,
    );
    assert.equal(branch.extractIssueNumberFromBranch("main", pats), null);
    assert.equal(
      branch.extractIssueNumberFromBranch("feature/issue-7", []),
      null,
    );
    assert.equal(
      branch.extractIssueNumberFromBranch("feature/issue-0", pats),
      null,
    );
  });
});

describe("KanbanLogic.needsEventsForDisambiguation", () => {
  const lbls = (...names: string[]) => names.map((n) => new LabelName(n));
  it("空配列・単一ラベルは false", () => {
    assert.equal(kanban.needsEventsForDisambiguation([]), false);
    assert.equal(
      kanban.needsEventsForDisambiguation(lbls("status:ready", "impact:low")),
      false,
    );
  });
  it("同一プレフィックスが複数なら true", () => {
    assert.equal(
      kanban.needsEventsForDisambiguation(lbls("status:ready", "Status:wait")),
      true,
    );
    assert.equal(
      kanban.needsEventsForDisambiguation(
        lbls("version:patch", "version:minor"),
      ),
      true,
    );
  });
  it("トリガーラベルが競合側に含まれる場合は false", () => {
    assert.equal(
      kanban.needsEventsForDisambiguation(
        lbls("status:ready", "status:wait"),
        new LabelName(" status:wait "),
      ),
      false,
    );
  });
});

describe("PrMergeLogic レビュー集計", () => {
  const A = PullRequestReviewStateVo.Approved,
    C = PullRequestReviewStateVo.ChangesRequested,
    D = PullRequestReviewStateVo.Dismissed;
  it("resolveLatestApprovedCommitId: 空配列は null、最新 APPROVED を返す", () => {
    assert.equal(prMerge.resolveLatestApprovedCommitId([]), null);
    const r = prMerge.resolveLatestApprovedCommitId([
      review(1, A, "a", "a"),
      review(2, A, "b", "b"),
    ]);
    assert.equal(r?.getValue(), "b".repeat(40));
  });
  it("後続の CHANGES_REQUESTED / DISMISSED で失効し、再 APPROVED で復活する", () => {
    assert.equal(
      prMerge.resolveLatestApprovedCommitId([
        review(1, A, "a", "a"),
        review(2, C),
      ]),
      null,
    );
    assert.equal(
      prMerge.resolveLatestApprovedCommitId([
        review(1, A, "a", "a"),
        review(2, D),
      ]),
      null,
    );
    assert.equal(
      prMerge
        .resolveLatestApprovedCommitId([
          review(1, A, "a", "a"),
          review(2, D),
          review(3, A, "a", "c"),
        ])
        ?.getValue(),
      "c".repeat(40),
    );
  });
  it("countHumanChangesRequestedReviews: Bot を除外し人間のみ数える", () => {
    assert.equal(revision.countHumanChangesRequestedReviews([]), 0);
    assert.equal(
      revision.countHumanChangesRequestedReviews([
        review(1, C),
        review(2, C, "app[bot]", undefined, "Bot"),
        review(3, A),
        review(4, C, "bob"),
      ]),
      2,
    );
  });
});
