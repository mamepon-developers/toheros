import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildBlankIssueWaitComment,
  canAttemptAiConflictResolution,
  evaluateDiscoveryQuota,
  evaluateImplementationEligibility,
  evaluateMergeConflictAction,
  evaluateParentProjectCompletion,
  evaluateProjectDecompositionEligibility,
  evaluateReleasePromotion,
  evaluateReviewGateVerdict,
  evaluateReviewRevisionEligibility,
  evaluateSpecInitialStatus,
  evaluateSpecWriteEligibility,
  evaluateSpecWriterEligibility,
  extractLinkedIssueNumber,
  formatAllowedRiskCells,
  formatHumanIssueComments,
  formatPullRequestReviewFeedback,
  hasAiLabel,
  hasHumanDecisionRequiredLabel,
  hasProjectDecomposedMarker,
  hasSpecMarker,
  hasUnresolvedConflictMarkers,
  isAiAllowedRiskMatrix,
  isAutomatedSystemComment,
  isBotLogin,
  isIssueBodyEmptyOrCommentsOnly,
  isProjectIssue,
  normalizeDecomposedChildTask,
  type RiskLevel,
  resolveKanbanSyncIntent,
  resolveTerminalStatusKey,
  shouldDeferBlankIssueSpec,
  shouldDeferBlankIssueSpecOnWait,
  stripHtmlComments,
} from "./helpers/di-policy-adapters.ts";

