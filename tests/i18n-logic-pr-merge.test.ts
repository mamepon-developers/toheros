import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BodyVo,
  ClientActorVo,
  CommitSha,
  CountVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  PositiveIntVo,
  PullRequestReviewStateVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IReleasePromotionLogic } from "../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IRevisionLogic } from "../src/logic/interfaces/IRevisionLogic.ts";

describe("PrMergeLogic i18n (ja / en)", () => {
  const c = createContainer({});
  const logic = c.get<IRevisionLogic>(DI_TYPES.RevisionLogic);
  const promoLogic = c.get<IReleasePromotionLogic>(
    DI_TYPES.ReleasePromotionLogic,
  );

  it("renders revision summary comments with localized headings, placeholders, and truncation", () => {
    const sha = "abc1234000000000000000000000000000000000";
    const base = {
      reviewerLogin: "bob",
      reviewUrl: "https://example.com/r/1",
      iteration: 2,
      maxIterations: 3,
      commitSha: CommitSha.of(sha),
      summary: "",
      changedFiles: [],
      resumedFromWait: true,
    };
    const jaOut = logic.buildRevisionSummaryComment(base);
    assert.equal(
      jaOut,
      logic.buildRevisionSummaryComment({ ...base, locale: "ja" }),
    );
    assert.match(jaOut, /### 修正サマリー\n（要約生成に失敗しました）/);
    assert.match(jaOut, /### 変更ファイル\n- \(なし\)/);

    const enOut = logic.buildRevisionSummaryComment({ ...base, locale: "en" });
    assert.match(enOut, /Round 2\/3/);
    assert.match(enOut, /\[review\]\(https:\/\/example\.com\/r\/1\)/);
    assert.match(enOut, /resuming from `Wait`/);
    assert.match(enOut, new RegExp(`\\*\\*Commit\\*\\*: ${sha}`));
    assert.match(enOut, /### Revision Summary\n\(failed to generate summary\)/);
    assert.match(enOut, /### Changed Files\n- \(none\)/);

    const hugeEn = logic.buildRevisionSummaryComment({
      ...base,
      summary: "a".repeat(61_000),
      locale: "en",
    });
    assert.equal(hugeEn.length, 60_000);
    assert.ok(hugeEn.endsWith("\n\n…(truncated due to character limit)"));
  });

  it("formats review feedback and preserves last-800-char diff_hunk across locales", () => {
    const hunk = `${"0".repeat(50)}${"1".repeat(800)}`;
    const input = {
      reviews: [
        {
          id: new CountVo(10),
          state: PullRequestReviewStateVo.ChangesRequested,
          body: new BodyVo("Please fix."),
          submittedAt: null,
          htmlUrl: null,
          authorAssociation: null,
          user: ClientActorVo.fromPlain({ login: "rev" }),
        },
      ],
      inlineComments: [
        {
          id: new CountVo(20),
          pullRequestReviewId: new CountVo(10),
          inReplyToId: null,
          path: new TextVo("src/a.ts"),
          line: new CountVo(42),
          originalLine: null,
          diffHunk: new TextVo(hunk),
          body: new BodyVo("Check null."),
          authorAssociation: null,
          user: ClientActorVo.fromPlain({ login: "rev" }),
        },
      ],
    };
    const jaFb = logic.formatReviewFeedback(input);
    const enFb = logic.formatReviewFeedback({ ...input, locale: "en" });
    assert.equal(jaFb, logic.formatReviewFeedback({ ...input, locale: "ja" }));
    assert.match(jaFb, /### レビュー全体コメント \(@rev\)/);
    assert.match(enFb, /### Overall Review Comment \(@rev\)/);
    assert.match(enFb, /### File & Line Inline Comments/);
    assert.match(enFb, /#### Comment 1: `src\/a\.ts:42` \(@rev\)/);
    assert.ok(enFb.includes("1".repeat(800)) && !enFb.includes("0"));
  });

  it("localizes revision/merge/conflict hold reasons while keeping boolean decisions identical", () => {
    const mkRev = (id: number, body: string) => ({
      id: new CountVo(id),
      state: PullRequestReviewStateVo.ChangesRequested,
      body: new BodyVo(body),
      submittedAt: null,
      htmlUrl: null,
      authorAssociation: null,
      user: ClientActorVo.fromPlain({ login: "u" }),
    });
    const overInput = {
      prState: ItemStateVo.Open,
      prLabels: [new LabelName("AI")],
      maxReviewIterations: new PositiveIntVo(1),
      reviews: [mkRev(1, "a"), mkRev(2, "b")],
    };
    const overJa = logic.evaluateReviewRevision(overInput);
    const overEn = logic.evaluateReviewRevision({ ...overInput, locale: "en" });
    assert.equal(overJa.shouldRevise, overEn.shouldRevise);
    assert.equal(overEn.escalateToWait, true);
    assert.match(overJa.reason, /自動手直し回数が上限/);
    assert.match(
      overEn.reason,
      /Automatic revision limit \(1\) exceeded \(attempt 2\)/,
    );

    const emptyInput = {
      prState: ItemStateVo.Open,
      prLabels: [new LabelName("AI")],
      reviews: [mkRev(1, "   ")],
      locale: "en" as const,
    };
    assert.match(
      logic.evaluateReviewRevision(emptyInput).reason,
      /no actionable feedback/,
    );

    const rebJa = promoLogic.evaluateMergeConflictAction({
      mergeable: false,
      autoRebaseOnConflict: new FlagVo(false),
    });
    const rebEn = promoLogic.evaluateMergeConflictAction({
      mergeable: false,
      autoRebaseOnConflict: new FlagVo(false),
      locale: "en",
    });
    assert.equal(rebJa.action.getValue(), rebEn.action.getValue());
    assert.match(rebEn.reason.getValue(), /automatic rebase is disabled/);

    const prot = {
      conflictedFiles: [".github/workflows/ci.yml"],
      protectedGlobs: [new TextVo(".github/**")],
      hasAnthropicAuth: true,
    };
    const protJa = promoLogic.canAttemptAiConflictResolution(prot);
    const protEn = promoLogic.canAttemptAiConflictResolution({
      ...prot,
      locale: "en",
    });
    assert.equal(protJa.allowed, protEn.allowed);
    assert.match(protEn.reason, /Conflict in protected path/);

    const noAuthEn = promoLogic.canAttemptAiConflictResolution({
      conflictedFiles: ["src/a.ts"],
      hasAnthropicAuth: false,
      locale: "en",
    });
    assert.equal(noAuthEn.allowed, false);
    assert.match(noAuthEn.reason, /Anthropic authentication is not configured/);

    const promoEn = promoLogic.evaluateReleasePromotion({
      issueNumber: new IssueNumber(1),
      prState: ItemStateVo.Open,
      prLabels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
      locale: "en",
    });
    assert.equal(promoEn.shouldPromote.getValue(), true);
  });
});
