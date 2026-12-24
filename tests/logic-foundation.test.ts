import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { Container } from "inversify";
import { DEFAULT_ISSUE_BRANCH_PATTERN } from "../core/entities/constants/index.ts";
import {
  IssueNumber,
  PositiveIntVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { CacheLogic } from "../src/logic/implement/CacheLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import type { IBranchLogic } from "../src/logic/interfaces/IBranchLogic.ts";
import type { ICacheLogic } from "../src/logic/interfaces/ICacheLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../src/logic/interfaces/IDiffGuardrailLogic.ts";

function buildContainer(): Container {
  const c = new Container();
  c.bind<IBranchLogic>(DI_TYPES.BranchLogic).to(BranchLogic).inSingletonScope();
  c.bind<IConfigLogic>(DI_TYPES.ConfigLogic).to(ConfigLogic).inSingletonScope();
  c.bind<ICacheLogic>(DI_TYPES.CacheLogic).to(CacheLogic).inSingletonScope();
  c.bind<IDiffGuardrailLogic>(DI_TYPES.DiffGuardrailLogic)
    .to(DiffGuardrailLogic)
    .inSingletonScope();
  return c;
}

const plainDecision = (d: {
  cache: { getValue(): string };
  cacheDependencyPath: { getValue(): string };
}) => ({
  cache: d.cache.getValue(),
  cacheDependencyPath: d.cacheDependencyPath.getValue(),
});

describe("Logic foundation layer (DI + isolation + boundary tests)", () => {
  it("keeps src/logic/ completely free of external I/O and sibling src/ layers", () => {
    const logicRoot = join(import.meta.dirname, "..", "src", "logic");
    for (const sub of ["interfaces", "implement"]) {
      for (const file of readdirSync(join(logicRoot, sub))) {
        const src = readFileSync(join(logicRoot, sub, file), "utf8");
        assert.doesNotMatch(
          src,
          /node:(fs|child_process|http|https|net|os)/,
          file,
        );
        assert.doesNotMatch(src, /\bfetch\s*\(|process\.env/, file);
        assert.doesNotMatch(
          src,
          /from\s+["'][^"']*\/(router|handler|presenter|repository|stages|policies|types)\//,
          file,
        );
      }
    }
  });

  it("resolves BranchLogic via Inversify and validates/expands branch patterns into BranchName VOs", () => {
    const branch = buildContainer().get<IBranchLogic>(DI_TYPES.BranchLogic);
    const expanded = branch.expandPattern(
      "feature/issue-{{ISSUE_NUMBER}}",
      new IssueNumber(157),
    );
    assert.equal(
      expanded.isValid() && expanded.getValue(),
      "feature/issue-157",
    );
    assert.equal(
      branch.normalizePattern(
        "  feature/base-issue-{{ISSUE_NUMBER}} ",
        DEFAULT_ISSUE_BRANCH_PATTERN,
      ),
      "feature/base-issue-{{ISSUE_NUMBER}}",
    );
    assert.equal(
      branch.normalizePattern(
        "bad..{{ISSUE_NUMBER}}",
        DEFAULT_ISSUE_BRANCH_PATTERN,
      ),
      DEFAULT_ISSUE_BRANCH_PATTERN,
    );
    assert.throws(
      () => branch.expandPattern("feature/no-placeholder", new IssueNumber(1)),
      /exactly once/,
    );
    assert.throws(
      () =>
        branch.expandPattern(DEFAULT_ISSUE_BRANCH_PATTERN, new IssueNumber(0)),
      /Invalid issue number/,
    );
  });

  it("resolves ConfigLogic via Inversify and normalizes boundaries into ToherosConfigDto", () => {
    const cfg = buildContainer().get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const raw = cfg.parseConfigJson(
      '{"aiLabel":"  BotAI  ","language":"  ","guardrails":{"maxReviewIterations":"5"},"branches":{"issue":"feature/issue-{{ISSUE_NUMBER}}","childIssue":"invalid branch"}}',
      "cfg.json",
    );
    const dto = cfg.normalizeConfig(raw);
    assert.equal(dto.aiLabel.getValue(), "BotAI");
    assert.equal(dto.language.getValue(), "Japanese");
    assert.equal(dto.guardrails.maxReviewIterations.getValue(), 5);
    assert.deepEqual(
      [dto.branches.issue.getValue(), dto.branches.childIssue.getValue()],
      ["feature/issue-{{ISSUE_NUMBER}}", "feature/issue-{{ISSUE_NUMBER}}"],
    );
    assert.deepEqual(
      [
        cfg.normalizeMaxReviewIterations(0),
        cfg.normalizeMaxReviewIterations("abc"),
      ],
      [3, 3],
    );
    assert.deepEqual(
      [
        cfg.normalizeTemplatePath("/etc/passwd"),
        cfg.normalizeTemplatePath("../escape.md"),
      ],
      ["", ""],
    );
    assert.throws(
      () => cfg.parseConfigJson("[]", "cfg.json"),
      /root must be a JSON object/,
    );
  });

  it("resolves CacheLogic via Inversify and computes lockfile cache & Claude CLI install plans", () => {
    const cache = buildContainer().get<ICacheLogic>(DI_TYPES.CacheLogic);
    assert.deepEqual(
      plainDecision(
        cache.resolvePackageManagerCache(
          [new TextVo("pnpm-lock.yaml"), new TextVo("package-lock.json")],
          new TextVo("npm@10"),
        ),
      ),
      { cache: "npm", cacheDependencyPath: "package-lock.json" },
    );
    assert.deepEqual(plainDecision(cache.resolvePackageManagerCache([])), {
      cache: "",
      cacheDependencyPath: "",
    });
    const plan = cache.planClaudeCliInstall({
      claudeOnPath: false,
      prefix: "/cache/cli/",
      cachedBinaryExists: true,
      packageName: "@anthropic-ai/claude-code",
    });
    assert.deepEqual(
      [plan.action.getValue(), plan.command.getValue(), plan.binDir.getValue()],
      ["use-cache", "", "/cache/cli/bin"],
    );
    const out = cache.computeCacheOutputs({
      existingLockfiles: [new TextVo("pnpm-lock.yaml")],
      packageManager: new TextVo("pnpm@10"),
      lockfileHash: new TextVo("abc123"),
      homeDir: new TextVo("/home/r"),
      platform: new TextVo("linux"),
      arch: new TextVo("x64"),
      nodeMajor: new TextVo("24"),
      npmCacheDir: null,
      pnpmHome: null,
      date: new TextVo("2026-12-07T00:00:00Z"),
    });
    assert.deepEqual(
      [out["pm-enabled"], out["pm-key"]],
      ["true", "toheros-pm-linux-pnpm-abc123"],
    );
  });

  it("resolves DiffGuardrailLogic via Inversify and detects protected paths, limits, and test deletions", () => {
    const guard = buildContainer().get<IDiffGuardrailLogic>(
      DI_TYPES.DiffGuardrailLogic,
    );
    const numstat = [
      "10\t2\t.github/workflows/ci.yml",
      "400\t10\tsrc/a.ts",
      "1\t5\ttests/a.test.ts",
    ].join("\n");
    const rawDiff =
      'diff --git a/tests/a.test.ts b/tests/a.test.ts\n--- a/tests/a.test.ts\n+++ b/tests/a.test.ts\n-  it("keeps behavior", () => {});\n';
    const res = guard.evaluate({
      numstatOutput: numstat,
      rawDiffOutput: rawDiff,
      guardrails: {
        gate2: {
          maxChangedFiles: new PositiveIntVo(2),
          maxChangedLines: new PositiveIntVo(400),
        },
      },
    });
    assert.equal(res.passed.getValue(), false);
    assert.equal(res.violations.length, 4);
    assert.equal(
      guard
        .evaluate({
          numstatOutput: "15\t3\tsrc/logic/implement/BranchLogic.ts",
        })
        .passed.getValue(),
      true,
    );
  });
});
