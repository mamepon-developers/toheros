import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import * as constantsModule from "../core/entities/constants/index.ts";
import {
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_JUDGE,
  CLAUDE_TOOLS_READONLY,
  DEFAULT_AI_LABEL,
  DEFAULT_MAX_CHANGED_FILES,
  DEFAULT_MAX_CHANGED_LINES,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
  LABEL_STATUS_PROJECTGROUP,
  LABEL_STATUS_TASKGROUP,
  PROJECT_DECOMPOSED_MARKER,
  SPEC_GENERATED_MARKER,
  UNIFIED_PR_SECTION_END_MARKER,
  UNIFIED_PR_SECTION_START_MARKER,
} from "../core/entities/constants/index.ts";
import * as githubClientModule from "../core/entities/utility/GitHubHttpClient.ts";
import {
  DEFAULT_CONFIG,
  MAX_INLINE_DIFF_HUNK_CHARS,
  MAX_PROMPT_DIFF_CHARS,
  normalizeConfig,
  PROJECT_DECOMPOSED_MARKER as POLICY_PROJECT_DECOMPOSED_MARKER,
  SPEC_GENERATED_MARKER as POLICY_SPEC_MARKER,
  PR_SECTION_END,
  PR_SECTION_START,
} from "./helpers/di-policy-adapters.ts";

const repoRoot = join(import.meta.dirname, "..");
const readRepoFile = (rel: string): string =>
  readFileSync(join(repoRoot, rel), "utf8");

describe("constants module integrity & backward-compatible re-exports", () => {
  it("defines all 24 standard workflow labels in LABEL_COLORS (including status:projectgroup, status:taskgroup, and status:sync)", () => {
    assert.equal(Object.keys(LABEL_COLORS).length, 24);
    assert.ok(LABEL_COLORS[DEFAULT_AI_LABEL]);
    assert.ok(LABEL_COLORS[LABEL_STATUS_PROJECTGROUP]);
    assert.ok(LABEL_COLORS[LABEL_STATUS_TASKGROUP]);
    assert.ok(LABEL_COLORS["status:sync"]);
    assert.ok(LABEL_COLORS["status:backlog"]);
    assert.ok(LABEL_COLORS["auto-release:eligible"]);
    assert.ok(LABEL_COLORS["auto-release:blocked"]);
  });

  it("keeps DEFAULT_CONFIG thresholds and statuses synchronized with named constants", () => {
    assert.equal(DEFAULT_CONFIG.aiLabel, DEFAULT_AI_LABEL);
    assert.equal(DEFAULT_CONFIG.board.statuses.projectgroup, "ProjectGroup");
    assert.equal(DEFAULT_CONFIG.board.statuses.taskgroup, "TaskGroup");
    assert.equal(
      normalizeConfig({}).board.statuses.projectgroup,
      "ProjectGroup",
    );
    assert.equal(normalizeConfig({}).board.statuses.taskgroup, "TaskGroup");
    assert.equal(
      DEFAULT_CONFIG.guardrails.gate2.maxChangedFiles,
      DEFAULT_MAX_CHANGED_FILES,
    );
    assert.equal(
      DEFAULT_CONFIG.guardrails.gate2.maxChangedLines,
      DEFAULT_MAX_CHANGED_LINES,
    );
    assert.equal(
      DEFAULT_CONFIG.guardrails.maxReviewIterations,
      DEFAULT_MAX_REVIEW_ITERATIONS,
    );
    assert.equal(
      DEFAULT_CONFIG.loop.maxOpenAiBacklogIssues,
      DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
    );
  });

  it("preserves marker re-exports and positive prompt/turn limits", () => {
    assert.equal(POLICY_SPEC_MARKER, SPEC_GENERATED_MARKER);
    assert.equal(POLICY_PROJECT_DECOMPOSED_MARKER, PROJECT_DECOMPOSED_MARKER);
    assert.equal(PR_SECTION_START, UNIFIED_PR_SECTION_START_MARKER);
    assert.equal(PR_SECTION_END, UNIFIED_PR_SECTION_END_MARKER);
    assert.ok(MAX_PROMPT_DIFF_CHARS > 0);
    assert.ok(MAX_INLINE_DIFF_HUNK_CHARS > 0);
    assert.ok(CLAUDE_MAX_TURNS.PROJECT_DECOMPOSER > 0);
    assert.ok(CLAUDE_MAX_TURNS.IMPLEMENTER >= CLAUDE_MAX_TURNS.REVIEW_JUDGE);
  });

  it("raises IMPLEMENTER / PR_REVISER max turns to 50 while keeping other limits unchanged", () => {
    assert.equal(CLAUDE_MAX_TURNS.IMPLEMENTER, 50);
    assert.equal(CLAUDE_MAX_TURNS.PR_REVISER, 50);
    assert.deepEqual(CLAUDE_MAX_TURNS, {
      DEFAULT_JSON: 12,
      SPEC_WRITER: 15,
      PROJECT_DECOMPOSER: 20,
      IMPLEMENTER: 50,
      PR_REVISER: 50,
      CONFLICT_RESOLVER: 15,
      ACCEPTANCE_CHECKER: 15,
      REVISION_SUMMARIZER: 6,
      REVIEW_JUDGE: 8,
      ISSUE_DISCOVERER: 12,
    });
  });

  it("includes Glob in CLAUDE_TOOLS_JUDGE, raises ACCEPTANCE_CHECKER to 15, and passes tools in read-only/judge runJson handlers (#806)", () => {
    assert.equal(CLAUDE_TOOLS_JUDGE, "Read,Glob,Grep");
    assert.equal(CLAUDE_TOOLS_JUDGE, CLAUDE_TOOLS_READONLY);
    assert.equal(CLAUDE_MAX_TURNS.ACCEPTANCE_CHECKER, 15);
    for (const [relPath, expectedConst] of [
      ["src/handler/implement/ImplementThinkHandler.ts", "checkerTools"],
      ["src/handler/implement/EvaluateGateHandler.ts", "judgeTools"],
      ["src/handler/implement/WriteSpecHandler.ts", "CLAUDE_TOOLS_READONLY"],
      [
        "src/handler/implement/DecomposeProjectHandler.ts",
        "CLAUDE_TOOLS_READONLY",
      ],
      [
        "src/handler/implement/DeployAndDiscoverHandler.ts",
        "CLAUDE_TOOLS_READONLY",
      ],
    ] as const) {
      const src = readRepoFile(relPath);
      assert.match(
        src,
        new RegExp(`tools:\\s*(?:new\\s+TextVo\\(\\s*)?${expectedConst}\\b`),
        `${relPath} must pass tools: ${expectedConst}`,
      );
    }
  });
});