describe("risk-policy state machine rules (Ready -> Release + Wait escalation)", () => {
  it("detects spec marker and extracts linked issue numbers (Refs/Closes/Fixes)", () => {
    assert.equal(hasSpecMarker("<!-- ai-spec-generated -->\n## Spec"), true);
    assert.equal(hasSpecMarker("Plain user body"), false);
    assert.equal(extractLinkedIssueNumber("Summary\nRefs #42\nDone"), 42);
    assert.equal(extractLinkedIssueNumber("Closes #19"), 19);
    assert.equal(extractLinkedIssueNumber("fixes #7"), 7);
    assert.equal(extractLinkedIssueNumber("No linked issue"), null);
  });

  it("Spec stage: stays in backlog normally or escalates to wait when human decision is needed", () => {
    assert.equal(
      evaluateSpecInitialStatus({ needs_human_decision: false }),
      "backlog",
    );
    assert.equal(
      evaluateSpecInitialStatus({ needs_human_decision: true }),
      "backlog",
    );
  });

  it("Gate 1 (Ready): enforces AI label + exact 9-cell Impact x Severity matrix", () => {
    assert.equal(hasAiLabel(["AI", "status:ready"], "AI"), true);
    assert.equal(hasAiLabel(["ai", "status:ready"], "AI"), true);
    assert.equal(hasAiLabel(["status:ready"], "AI"), false);

    const humanOwned = evaluateImplementationEligibility([
      "status:ready",
      "impact:low",
      "severity:low",
    ]);
    assert.equal(humanOwned.eligible, false);
    assert.equal(humanOwned.skipWithoutEscalation, true);
    assert.equal(humanOwned.nextStatusOnReject, null);

    const matrixCases: Array<[RiskLevel, RiskLevel, boolean]> = [
      ["Low", "Low", true],
      ["Low", "Medium", true],
      ["Medium", "Low", true],
      ["Medium", "Medium", false],
      ["High", "Medium", false],
      ["Medium", "High", false],
      ["High", "High", false],
      ["Low", "High", false],
      ["High", "Low", false],
    ];

    for (const [impact, severity, expectedAi] of matrixCases) {
      assert.equal(
        isAiAllowedRiskMatrix(impact, severity),
        expectedAi,
        `isAiAllowedRiskMatrix(${impact}, ${severity}) should be ${expectedAi}`,
      );

      const res = evaluateImplementationEligibility([
        "AI",
        "status:ready",
        `impact:${impact.toLowerCase()}`,
        `severity:${severity.toLowerCase()}`,
      ]);
      assert.equal(
        res.eligible,
        expectedAi,
        `Gate 1 (${impact} x ${severity}) eligible should be ${expectedAi}`,
      );
      assert.equal(res.skipWithoutEscalation, false);
      assert.equal(res.nextStatusOnReject, expectedAi ? null : "wait");
    }
  });

  it("Gate 2 (InReview): allows Low/Low, Low/Medium, Medium/Low and escalates the other 6 combinations or hard violations to wait", () => {
    for (const [impact, severity] of [
      ["Low", "Low"],
      ["Low", "Medium"],
      ["Medium", "Low"],
    ] as const) {
      const ok = evaluateReviewGateVerdict({
        guardrailResult: { passed: true },
        aiJudgeResult: { impact, severity, spec_aligned: true },
      });
      assert.equal(ok.eligible, true);
      assert.equal(ok.nextIssueStatusKey, "inreview");
    }

    for (const [impact, severity] of [
      ["Medium", "Medium"],
      ["High", "Medium"],
      ["Medium", "High"],
      ["High", "High"],
      ["Low", "High"],
      ["High", "Low"],
    ] as const) {
      const escalated = evaluateReviewGateVerdict({
        guardrailResult: { passed: true },
        aiJudgeResult: { impact, severity, spec_aligned: true },
      });
      assert.equal(escalated.eligible, false);
      assert.equal(escalated.nextIssueStatusKey, "wait");
    }

    const blockedByHard = evaluateReviewGateVerdict({
      guardrailResult: { passed: false },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
    });
    assert.equal(blockedByHard.eligible, false);
    assert.equal(blockedByHard.nextIssueStatusKey, "wait");
  });

  it("Gate 3 (Approve -> Release): skips non-AI PRs, promotes AI + eligible PR to Release, or escalates blocked AI PR to wait", () => {
    const humanPr = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: [],
      linkedIssueLabels: ["status:inreview"],
    });
    assert.equal(humanPr.shouldPromote, false);
    assert.equal(humanPr.escalateToWait, false);

    const promoted = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: ["AI", "auto-release:eligible"],
    });
    assert.equal(promoted.shouldPromote, true);
    assert.equal(promoted.escalateToWait, false);

    const blocked = evaluateReleasePromotion({
      prState: "OPEN",
      labelNames: ["auto-release:eligible", "auto-release:blocked"],
      linkedIssueLabels: ["AI"],
    });
    assert.equal(blocked.shouldPromote, false);
    assert.equal(blocked.escalateToWait, true);

    const closed = evaluateReleasePromotion({
      prState: "MERGED",
      labelNames: ["AI", "auto-release:eligible"],
    });
    assert.equal(closed.shouldPromote, false);
    assert.equal(closed.escalateToWait, false);
  });

  it("Loop Quota: throttles backlog discovery when maxOpenAiBacklogIssues is reached", () => {
    assert.equal(
      evaluateDiscoveryQuota({
        loopConfig: { enabled: true, maxOpenAiBacklogIssues: 2 },
        openAiBacklogCount: 1,
      }).shouldDiscover,
      true,
    );
    assert.equal(
      evaluateDiscoveryQuota({
        loopConfig: { enabled: true, maxOpenAiBacklogIssues: 2 },
        openAiBacklogCount: 2,
      }).shouldDiscover,
      false,
    );
  });

  it("Real-time Label -> Kanban Sync: always keeps a single status label, switching to whichever was attached later", () => {
    // 1. Backlog was on Issue (id: 10), Ready attached later (id: 20) — even on AI-tagged Issue!
    const aiReadySwitch = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:ready",
      currentLabels: [
        "AI",
        "status:backlog",
        "status:ready",
        "impact:low",
        "severity:low",
      ],
      issueEvents: [
        { id: 10, event: "labeled", label: { name: "status:backlog" } },
        { id: 20, event: "labeled", label: { name: "status:ready" } },
      ],
    });
    assert.equal(aiReadySwitch.shouldSync, true);
    assert.equal(aiReadySwitch.statusKey, "ready");

    // 2. If AI Implementer already added status:inprogress (id: 21) after status:ready (id: 20),
    //    the later-attached status:inprogress wins and does NOT regress to ready!
    const implementerAdvanced = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:ready",
      currentLabels: [
        "AI",
        "status:ready",
        "status:inprogress",
        "impact:low",
        "severity:low",
      ],
      issueEvents: [
        { id: 20, event: "labeled", label: { name: "status:ready" } },
        { id: 21, event: "labeled", label: { name: "status:inprogress" } },
      ],
    });
    assert.equal(implementerAdvanced.shouldSync, true);
    assert.equal(implementerAdvanced.statusKey, "inprogress");

    // 3. Reverse direction: status:done was attached earlier (id: 30), then status:wait attached later (id: 35)
    //    -> switches to status:wait (later attached always wins regardless of status order!)
    const doneToWait = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "status:wait",
      currentLabels: [
        "status:done",
        "status:wait",
        "impact:low",
        "severity:low",
      ],
      issueEvents: [
        { id: 30, event: "labeled", label: { name: "status:done" } },
        { id: 35, event: "labeled", label: { name: "status:wait" } },
      ],
    });
    assert.equal(doneToWait.shouldSync, true);
    assert.equal(doneToWait.statusKey, "wait");

    // 4. Issue closed -> child sub-issues and parentless task issues finish at `release`, while `Project` issues finish at `done`
    const closedStandalone = resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: ["AI", "status:inreview", "impact:low", "severity:low"],
      hasParent: false,
      subIssueCount: 0,
    });
    assert.equal(closedStandalone.shouldSync, true);
    assert.equal(closedStandalone.statusKey, "release");

    const closedChild = resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: ["AI", "status:release", "impact:low", "severity:low"],
      hasParent: true,
      subIssueCount: 0,
    });
    assert.equal(closedChild.shouldSync, true);
    assert.equal(closedChild.statusKey, "release");

    const closedProjectByLabel = resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: ["AI", "status:taskgroup"],
      hasParent: false,
      subIssueCount: 0,
    });
    assert.equal(closedProjectByLabel.shouldSync, true);
    assert.equal(closedProjectByLabel.statusKey, "done");

    const closedProjectByChildren = resolveKanbanSyncIntent({
      eventAction: "closed",
      currentLabels: [],
      hasParent: false,
      subIssueCount: 3,
    });
    assert.equal(closedProjectByChildren.shouldSync, true);
    assert.equal(closedProjectByChildren.statusKey, "done");

    // 5. Impact downgrade (impact:high at id: 40, impact:low attached later at id: 45) -> switches to Low
    const impactDowngrade = resolveKanbanSyncIntent({
      eventAction: "labeled",
      triggerLabel: "impact:low",
      currentLabels: [
        "status:wait",
        "impact:high",
        "impact:low",
        "severity:low",
      ],
      issueEvents: [
        { id: 40, event: "labeled", label: { name: "impact:high" } },
        { id: 45, event: "labeled", label: { name: "impact:low" } },
      ],
    });
    assert.equal(impactDowngrade.shouldSync, true);
    assert.equal(impactDowngrade.statusKey, "wait");
    assert.equal(impactDowngrade.impact, "Low");
  });

  it("Review Revision Loop (Request changes -> InProgress -> InReview | Wait): formats feedback, enforces maxReviewIterations, and ignores bots", () => {
    assert.equal(isBotLogin("example-toheros[bot]", "Bot"), true);
    assert.equal(isBotLogin("example-toheros[bot]", "User"), true);
    assert.equal(isBotLogin("human-reviewer", "User"), false);

    // 1. Round 1 with both summary body and inline file/line comment -> shouldRevise: true
    const round1Reviews = [
      {
        id: 101,
        state: "CHANGES_REQUESTED",
        body: "異常系入力時のテストケースも追加してください。",
        user: { login: "human-reviewer", type: "User" },
      },
    ];
    const round1Inline = [
      {
        id: 501,
        pull_request_review_id: 101,
        path: "src/utils/formatter.ts",
        line: 42,
        diff_hunk: "@@ -40,3 +40,5 @@\n+  return String(val);",
        body: "null や undefined の場合は空文字を返すようにしてください。",
        user: { login: "human-reviewer", type: "User" },
      },
    ];

    const formatted = formatPullRequestReviewFeedback({
      reviews: round1Reviews,
      inlineComments: round1Inline,
      targetReviewId: 101,
    });
    assert.ok(formatted.includes("### レビュー全体コメント (@human-reviewer)"));
    assert.ok(formatted.includes("src/utils/formatter.ts:42"));
    assert.ok(formatted.includes("null や undefined の場合は空文字"));

    const round1Decision = evaluateReviewRevisionEligibility({
      prState: "open",
      prLabels: ["AI"],
      reviews: round1Reviews,
      inlineComments: round1Inline,
      targetReviewId: 101,
      maxReviewIterations: 3,
    });
    assert.equal(round1Decision.shouldRevise, true);
    assert.equal(round1Decision.escalateToWait, false);
    assert.equal(round1Decision.iteration, 1);

    // 2. Round 3 (at limit = 3) with inline-only comment (empty summary body) -> still allowed
    const round3Reviews = [
      ...round1Reviews,
      {
        id: 102,
        state: "CHANGES_REQUESTED",
        body: "もう1点修正お願いします。",
        user: { login: "human-reviewer", type: "User" },
      },
      {
        id: 103,
        state: "CHANGES_REQUESTED",
        body: "",
        user: { login: "human-reviewer", type: "User" },
      },
    ];
    const round3Inline = [
      {
        id: 503,
        pull_request_review_id: 103,
        path: "tests/formatter.test.ts",
        line: 18,
        body: "アサーション名を分かりやすく修正してください。",
        user: { login: "human-reviewer", type: "User" },
      },
    ];
    const round3Decision = evaluateReviewRevisionEligibility({
      prState: "open",
      prLabels: ["AI"],
      reviews: round3Reviews,
      inlineComments: round3Inline,
      targetReviewId: 103,
      maxReviewIterations: 3,
    });
    assert.equal(round3Decision.shouldRevise, true);
    assert.equal(round3Decision.iteration, 3);

    // 3. Round 4 (> maxReviewIterations: 3) -> escalates to Wait
    const round4Reviews = [
      ...round3Reviews,
      {
        id: 104,
        state: "CHANGES_REQUESTED",
        body: "設計方針から見直したいです。",
        user: { login: "human-reviewer", type: "User" },
      },
    ];
    const round4Decision = evaluateReviewRevisionEligibility({
      prState: "open",
      prLabels: ["AI"],
      reviews: round4Reviews,
      inlineComments: [],
      targetReviewId: 104,
      maxReviewIterations: 3,
    });
    assert.equal(round4Decision.shouldRevise, false);
    assert.equal(round4Decision.escalateToWait, true);
    assert.equal(round4Decision.iteration, 4);

    // 4. Bot-submitted review -> ignored without escalation
    const botDecision = evaluateReviewRevisionEligibility({
      prState: "open",
      prLabels: ["AI"],
      reviews: [
        {
          id: 201,
          state: "CHANGES_REQUESTED",
          body: "Automated check",
          user: { login: "example-toheros[bot]", type: "Bot" },
        },
      ],
      targetReviewId: 201,
      maxReviewIterations: 3,
    });
    assert.equal(botDecision.shouldRevise, false);
    assert.equal(botDecision.escalateToWait, false);

    // 5. Empty feedback (no summary body and no inline comments) -> escalates to Wait
    const emptyFeedbackDecision = evaluateReviewRevisionEligibility({
      prState: "open",
      prLabels: ["AI"],
      reviews: [
        {
          id: 301,
          state: "CHANGES_REQUESTED",
          body: "   ",
          user: { login: "human-reviewer", type: "User" },
        },
      ],
      inlineComments: [],
      targetReviewId: 301,
      maxReviewIterations: 3,
    });
    assert.equal(emptyFeedbackDecision.shouldRevise, false);
    assert.equal(emptyFeedbackDecision.escalateToWait, true);

    // 6. Non-AI PR -> skipped cleanly without escalation
    const nonAiDecision = evaluateReviewRevisionEligibility({
      prState: "open",
      prLabels: [],
      linkedIssueLabels: ["status:inreview"],
      reviews: round1Reviews,
      inlineComments: round1Inline,
      targetReviewId: 101,
      maxReviewIterations: 3,
    });
    assert.equal(nonAiDecision.shouldRevise, false);
    assert.equal(nonAiDecision.escalateToWait, false);
  });

  it("Review Revision Loop honors product-configured maxReviewIterations and normalizes invalid values", () => {
    const makeReviews = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: 900 + i,
        state: "CHANGES_REQUESTED",
        body: `修正依頼 ${i + 1}`,
        user: { login: "human-reviewer", type: "User" },
      }));
    const decide = (count: number, maxReviewIterations: any) =>
      evaluateReviewRevisionEligibility({
        prState: "open",
        prLabels: ["AI"],
        reviews: makeReviews(count),
        inlineComments: [],
        targetReviewId: 900 + count - 1,
        maxReviewIterations,
      });

    // maxReviewIterations: 5 -> round 5 allowed
    const round5 = decide(5, 5);
    assert.equal(round5.shouldRevise, true);
    assert.equal(round5.iteration, 5);
    assert.equal(round5.maxIterations, 5);

    // maxReviewIterations: 5 -> round 6 escalates to Wait
    const round6 = decide(6, 5);
    assert.equal(round6.shouldRevise, false);
    assert.equal(round6.escalateToWait, true);
    assert.ok(round6.reason.includes("上限（5回）"));

    // maxReviewIterations: 1 -> round 1 allowed, round 2 escalates
    assert.equal(decide(1, 1).shouldRevise, true);
    const limitOneRound2 = decide(2, 1);
    assert.equal(limitOneRound2.shouldRevise, false);
    assert.equal(limitOneRound2.escalateToWait, true);

    // Invalid value -> falls back to 3 (not NaN, limit still enforced)
    const invalidRound3 = decide(3, "abc");
    assert.equal(invalidRound3.maxIterations, 3);
    assert.equal(invalidRound3.shouldRevise, true);
    const invalidRound4 = decide(4, "abc");
    assert.ok(!Number.isNaN(invalidRound4.maxIterations));
    assert.equal(invalidRound4.maxIterations, 3);
    assert.equal(invalidRound4.shouldRevise, false);
    assert.equal(invalidRound4.escalateToWait, true);
  });

  it("Product-configurable 3x3 riskMatrix & Gate 1 / Gate 2 toggles customize AI boundaries cleanly", () => {
    // Default formatting
    assert.equal(
      formatAllowedRiskCells(),
      "`Low × Low`・`Low × Medium`・`Medium × Low`",
    );

    // 1. Custom riskMatrix allowing Medium x Medium and High x Low, while blocking Low x Medium
    const customMatrix = {
      Low: { Medium: false },
      Medium: { Medium: true },
      High: { Low: true },
    };
    assert.equal(isAiAllowedRiskMatrix("Medium", "Medium", customMatrix), true);
    assert.equal(isAiAllowedRiskMatrix("High", "Low", customMatrix), true);
    assert.equal(isAiAllowedRiskMatrix("Low", "Medium", customMatrix), false);
    assert.equal(
      formatAllowedRiskCells(customMatrix),
      "`Low × Low`・`Medium × Low`・`Medium × Medium`・`High × Low`",
    );

    const customGate1Ok = evaluateImplementationEligibility(
      ["AI", "status:ready", "impact:medium", "severity:medium"],
      "AI",
      { riskMatrix: customMatrix },
    );
    assert.equal(customGate1Ok.eligible, true);

    const customGate1Blocked = evaluateImplementationEligibility(
      ["AI", "status:ready", "impact:low", "severity:medium"],
      "AI",
      { riskMatrix: customMatrix },
    );
    assert.equal(customGate1Blocked.eligible, false);
    assert.equal(customGate1Blocked.nextStatusOnReject, "wait");

    // 2. Gate 1 toggles: requireRiskLabels=false or gate1.enabled=false
    const unlabeledAllowed = evaluateImplementationEligibility(
      ["AI", "status:ready"],
      "AI",
      { gate1: { requireRiskLabels: false } },
    );
    assert.equal(unlabeledAllowed.eligible, true);

    const gate1Disabled = evaluateImplementationEligibility(
      ["AI", "status:ready", "impact:high", "severity:high"],
      "AI",
      { gate1: { enabled: false } },
    );
    assert.equal(gate1Disabled.eligible, true);

    // Non-AI tasks are STILL skipped even when gate1.enabled=false
    const humanTaskGate1Disabled = evaluateImplementationEligibility(
      ["status:ready", "impact:low", "severity:low"],
      "AI",
      { gate1: { enabled: false } },
    );
    assert.equal(humanTaskGate1Disabled.eligible, false);
    assert.equal(humanTaskGate1Disabled.skipWithoutEscalation, true);

    // 3. Gate 2 toggles: custom riskMatrix, checkRiskMatrix=false, checkSpecAlignment=false, enabled=false
    const customGate2Ok = evaluateReviewGateVerdict({
      guardrailResult: { passed: true },
      aiJudgeResult: {
        impact: "Medium",
        severity: "Medium",
        spec_aligned: true,
      },
      riskMatrix: customMatrix,
    });
    assert.equal(customGate2Ok.eligible, true);

    const skipRiskRecheck = evaluateReviewGateVerdict({
      guardrailResult: { passed: true },
      aiJudgeResult: { impact: "High", severity: "High", spec_aligned: true },
      gate2: { checkRiskMatrix: false },
    });
    assert.equal(skipRiskRecheck.eligible, true);

    const skipSpecAlignment = evaluateReviewGateVerdict({
      guardrailResult: { passed: true },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: false },
      gate2: { checkSpecAlignment: false },
    });
    assert.equal(skipSpecAlignment.eligible, true);

    const gate2Disabled = evaluateReviewGateVerdict({
      guardrailResult: { passed: false },
      aiJudgeResult: { impact: "High", severity: "High", spec_aligned: false },
      gate2: { enabled: false },
    });
    assert.equal(gate2Disabled.eligible, true);
    assert.equal(gate2Disabled.nextIssueStatusKey, "inreview");
  });

  it("Parallel PR Merge Conflict Policy: selects direct merge, auto-rebase, AI conflict safety, or explicit Wait escalation", () => {
    // 1. Clean PR -> merge_direct
    assert.equal(
      evaluateMergeConflictAction({
        mergeable: true,
        mergeableState: "clean",
        autoRebaseOnConflict: true,
      }).action,
      "merge_direct",
    );

    // 2. Dirty / Behind PR with autoRebaseOnConflict=true -> rebase_and_merge
    assert.equal(
      evaluateMergeConflictAction({
        mergeable: false,
        mergeableState: "dirty",
        autoRebaseOnConflict: true,
      }).action,
      "rebase_and_merge",
    );
    assert.equal(
      evaluateMergeConflictAction({
        mergeable: true,
        mergeableState: "behind",
        autoRebaseOnConflict: true,
      }).action,
      "rebase_and_merge",
    );

    // 3. Dirty / Behind PR with autoRebaseOnConflict=false -> escalate_wait
    const disabledWait = evaluateMergeConflictAction({
      mergeable: false,
      mergeableState: "dirty",
      autoRebaseOnConflict: false,
    });
    assert.equal(disabledWait.action, "escalate_wait");
    assert.ok(disabledWait.reason.includes("Wait"));

    // 4. AI conflict resolution guardrails: blocks protected paths or missing Anthropic auth
    const safeConflict = canAttemptAiConflictResolution({
      conflictedFiles: ["src/utils/formatter.test.ts"],
      protectedGlobs: [".github/**", "package.json"],
      hasAnthropicAuth: true,
    });
    assert.equal(safeConflict.allowed, true);

    const protectedConflict = canAttemptAiConflictResolution({
      conflictedFiles: ["src/utils/formatter.ts", "package.json"],
      protectedGlobs: [".github/**", "package.json"],
      hasAnthropicAuth: true,
    });
    assert.equal(protectedConflict.allowed, false);
    assert.ok(protectedConflict.reason.includes("package.json"));

    const noAuthConflict = canAttemptAiConflictResolution({
      conflictedFiles: ["src/utils/formatter.test.ts"],
      protectedGlobs: [".github/**"],
      hasAnthropicAuth: false,
    });
    assert.equal(noAuthConflict.allowed, false);

    // 5. Leftover Git conflict marker detection
    assert.equal(
      hasUnresolvedConflictMarkers(
        "const a = 1;\n<<<<<<< HEAD\nconst b = 2;\n=======\nconst b = 3;\n>>>>>>> branch\n",
      ),
      true,
    );
    assert.equal(
      hasUnresolvedConflictMarkers(
        'const divider = "=== section ===";\nconst arrow = "a => b";\n',
      ),
      false,
    );
  });

  it("Human Issue Comments Context: filters out bots & system banners, preserves chronological human instructions, and truncates oldest first", () => {
    assert.equal(formatHumanIssueComments([]), "(補足コメントなし)");
    assert.equal(
      isAutomatedSystemComment(
        "⏸️ **人間の対応・判断が必要です（Status: `Wait` へ移動）**: ...",
      ),
      true,
    );
    assert.equal(
      isAutomatedSystemComment(
        "✅ **AI Review Gate: Auto-Release Eligible (`Impact: Low` / `Severity: Low`)**",
      ),
      true,
    );
    assert.equal(
      isAutomatedSystemComment("オプションBの方針で実装を進めてください。"),
      false,
    );

    const mixedComments = [
      {
        id: 1,
        body: "初期補足: エラー時は例外ではなく null を返してください。",
        created_at: "2026-12-04T01:00:00Z",
        user: { login: "architect-user", type: "User" },
      },
      {
        id: 2,
        body: "⏸️ **人間の対応・判断が必要です（Status: `Wait` へ移動）**: 空文字の扱いを教えてください。",
        created_at: "2026-12-04T01:05:00Z",
        user: { login: "example-toheros[bot]", type: "Bot" },
      },
      {
        id: 3,
        body: "✅ **AI Review Gate: Auto-Release Eligible** (posted via PAT account)",
        created_at: "2026-12-04T01:06:00Z",
        user: { login: "machine-pat-user", type: "User" },
      },
      {
        id: 4,
        body: "回答: 空文字や空白のみの文字列も null として扱う仕様でお願いします。",
        created_at: "2026-12-04T01:10:00Z",
        user: { login: "architect-user", type: "User" },
      },
    ];

    const formatted = formatHumanIssueComments(mixedComments);
    assert.ok(formatted.includes("### コメント 1: @architect-user"));
    assert.ok(formatted.includes("エラー時は例外ではなく null"));
    assert.ok(formatted.includes("### コメント 2: @architect-user"));
    assert.ok(formatted.includes("空文字や空白のみの文字列も null"));
    assert.equal(formatted.includes("example-toheros[bot]"), false);
    assert.equal(formatted.includes("AI Review Gate"), false);

    // Truncation keeps the NEWEST human comment intact when maxTotalChars is tight
    const tight = formatHumanIssueComments(mixedComments, 120);
    assert.ok(
      tight.includes("古いコメント 1 件は文字数上限のため省略されました"),
    );
    assert.ok(tight.includes("空文字や空白のみの文字列も null"));
    assert.equal(tight.includes("初期補足"), false);
  });

  it("Project Kanban status, Parent auto-Done when all sub-issues reach Release, and AI Project decomposition guardrails", () => {
    // 1. Project classification & terminal status key
    assert.equal(
      isProjectIssue({
        currentLabels: ["status:taskgroup"],
        hasParent: false,
        subIssueCount: 0,
      }),
      true,
    );
    assert.equal(
      isProjectIssue({
        currentLabels: ["status:backlog"],
        hasParent: false,
        subIssueCount: 2,
      }),
      true,
    );
    assert.equal(
      isProjectIssue({
        currentLabels: ["status:backlog"],
        hasParent: true,
        subIssueCount: 0,
      }),
      false,
    );
    assert.equal(
      resolveTerminalStatusKey({
        currentLabels: ["status:ready"],
        hasParent: false,
        subIssueCount: 0,
      }),
      "release",
    );
    assert.equal(
      resolveTerminalStatusKey({
        currentLabels: ["status:taskgroup"],
        hasParent: false,
        subIssueCount: 2,
      }),
      "done",
    );

    // 2. Parent Project auto-Done completion when ALL sub-issues reach Release
    const partialChildren = evaluateParentProjectCompletion({
      parentState: "OPEN",
      parentLabels: ["AI", "status:taskgroup"],
      subIssues: [
        { number: 101, state: "CLOSED", labels: ["AI", "status:release"] },
        { number: 102, state: "OPEN", labels: ["AI", "status:inreview"] },
      ],
    });
    assert.equal(partialChildren.shouldComplete, false);
    assert.ok(partialChildren.reason.includes("#102"));

    const emptyChildren = evaluateParentProjectCompletion({
      parentState: "OPEN",
      parentLabels: ["AI", "status:taskgroup"],
      subIssues: [],
    });
    assert.equal(emptyChildren.shouldComplete, false);

    const allReleased = evaluateParentProjectCompletion({
      parentState: "OPEN",
      parentLabels: ["AI", "status:taskgroup"],
      subIssues: [
        { number: 101, state: "CLOSED", labels: ["AI", "status:release"] },
        { number: 102, state: "CLOSED", labels: ["AI", "status:release"] },
      ],
    });
    assert.equal(allReleased.shouldComplete, true);

    const alreadyDone = evaluateParentProjectCompletion({
      parentState: "CLOSED",
      parentLabels: ["AI", "status:done"],
      subIssues: [
        { number: 101, state: "CLOSED", labels: ["AI", "status:release"] },
      ],
    });
    assert.equal(alreadyDone.shouldComplete, false);

    // 3. Project + AI decomposition eligibility & idempotency
    assert.equal(
      hasProjectDecomposedMarker(
        "Summary\n<!-- ai-project-decomposed -->\nList",
      ),
      true,
    );
    assert.equal(
      evaluateProjectDecompositionEligibility({
        issueState: "OPEN",
        issueBody: "Build multi-step feature",
        currentLabels: ["status:taskgroup", "AI"],
        hasParent: false,
        existingSubIssueCount: 0,
      }).eligible,
      true,
    );
    assert.equal(
      evaluateProjectDecompositionEligibility({
        issueState: "OPEN",
        issueBody: "Without AI label",
        currentLabels: ["status:taskgroup"],
        hasParent: false,
        existingSubIssueCount: 0,
      }).eligible,
      false,
    );
    assert.equal(
      evaluateProjectDecompositionEligibility({
        issueState: "OPEN",
        issueBody: "Already has sub-issues",
        currentLabels: ["status:taskgroup", "AI"],
        hasParent: false,
        existingSubIssueCount: 2,
      }).eligible,
      false,
    );
    assert.equal(
      evaluateProjectDecompositionEligibility({
        issueState: "OPEN",
        issueBody: "Child issue itself",
        currentLabels: ["status:taskgroup", "AI"],
        hasParent: true,
        existingSubIssueCount: 0,
      }).eligible,
      false,
    );

    // 4. Child task guardrail normalization (only riskMatrix-compliant tasks get AI + backlog)
    const safeChild = normalizeDecomposedChildTask({
      title: "feat: add pure helper",
      ai_eligible: true,
      impact: "Low",
      severity: "Medium",
    });
    assert.equal(safeChild.aiEligible, true);
    assert.equal(safeChild.initialStatusKey, "backlog");

    const riskyChild = normalizeDecomposedChildTask({
      title: "feat: migrate auth schema",
      ai_eligible: true,
      impact: "High",
      severity: "Low",
    });
    assert.equal(riskyChild.aiEligible, false);
    assert.equal(riskyChild.initialStatusKey, "backlog");

    const explicitHumanChild = normalizeDecomposedChildTask({
      title: "chore: update workflow permissions",
      ai_eligible: false,
      impact: "Low",
      severity: "Low",
    });
    assert.equal(explicitHumanChild.aiEligible, false);
    assert.equal(explicitHumanChild.initialStatusKey, "backlog");

    // 5. Spec Writer eligibility on labeled vs opened (no spec generation or board sync on opened)
    const openedProjectParentSpec = evaluateSpecWriterEligibility({
      issueBody: "Parent requirements",
      currentLabels: ["AI", "status:taskgroup"],
      hasParent: false,
      subIssueCount: 0,
    });
    assert.equal(openedProjectParentSpec.eligible, false);
    assert.equal(openedProjectParentSpec.syncProjectBoard, false);

    const emptyChildSubIssueSpec = evaluateSpecWriteEligibility({
      eventAction: "labeled",
      issueState: "open",
      issueBody: "",
      currentLabels: ["AI"],
      hasParent: true,
      subIssueCount: 0,
    });
    assert.equal(emptyChildSubIssueSpec.eligible, false);

    const standaloneTitleOnlySpec = evaluateSpecWriteEligibility({
      eventAction: "labeled",
      issueState: "open",
      issueBody: "",
      currentLabels: ["AI"],
      hasParent: false,
      subIssueCount: 0,
    });
    assert.equal(standaloneTitleOnlySpec.eligible, true);

    const manualPreSpecIssue = evaluateSpecWriteEligibility({
      eventAction: "labeled",
      issueState: "open",
      issueBody: "<!-- ai-spec-generated -->\n## 1. 概要",
      currentLabels: ["AI"],
      hasParent: false,
      subIssueCount: 0,
    });
    assert.equal(manualPreSpecIssue.eligible, false);
  });
});

