import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AI_PROJECT_BRANCH_PREFIX } from "../core/entities/constants/index.ts";
import {
  buildIssueBranchName,
  buildProjectBaseBranchName,
  evaluateProjectIntegrationAction,
  formatProjectBranchNote,
  formatPullRequestBaseBranchNote,
  renderMarkdownTemplate,
  resolveImplementationBaseBranch,
  shouldExplicitlyCloseLinkedIssueAfterMerge,
} from "./helpers/di-policy-adapters.ts";

describe("buildProjectBaseBranchName", () => {
  it("builds ai/project-<N> from the parent issue number", () => {
    assert.equal(AI_PROJECT_BRANCH_PREFIX, "ai/project-");
    assert.equal(buildProjectBaseBranchName(42), "ai/project-42");
  });

  it("throws for zero, negative, non-integer and NaN numbers", () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => buildProjectBaseBranchName(invalid));
    }
  });
});

describe("resolveImplementationBaseBranch", () => {
  it("uses the default branch when there is no parent", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: null,
      parentLabels: [],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("uses the default branch when the parent is not status:project", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:ready"],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("uses the default branch when the parent is status:project but the integration branch is missing", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:taskgroup"],
      projectBranchExists: false,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("uses ai/project-<N> when the parent is status:project and the integration branch exists", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["AI", "status:taskgroup"],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "ai/project-64");
    assert.equal(result.isProjectBranch, true);
    assert.ok(result.reason.length > 0);
  });

  it("resolves the parent's latest status:* label via label events", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:taskgroup", "status:done"],
      parentEvents: [
        { id: 1, event: "labeled", label: { name: "status:taskgroup" } },
        { id: 2, event: "labeled", label: { name: "status:done" } },
      ],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
  });

  it("falls back to the default branch for undefined, zero, negative, non-integer and NaN parent numbers", () => {
    for (const invalid of [undefined, 0, -1, 1.5, Number.NaN]) {
      const result = resolveImplementationBaseBranch({
        defaultBranch: "develop",
        parentIssueNumber: invalid,
        parentLabels: ["status:taskgroup"],
        projectBranchExists: true,
      });
      assert.equal(result.baseBranch, "develop", `input: ${String(invalid)}`);
      assert.equal(result.isProjectBranch, false);
    }
  });

  it("uses the last status:* label in the array when no parent events are given", () => {
    const result = resolveImplementationBaseBranch({
      defaultBranch: "develop",
      parentIssueNumber: 64,
      parentLabels: ["status:done", "status:taskgroup"],
      projectBranchExists: true,
    });
    assert.equal(result.baseBranch, "ai/project-64");
    assert.equal(result.isProjectBranch, true);
  });
});

describe("shouldExplicitlyCloseLinkedIssueAfterMerge", () => {
  it("returns false when the base equals the default branch", () => {
    assert.equal(
      shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: "develop",
        defaultBranch: "develop",
      }),
      false,
    );
  });

  it("returns true for ai/project-* bases", () => {
    assert.equal(
      shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: "ai/project-64",
        defaultBranch: "develop",
      }),
      true,
    );
  });

  it("returns false when the base is empty", () => {
    assert.equal(
      shouldExplicitlyCloseLinkedIssueAfterMerge({
        baseBranch: "",
        defaultBranch: "develop",
      }),
      false,
    );
  });

  it("returns false when the default branch is empty or whitespace", () => {
    for (const defaultBranch of ["", "   "]) {
      assert.equal(
        shouldExplicitlyCloseLinkedIssueAfterMerge({
          baseBranch: "develop",
          defaultBranch,
        }),
        false,
      );
    }
  });
});