describe("standard label definitions stay in sync across constants and setup-labels.sh", () => {
  it("defines LABEL_DESCRIPTIONS with exactly the same 24 keys as LABEL_COLORS", () => {
    const descKeys = Object.keys(LABEL_DESCRIPTIONS).sort();
    const colorKeys = Object.keys(LABEL_COLORS).sort();
    assert.equal(descKeys.length, 24);
    assert.deepEqual(descKeys, colorKeys);
    for (const key of descKeys) {
      assert.ok(
        LABEL_DESCRIPTIONS[key].length > 0,
        `empty description: ${key}`,
      );
    }
    assert.equal(
      LABEL_DESCRIPTIONS["status:ready"],
      "Kanban Status: Ready (Blue - triggers AI Implementer)",
    );
  });

  it("matches the starter setup-labels.sh create_label entries (name, color, description)", () => {
    const script = readRepoFile(
      "templates/caller-repo/shared/.github/scripts/setup-labels.sh",
    );
    const pattern =
      /^create_label\s+"([^"]+)"\s+"([0-9a-fA-F]{6})"\s+"([^"]*)"\s*$/gm;
    const entries = [...script.matchAll(pattern)].map((m) => ({
      name: m[1],
      color: m[2],
      desc: m[3],
    }));
    const rawLines = script
      .split("\n")
      .filter((line) => /^create_label\s/.test(line));
    assert.equal(rawLines.length, 24);
    assert.equal(entries.length, 24);
    assert.deepEqual(
      entries.map((e) => e.name).sort(),
      Object.keys(LABEL_COLORS).sort(),
    );
    for (const { name, color, desc } of entries) {
      assert.equal(color, LABEL_COLORS[name], `color mismatch: ${name}`);
      assert.equal(
        desc,
        LABEL_DESCRIPTIONS[name],
        `description mismatch: ${name}`,
      );
    }
  });
});

describe("unused Composite Actions (actions/) are removed in favor of reusable workflows", () => {
  it("does not have an actions/ directory at the repository root", () => {
    assert.equal(existsSync(join(repoRoot, "actions")), false);
  });

  it("limits tsconfig.json include to core, src, and tests (excluding actions/)", () => {
    const tsconfig = JSON.parse(readRepoFile("tsconfig.json")) as {
      include: string[];
    };
    assert.equal(tsconfig.include.includes("actions/**/*.ts"), false);
    assert.deepEqual(tsconfig.include, [
      "core/**/*.ts",
      "src/**/*.ts",
      "tests/**/*.ts",
    ]);
  });

  it("no longer exports the actions/-only helpers and constants from src/core", () => {
    for (const name of [
      "DEFAULT_GUARDRAIL_BASE_REF",
      "DEFAULT_GUARDRAIL_HEAD_REF",
      "DEFAULT_GUARDRAIL_REPORT_PATH",
    ]) {
      assert.equal(
        name in constantsModule,
        false,
        `unexpected export: ${name}`,
      );
    }
    assert.equal("setActionOutput" in githubClientModule, false);
  });
});