describe("write-spec blank Issue Wait handling (keep body, comment instead)", () => {
  it("detects blank Issue bodies (null / empty / whitespace / HTML comments only)", () => {
    assert.equal(isIssueBodyEmptyOrCommentsOnly(null), true);
    assert.equal(isIssueBodyEmptyOrCommentsOnly(undefined), true);
    assert.equal(isIssueBodyEmptyOrCommentsOnly(""), true);
    assert.equal(isIssueBodyEmptyOrCommentsOnly("  \n\t\n "), true);
    assert.equal(
      isIssueBodyEmptyOrCommentsOnly(
        "<!-- template hint -->\n\n<!--\nmulti\n-->",
      ),
      true,
    );
    assert.equal(
      isIssueBodyEmptyOrCommentsOnly("<!-- hint -->\nログイン画面を直す"),
      false,
    );
    assert.equal(isIssueBodyEmptyOrCommentsOnly("初期メモ"), false);
    assert.equal(stripHtmlComments("a<!-- x -->b").trim(), "ab");
    assert.equal(stripHtmlComments(null), "");
  });

  it("defers spec body update only for blank Issues escalated to Wait", () => {
    for (const issueBody of [null, "", "   \n", "<!-- only comment -->"]) {
      assert.equal(
        shouldDeferBlankIssueSpecOnWait({ targetStatusKey: "wait", issueBody }),
        true,
      );
    }
    assert.equal(
      shouldDeferBlankIssueSpecOnWait({
        targetStatusKey: "backlog",
        issueBody: "",
      }),
      false,
    );
    assert.equal(
      shouldDeferBlankIssueSpecOnWait({
        targetStatusKey: "backlog",
        issueBody: null,
      }),
      false,
    );
    assert.equal(
      shouldDeferBlankIssueSpecOnWait({
        targetStatusKey: "wait",
        issueBody: "作成者の初期メモ: 設定画面を追加したい",
      }),
      false,
    );
  });

  it("builds a caution comment recognized as an automated system comment", () => {
    const withReason = buildBlankIssueWaitComment({
      decisionReason: "認証方式（OAuth / パスワード）の選択が必要です。",
      aiLabel: "AI",
      impact: "Low",
      severity: "Medium",
    });
    assert.ok(withReason.startsWith("⚠️ **"));
    assert.match(
      withReason,
      /認証方式（OAuth \/ パスワード）の選択が必要です。/,
    );
    assert.match(withReason, /Impact: \*\*Low\*\*/);
    assert.match(withReason, /Severity: \*\*Medium\*\*/);
    assert.match(withReason, /`AI` と `status:ready`/);
    assert.doesNotMatch(withReason, /ai-spec-generated/);
    assert.equal(isAutomatedSystemComment(withReason), true);

    const fallback = buildBlankIssueWaitComment({
      decisionReason: "   ",
      aiLabel: "AI",
      impact: "Medium",
      severity: "Medium",
    });
    assert.ok(fallback.startsWith("⚠️ **"));
    assert.match(fallback, /Issue 本文が未記載のため/);
    assert.equal(isAutomatedSystemComment(fallback), true);

    assert.equal(
      formatHumanIssueComments([
        { id: 1, body: withReason, user: { login: "pat-user", type: "User" } },
        { id: 2, body: fallback, user: { login: "pat-user", type: "User" } },
      ]),
      "(補足コメントなし)",
    );
  });
});