describe("evaluateProjectIntegrationAction", () => {
  it("completeWithoutIntegrationBranch=true かつ統合ブランチ無しなら complete_without_integration_branch を返す", () => {
    assert.equal(
      evaluateProjectIntegrationAction({
        projectBranchExists: false,
        completeWithoutIntegrationBranch: true,
      }).action,
      "complete_without_integration_branch",
    );
  });

  it("completeWithoutIntegrationBranch=true でも統合ブランチがあれば従来どおり", () => {
    assert.equal(
      evaluateProjectIntegrationAction({
        projectBranchExists: true,
        completeWithoutIntegrationBranch: true,
      }).action,
      "open_integration_pr",
    );
    assert.equal(
      evaluateProjectIntegrationAction({
        projectBranchExists: true,
        existingIntegrationPrNumber: 5,
        completeWithoutIntegrationBranch: true,
      }).action,
      "already_open",
    );
  });

  it("completeWithoutIntegrationBranch=false なら skip_no_integration_branch のまま", () => {
    assert.equal(
      evaluateProjectIntegrationAction({
        projectBranchExists: false,
        completeWithoutIntegrationBranch: false,
      }).action,
      "skip_no_integration_branch",
    );
  });

  it("returns skip_no_integration_branch when no integration branch exists", () => {
    const result = evaluateProjectIntegrationAction({
      projectBranchExists: false,
      existingIntegrationPrNumber: null,
    });
    assert.equal(result.action, "skip_no_integration_branch");
  });

  it("does not describe completion or Done when no integration branch exists", () => {
    const result = evaluateProjectIntegrationAction({
      projectBranchExists: false,
      existingIntegrationPrNumber: null,
    });
    assert.doesNotMatch(result.reason, /\bDone\b|completing/i);
    assert.match(result.reason, /stays open/);
  });

  it("returns open_integration_pr when the branch exists without an integration PR", () => {
    const result = evaluateProjectIntegrationAction({
      projectBranchExists: true,
      existingIntegrationPrNumber: null,
    });
    assert.equal(result.action, "open_integration_pr");
  });

  it("returns already_open when an integration PR exists", () => {
    const result = evaluateProjectIntegrationAction({
      projectBranchExists: true,
      existingIntegrationPrNumber: 123,
    });
    assert.equal(result.action, "already_open");
    assert.match(result.reason, /#123/);
  });

  it("treats undefined, zero, negative, non-integer and NaN PR numbers as no integration PR", () => {
    for (const invalid of [undefined, 0, -1, 1.5, Number.NaN]) {
      const result = evaluateProjectIntegrationAction({
        projectBranchExists: true,
        existingIntegrationPrNumber: invalid,
      });
      assert.equal(
        result.action,
        "open_integration_pr",
        `input: ${String(invalid)}`,
      );
    }
  });
});

describe("formatProjectBranchNote", () => {
  it("renders the integration branch and its base branch", () => {
    assert.equal(
      formatProjectBranchNote({
        projectBranch: buildProjectBaseBranchName(64),
        baseBranch: "main",
      }),
      "統合ブランチ: `ai/project-64`（base: `main`）— 子 Issue の PR はこのブランチ向けに作成されます。",
    );
  });
});

describe("formatPullRequestBaseBranchNote", () => {
  it("mentions the parent Project number and integration branch for Project-branch PRs", () => {
    const decision = resolveImplementationBaseBranch({
      defaultBranch: "main",
      parentIssueNumber: 64,
      parentLabels: ["status:taskgroup"],
      projectBranchExists: true,
    });
    const note = formatPullRequestBaseBranchNote({
      decision,
      parentIssueNumber: 64,
    });
    assert.match(note, /親 Project #64/);
    assert.match(note, /`ai\/project-64`/);
  });

  it("returns an empty string for default-branch PRs or invalid parent numbers", () => {
    const fallback = resolveImplementationBaseBranch({ defaultBranch: "main" });
    assert.equal(
      formatPullRequestBaseBranchNote({
        decision: fallback,
        parentIssueNumber: 64,
      }),
      "",
    );
    const projectDecision = {
      baseBranch: "ai/project-64",
      isProjectBranch: true,
      reason: "",
    };
    for (const invalid of [null, undefined, 0, -1, 1.5]) {
      assert.equal(
        formatPullRequestBaseBranchNote({
          decision: projectDecision,
          parentIssueNumber: invalid,
        }),
        "",
        `input: ${String(invalid)}`,
      );
    }
  });

  it("renders the base branch note into the PR body template", () => {
    const decision = resolveImplementationBaseBranch({
      defaultBranch: "main",
      parentIssueNumber: 64,
      parentLabels: ["status:taskgroup"],
      projectBranchExists: true,
    });
    const projectBody = renderMarkdownTemplate("github/pull-request/body.md", {
      ISSUE_NUMBER: 73,
      ISSUE_REFERENCE: "Refs #73 子タスク",
      BASE_BRANCH_NOTE: formatPullRequestBaseBranchNote({
        decision,
        parentIssueNumber: 64,
      }),
    });
    assert.ok(projectBody.includes("- Refs #73 子タスク"));
    assert.ok(projectBody.includes("親 Project #64"));
    assert.ok(projectBody.includes("`ai/project-64`"));
    assert.ok(!projectBody.includes("{{BASE_BRANCH_NOTE}}"));
    assert.ok(!projectBody.includes("\n\n\n"), "no consecutive blank lines");
    assert.ok(
      projectBody.startsWith(
        "## Issue\n- Refs #73 子タスク\n\n> 🔀 親 Project #64 の統合ブランチ向け PR です（base: `ai/project-64`）。\n\n## 概要\nClaude Code",
      ),
    );

    const defaultBody = renderMarkdownTemplate("github/pull-request/body.md", {
      ISSUE_NUMBER: 73,
      ISSUE_REFERENCE: "Refs #73 子タスク",
      BASE_BRANCH_NOTE: "",
    });
    assert.ok(defaultBody.includes("- Refs #73 子タスク"));
    assert.ok(!defaultBody.includes("親 Project"));
    assert.ok(!defaultBody.includes("{{BASE_BRANCH_NOTE}}"));
    assert.ok(!defaultBody.includes("\n\n\n"), "no consecutive blank lines");
    assert.ok(
      defaultBody.startsWith(
        "## Issue\n- Refs #73 子タスク\n\n## 概要\nClaude Code",
      ),
    );
  });
});

describe("buildProjectBaseBranchName with naming pattern", () => {
  it("expands a custom pattern", () => {
    assert.equal(
      buildProjectBaseBranchName(71, "feature/base-issue-{{ISSUE_NUMBER}}"),
      "feature/base-issue-71",
    );
  });

  it("uses the default pattern when omitted", () => {
    assert.equal(buildProjectBaseBranchName(71), "ai/project-71");
  });

  it("falls back to the default pattern for invalid patterns", () => {
    for (const invalid of [
      "",
      "   ",
      "feature/base-issue",
      "feature/{{ISSUE_NUMBER}}-{{ISSUE_NUMBER}}",
      "feature/{{ISSUE_NUMBER}}/{{OTHER}}",
      "feature base/{{ISSUE_NUMBER}}",
      "feature..x/{{ISSUE_NUMBER}}",
      "feature/$(rm)-{{ISSUE_NUMBER}}",
    ]) {
      assert.equal(buildProjectBaseBranchName(71, invalid), "ai/project-71");
    }
  });

  it("still throws for invalid issue numbers with a custom pattern", () => {
    for (const invalid of [0, -1, 1.5, Number.NaN]) {
      assert.throws(() =>
        buildProjectBaseBranchName(
          invalid,
          "feature/base-issue-{{ISSUE_NUMBER}}",
        ),
      );
    }
  });
});

describe("buildIssueBranchName", () => {
  const branches = {
    projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
    issue: "feature/issue-{{ISSUE_NUMBER}}",
    childIssue: "feature/child-issue-{{ISSUE_NUMBER}}",
  };

  it("uses branches.childIssue when the Issue has a parent Project", () => {
    assert.equal(
      buildIssueBranchName({
        issueNumber: 72,
        hasParentProject: true,
        branches,
      }),
      "feature/child-issue-72",
    );
  });

  it("uses branches.issue when the Issue has no parent Project", () => {
    assert.equal(
      buildIssueBranchName({
        issueNumber: 72,
        hasParentProject: false,
        branches,
      }),
      "feature/issue-72",
    );
  });

  it("returns ai/issue-<N> when branches is omitted", () => {
    assert.equal(
      buildIssueBranchName({ issueNumber: 72, hasParentProject: true }),
      "ai/issue-72",
    );
    assert.equal(
      buildIssueBranchName({ issueNumber: 72, hasParentProject: false }),
      "ai/issue-72",
    );
  });

  it("falls back to the issue pattern when childIssue is missing or invalid", () => {
    assert.equal(
      buildIssueBranchName({
        issueNumber: 72,
        hasParentProject: true,
        branches: { issue: "feature/issue-{{ISSUE_NUMBER}}" },
      }),
      "feature/issue-72",
    );
    assert.equal(
      buildIssueBranchName({
        issueNumber: 72,
        hasParentProject: true,
        branches: {
          issue: "feature/issue-{{ISSUE_NUMBER}}",
          childIssue: "feature/child issue",
        },
      }),
      "feature/issue-72",
    );
  });

  it("falls back to the default pattern when issue patterns are invalid", () => {
    assert.equal(
      buildIssueBranchName({
        issueNumber: 72,
        hasParentProject: false,
        branches: { issue: "feature/issue" },
      }),
      "ai/issue-72",
    );
    assert.equal(
      buildIssueBranchName({
        issueNumber: 72,
        hasParentProject: true,
        branches: { issue: "bad name {{ISSUE_NUMBER}}", childIssue: "" },
      }),
      "ai/issue-72",
    );
  });

  it("throws for invalid issue numbers", () => {
    for (const invalid of [0, -1, 1.5, Number.NaN]) {
      assert.throws(() =>
        buildIssueBranchName({ issueNumber: invalid, hasParentProject: false }),
      );
    }
  });
});

describe("resolveImplementationBaseBranch with projectBranchPattern", () => {
  const projectParent = {
    defaultBranch: "main",
    parentIssueNumber: 71,
    parentLabels: ["status:taskgroup"],
  };

  it("uses the expanded custom pattern when the integration branch exists", () => {
    const result = resolveImplementationBaseBranch({
      ...projectParent,
      projectBranchExists: true,
      projectBranchPattern: "feature/base-issue-{{ISSUE_NUMBER}}",
    });
    assert.equal(result.baseBranch, "feature/base-issue-71");
    assert.equal(result.isProjectBranch, true);
    assert.ok(result.reason.includes("feature/base-issue-71"));
  });

  it("mentions the custom branch name when it does not exist", () => {
    const result = resolveImplementationBaseBranch({
      ...projectParent,
      projectBranchExists: false,
      projectBranchPattern: "feature/base-issue-{{ISSUE_NUMBER}}",
    });
    assert.equal(result.baseBranch, "main");
    assert.equal(result.isProjectBranch, false);
    assert.ok(result.reason.includes("feature/base-issue-71"));
  });

  it("produces identical results when the pattern is omitted or set to the default", () => {
    const cases = [
      { ...projectParent, projectBranchExists: true },
      { ...projectParent, projectBranchExists: false },
      {
        ...projectParent,
        parentLabels: ["status:backlog"],
        projectBranchExists: true,
      },
      { ...projectParent, parentIssueNumber: null, projectBranchExists: true },
    ];
    for (const input of cases) {
      const omitted = resolveImplementationBaseBranch(input);
      const explicit = resolveImplementationBaseBranch({
        ...input,
        projectBranchPattern: "ai/project-{{ISSUE_NUMBER}}",
      });
      assert.deepEqual(explicit, omitted);
    }
    const existing = resolveImplementationBaseBranch({
      ...projectParent,
      projectBranchExists: true,
    });
    assert.equal(existing.baseBranch, "ai/project-71");
    assert.equal(
      existing.reason,
      'Parent #71 is a Project with integration branch "ai/project-71".',
    );
  });

  it("falls back to the default pattern for an invalid pattern", () => {
    const result = resolveImplementationBaseBranch({
      ...projectParent,
      projectBranchExists: true,
      projectBranchPattern: "feature/base-issue",
    });
    assert.equal(result.baseBranch, "ai/project-71");
    assert.equal(result.isProjectBranch, true);
  });
});

describe("implement stage branch scenario (base branch × working branch)", () => {
  const custom = {
    projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
    issue: "feature/single-{{ISSUE_NUMBER}}",
    childIssue: "feature/issue-{{ISSUE_NUMBER}}",
  };

  function scenario(
    projectBranchExists: boolean,
    branches?: typeof custom,
  ): { baseBranch: string; branchName: string } {
    const decision = resolveImplementationBaseBranch({
      defaultBranch: "main",
      parentIssueNumber: 71,
      parentLabels: ["status:taskgroup"],
      projectBranchExists,
      projectBranchPattern: branches?.projectBase,
    });
    return {
      baseBranch: decision.baseBranch,
      branchName: buildIssueBranchName({
        issueNumber: 72,
        hasParentProject: decision.isProjectBranch,
        branches,
      }),
    };
  }

  it("uses the custom integration branch and childIssue pattern when the branch exists", () => {
    assert.deepEqual(scenario(true, custom), {
      baseBranch: "feature/base-issue-71",
      branchName: "feature/issue-72",
    });
    assert.equal(
      buildProjectBaseBranchName(71, custom.projectBase),
      "feature/base-issue-71",
    );
  });

  it("falls back to the default branch and issue pattern when the custom integration branch is missing", () => {
    assert.deepEqual(scenario(false, custom), {
      baseBranch: "main",
      branchName: "feature/single-72",
    });
  });

  it("keeps the legacy names when branches are not configured", () => {
    assert.deepEqual(scenario(true), {
      baseBranch: "ai/project-71",
      branchName: "ai/issue-72",
    });
    assert.deepEqual(scenario(false), {
      baseBranch: "main",
      branchName: "ai/issue-72",
    });
  });
});

describe("resolveImplementationBaseBranch with parentInDifferentRepository", () => {
  const base = {
    defaultBranch: "develop",
    parentIssueNumber: 64,
    parentLabels: ["AI", "status:taskgroup"],
    projectBranchExists: true,
  };

  it("別リポジトリの親では統合ブランチ存在時も defaultBranch を返す", () => {
    const result = resolveImplementationBaseBranch({
      ...base,
      parentInDifferentRepository: true,
    });
    assert.equal(result.baseBranch, "develop");
    assert.equal(result.isProjectBranch, false);
    assert.ok(result.reason.includes("different repository"));
  });

  it("別リポジトリの親では親 Repo 番号の統合ブランチ名を返さない", () => {
    const result = resolveImplementationBaseBranch({
      ...base,
      parentInDifferentRepository: true,
    });
    assert.notEqual(result.baseBranch, "ai/project-64");
    assert.ok(!result.baseBranch.includes("64"));
  });

  it("フラグ未指定または false では従来どおり統合ブランチを返す", () => {
    for (const flag of [undefined, false]) {
      const result = resolveImplementationBaseBranch({
        ...base,
        parentInDifferentRepository: flag,
      });
      assert.equal(result.baseBranch, "ai/project-64");
      assert.equal(result.isProjectBranch, true);
    }
  });
});