describe("Backlog Issues are never escalated to Wait (Ready onward only)", () => {
  it("evaluateSpecInitialStatus returns backlog regardless of needs_human_decision", () => {
    assert.equal(
      evaluateSpecInitialStatus({ needs_human_decision: true }),
      "backlog",
    );
    assert.equal(
      evaluateSpecInitialStatus({ needs_human_decision: false }),
      "backlog",
    );
    assert.equal(evaluateSpecInitialStatus({}), "backlog");
  });

  it("shouldDeferBlankIssueSpec defers only blank Issues that need a human decision", () => {
    for (const issueBody of [null, "", "   \n", "<!-- only comment -->"]) {
      assert.equal(
        shouldDeferBlankIssueSpec({ needsHumanDecision: true, issueBody }),
        true,
      );
      assert.equal(
        shouldDeferBlankIssueSpec({ needsHumanDecision: false, issueBody }),
        false,
      );
    }
    assert.equal(
      shouldDeferBlankIssueSpec({
        needsHumanDecision: true,
        issueBody: "作成者の初期メモ: 設定画面を追加したい",
      }),
      false,
    );
    assert.equal(
      shouldDeferBlankIssueSpec({
        needsHumanDecision: undefined,
        issueBody: "",
      }),
      false,
    );
  });

  it("buildBlankIssueWaitComment keeps the Issue in Backlog instead of moving to Wait", () => {
    const comment = buildBlankIssueWaitComment({
      decisionReason: "認証方式の選択が必要です。",
      aiLabel: "AI",
      impact: "Low",
      severity: "Low",
    });
    assert.ok(comment.startsWith("⚠️ **"));
    assert.match(comment, /Backlog/);
    assert.match(comment, /human-decision-required/);
    assert.doesNotMatch(
      comment,
      /`Wait`\*\* に移動しました|`Wait` に移動しました/,
    );
    assert.equal(isAutomatedSystemComment(comment), true);
  });

  it("normalizeDecomposedChildTask keeps human-owned child tasks in Backlog", () => {
    const risky = normalizeDecomposedChildTask({
      title: "x",
      ai_eligible: true,
      impact: "High",
      severity: "Low",
    });
    assert.equal(risky.aiEligible, false);
    assert.equal(risky.initialStatusKey, "backlog");
    const human = normalizeDecomposedChildTask({
      title: "y",
      ai_eligible: false,
      impact: "Low",
      severity: "Low",
    });
    assert.equal(human.aiEligible, false);
    assert.equal(human.initialStatusKey, "backlog");
  });

  it("Gate 1 escalates to Wait when human-decision-required remains at Ready", () => {
    const labels = [
      "AI",
      "status:ready",
      "impact:low",
      "severity:low",
      "human-decision-required",
    ];
    const decision = evaluateImplementationEligibility(labels, "AI");
    assert.equal(decision.eligible, false);
    assert.equal(decision.skipWithoutEscalation, false);
    assert.equal(decision.nextStatusOnReject, "wait");
    assert.match(decision.reason, /human-decision-required/);

    const disabled = evaluateImplementationEligibility(labels, "AI", {
      gate1: { enabled: false },
    });
    assert.equal(disabled.eligible, false);
    assert.equal(disabled.skipWithoutEscalation, false);
    assert.equal(disabled.nextStatusOnReject, "wait");

    const noAi = evaluateImplementationEligibility(
      ["status:ready", "impact:low", "severity:low", "human-decision-required"],
      "AI",
    );
    assert.equal(noAi.eligible, false);
    assert.equal(noAi.skipWithoutEscalation, true);
    assert.equal(noAi.nextStatusOnReject, null);

    const resolved = evaluateImplementationEligibility(
      ["AI", "status:ready", "impact:low", "severity:low"],
      "AI",
    );
    assert.equal(resolved.eligible, true);
  });

  it("hasHumanDecisionRequiredLabel matches case-insensitively and ignores surrounding whitespace", () => {
    assert.equal(
      hasHumanDecisionRequiredLabel(["AI", "human-decision-required"]),
      true,
    );
    assert.equal(
      hasHumanDecisionRequiredLabel([" Human-Decision-Required "]),
      true,
    );
    assert.equal(hasHumanDecisionRequiredLabel(["AI", "status:ready"]), false);
    assert.equal(hasHumanDecisionRequiredLabel([]), false);

    const decision = evaluateImplementationEligibility(
      [
        "AI",
        "status:ready",
        "impact:low",
        "severity:low",
        "Human-Decision-Required",
      ],
      "AI",
    );
    assert.equal(decision.eligible, false);
    assert.equal(decision.nextStatusOnReject, "wait");

    const spec = evaluateSpecWriteEligibility({
      eventAction: "labeled",
      issueState: "open",
      issueBody: "",
      currentLabels: ["AI", "status:backlog", "HUMAN-DECISION-REQUIRED"],
    });
    assert.equal(spec.eligible, false);
  });

  it("labeled spec write is skipped for blank Backlog Issues carrying human-decision-required (no re-run loop)", () => {
    const base = { eventAction: "labeled", issueState: "open", issueBody: "" };
    const flagged = evaluateSpecWriteEligibility({
      ...base,
      currentLabels: ["AI", "status:backlog", "human-decision-required"],
    });
    assert.equal(flagged.eligible, false);
    assert.match(flagged.reason, /human-decision-required/);
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI", "status:backlog"],
      }).eligible,
      true,
    );
  });
});

describe("evaluateSpecWriteEligibility (opened / labeled spec generation)", () => {
  const base = {
    eventAction: "labeled",
    issueState: "open",
    issueBody: "",
    currentLabels: ["AI", "status:backlog"],
  };

  it("stripHtmlComments removes single-line, multi-line and multiple comments", () => {
    assert.equal(
      stripHtmlComments("<!-- a -->x<!--\nb\nc\n-->y<!-- d -->"),
      "xy",
    );
    assert.equal(stripHtmlComments(undefined), "");
    assert.equal(
      isIssueBodyEmptyOrCommentsOnly("<!-- ai-spec-generated -->\n## 1. 概要"),
      false,
    );
  });

  it("labeled: eligible for open AI Backlog Issue with blank / comments-only body", () => {
    for (const issueBody of [
      null,
      "",
      "  \n",
      "<!-- hint -->\n<!--\nmulti\n-->",
    ]) {
      const r = evaluateSpecWriteEligibility({ ...base, issueBody });
      assert.equal(r.eligible, true);
      assert.equal(r.effectiveStatusKey, "backlog");
      assert.ok(r.reason.length > 0);
    }
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        eventAction: "LABELED",
        currentLabels: ["ai", "status:backlog"],
      }).eligible,
      true,
    );
  });

  it("labeled: allows blank AI Issue when status:* label is unset (Projects v2 Backlog) or status:backlog", () => {
    const noStatusLabel = evaluateSpecWriteEligibility({
      ...base,
      currentLabels: ["AI"],
    });
    assert.equal(noStatusLabel.eligible, true);
    assert.equal(noStatusLabel.effectiveStatusKey, "");

    const discovered = evaluateSpecWriteEligibility({
      ...base,
      currentLabels: ["AI", "ai-discovered"],
    });
    assert.equal(discovered.eligible, true);
    assert.equal(discovered.effectiveStatusKey, "");
  });

  it("labeled: ineligible for human body, missing AI label, non-backlog, closed, Project, or marker", () => {
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        issueBody: "ログイン画面を直したい",
      }).eligible,
      false,
    );
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["status:backlog"],
      }).eligible,
      false,
    );
    for (const status of ["ready", "wait", "inprogress"]) {
      const r = evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI", `status:${status}`],
      });
      assert.equal(r.eligible, false, status);
      assert.equal(r.effectiveStatusKey, status);
    }
    assert.equal(
      evaluateSpecWriteEligibility({ ...base, issueState: "closed" }).eligible,
      false,
    );
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI", "status:taskgroup"],
      }).eligible,
      false,
    );
    assert.equal(
      evaluateSpecWriteEligibility({ ...base, subIssueCount: 2 }).eligible,
      false,
    );
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        issueBody: "<!-- ai-spec-generated -->",
      }).eligible,
      false,
    );
  });

  it("labeled: uses the latest status:* label from Issue events", () => {
    const r = evaluateSpecWriteEligibility({
      ...base,
      currentLabels: ["AI", "status:backlog", "status:ready"],
      issueEvents: [
        { id: 1, event: "labeled", label: { name: "status:backlog" } },
        { id: 2, event: "labeled", label: { name: "status:ready" } },
      ],
    });
    assert.equal(r.eligible, false);
    assert.equal(r.effectiveStatusKey, "ready");
  });

  it("opened and non-labeled actions: always ineligible without spec generation", () => {
    for (const eventAction of ["opened", "OPENED", "", "edited"]) {
      const res = evaluateSpecWriteEligibility({
        eventAction,
        issueState: "open",
        issueBody: "",
        currentLabels: ["AI"],
      });
      assert.equal(res.eligible, false, `action=${eventAction}`);
      assert.equal(res.effectiveStatusKey, "");
    }
    assert.equal(
      evaluateSpecWriteEligibility({
        eventAction: "opened",
        issueState: "open",
        issueBody: "",
        currentLabels: ["AI", "status:backlog"],
      }).eligible,
      false,
    );
    assert.equal(
      evaluateSpecWriteEligibility({
        eventAction: "opened",
        issueState: "open",
        currentLabels: ["status:taskgroup"],
      }).eligible,
      false,
    );
  });

  it("Cross-Repo 親を持つ子 Repo 側の Project Issue は単体 Issue と誤認せず除外し、空本文の単体子 Issue のみ対象とする (#1115)", () => {
    // 別リポジトリ親を持つ子 Project（status:project / status:done / subIssueCount > 0）はいずれも不適格
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI", "status:taskgroup"],
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 0,
      }).eligible,
      false,
    );
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI", "status:backlog"],
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 2,
      }).eligible,
      false,
    );
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI"],
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 1,
      }).eligible,
      false,
    );
    // 別リポジトリ親を持つ空本文の単体 Backlog Issue は適格、同一リポジトリ親の Sub-issue は不適格
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI", "status:backlog"],
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 0,
      }).eligible,
      true,
    );
    assert.equal(
      evaluateSpecWriteEligibility({
        ...base,
        currentLabels: ["AI", "status:backlog"],
        hasParent: true,
        parentInDifferentRepository: false,
        subIssueCount: 0,
      }).eligible,
      false,
    );
    // クローズ同期でも別リポジトリ親を持つ子 Project は Done、単体子 Issue は Release になる
    assert.equal(
      resolveKanbanSyncIntent({
        eventAction: "closed",
        currentLabels: ["AI", "status:taskgroup"],
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 0,
      }).statusKey,
      "done",
    );
    assert.equal(
      resolveKanbanSyncIntent({
        eventAction: "closed",
        currentLabels: ["AI", "status:inreview"],
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 2,
      }).statusKey,
      "done",
    );
    assert.equal(
      resolveKanbanSyncIntent({
        eventAction: "closed",
        currentLabels: ["AI", "status:inreview"],
        hasParent: true,
        parentInDifferentRepository: true,
        subIssueCount: 0,
      }).statusKey,
      "release",
    );
  });
});
