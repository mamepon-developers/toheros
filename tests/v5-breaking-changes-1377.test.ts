import "reflect-metadata";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import * as constants from "../core/entities/constants/index.ts";
import * as dtoModule from "../core/entities/dto/index.ts";
import {
  parseIssueDiscovererOutput,
  type ToherosConfigDto,
} from "../core/entities/dto/index.ts";
import {
  extractLinkedPullRequestNumbersFromIssueBody,
  isToherosOwnWorkflow,
  resolveEngineRoot,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import { BodyVo } from "../core/entities/vo/index.ts";
import {
  EXCLUDED_TEMPLATE_PATHS,
  verifyCallerTemplates,
} from "../scripts/build-caller-templates.mjs";
import { DI_TYPES } from "../src/DITypes.ts";
import * as diModule from "../src/di.config.ts";
import { createClaudeCliSetup, createContainer } from "../src/di.config.ts";
import { CacheLogic } from "../src/logic/implement/CacheLogic.ts";
import { parseParentSplitUnits } from "../src/logic/implement/ParentSplitParsing.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IDecompositionLogic } from "../src/logic/interfaces/IDecompositionLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IRouterConfigSource } from "../src/router/interfaces/shared/IRouterConfigSource.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");

const NEW_REUSABLE_WORKFLOWS = [
  "reusable-board-sync.yml",
  "reusable-issue-write-spec.yml",
  "reusable-issue-decompose-project.yml",
  "reusable-issue-decompose-group.yml",
  "reusable-issue-implement.yml",
  "reusable-pr-review.yml",
  "reusable-pr-revise.yml",
  "reusable-pr-auto-merge.yml",
  "reusable-release-promote.yml",
  "reusable-release-deploy.yml",
] as const;

const LEGACY_REUSABLE_WORKFLOWS = [
  "reusable-kanban-sync.yml",
  "reusable-spec-writer.yml",
  "reusable-project-decomposer.yml",
  "reusable-parent-project-decomposer.yml",
  "reusable-implementer.yml",
  "reusable-review-gate.yml",
  "reusable-revise-pr.yml",
  "reusable-auto-merge-gate3.yml",
  "reusable-approve-release.yml",
  "reusable-deploy-and-loop.yml",
] as const;

describe("Issue #1377: v5.0.0 公開契約の統一・旧互換撤去・内部命名整理", () => {
  it("A-1: 既定パスが .github/toheros.config.json 単一になり、旧ファイルのみ存在時は読み込まれず STAGE_CONFIG_PATH 未指定・指定ともに動作する", () => {
    assert.equal(constants.DEFAULT_CONFIG_PATH, ".github/toheros.config.json");
    assert.equal("PREVIOUS_CONFIG_PATH" in constants, false);
    assert.equal("LEGACY_CONFIG_PATH" in constants, false);
    assert.equal("CONFIG_PATH_CANDIDATES" in constants, false);

    const dir = mkdtempSync(join(tmpdir(), "toheros-1377-cfg-"));
    const prevCwd = process.cwd();
    try {
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "ai-loop.config.json"),
        JSON.stringify({ aiLabel: "LEGACY-AI-LOOP" }),
      );
      writeFileSync(
        join(dir, ".github", "toheros.json"),
        JSON.stringify({ aiLabel: "LEGACY-JSON" }),
      );
      process.chdir(dir);

      const sourceNoDefault = createContainer({}).get<IRouterConfigSource>(
        DI_TYPES.RouterConfigSource,
      );
      assert.equal(sourceNoDefault.loadConfig().aiLabel.getValue(), "AI");

      writeFileSync(
        join(dir, ".github", "toheros.config.json"),
        JSON.stringify({ aiLabel: "UNIFIED-CONFIG" }),
      );
      assert.equal(
        sourceNoDefault.loadConfig().aiLabel.getValue(),
        "UNIFIED-CONFIG",
      );

      const sourceViaEnv = createContainer({
        STAGE_CONFIG_PATH: ".github/toheros.config.json",
      }).get<IRouterConfigSource>(DI_TYPES.RouterConfigSource);
      const loaded: ToherosConfigDto = sourceViaEnv.loadConfig();
      assert.equal(loaded.aiLabel.getValue(), "UNIFIED-CONFIG");
    } finally {
      process.chdir(prevCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("A-2: Reusable Workflow 10 本が新名称に揃い、旧名称ファイルが存在せず、EXCLUDED_TEMPLATE_PATHS と生成検証および CI 失敗除外（新旧両方）が一致する", async () => {
    for (const wf of NEW_REUSABLE_WORKFLOWS) {
      assert.equal(
        existsSync(join(REPO_ROOT, ".github", "workflows", wf)),
        true,
        `missing ${wf}`,
      );
      assert.equal(
        isToherosOwnWorkflow({
          path: `.github/workflows/${wf}`,
        }),
        true,
        `new reusable workflow ${wf} must be excluded from CI failure summary`,
      );
      assert.equal(
        isToherosOwnWorkflow({
          path: ".github/workflows/caller.yml",
          referencedWorkflowPaths: [
            `mamepon-developers/toheros/.github/workflows/${wf}@a8eaf0b6`,
          ],
        }),
        true,
      );
    }
    for (const oldWf of LEGACY_REUSABLE_WORKFLOWS) {
      assert.equal(
        existsSync(join(REPO_ROOT, ".github", "workflows", oldWf)),
        false,
        `legacy ${oldWf} must not remain`,
      );
      assert.equal(
        isToherosOwnWorkflow({
          path: `.github/workflows/${oldWf}`,
        }),
        true,
        `legacy reusable workflow ${oldWf} must remain excluded in history`,
      );
    }

    const excludedReusable = EXCLUDED_TEMPLATE_PATHS.filter(
      (e) => e.kind === "engine-reusable-workflow",
    )
      .map((e) => e.path)
      .sort();
    assert.deepEqual(
      excludedReusable,
      NEW_REUSABLE_WORKFLOWS.map((w) => `.github/workflows/${w}`).sort(),
    );

    const verified = await verifyCallerTemplates({ repoRoot: REPO_ROOT });
    assert.equal(verified.ok, true);
  });

  it("A-3: locale キーが無視されて language に一本化され、guardrails 直下の maxChangedFiles / maxChangedLines も無視される", () => {
    const cfgLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );

    const localeOnly = cfgLogic.normalizeConfig({ locale: "en" });
    assert.equal(localeOnly.locale.getValue(), "ja");
    assert.equal(localeOnly.language.getValue(), "Japanese");

    const both = cfgLogic.normalizeConfig({ language: "en", locale: "ja" });
    assert.equal(both.locale.getValue(), "en");
    assert.equal(both.language.getValue(), "English");

    const legacyGuard = cfgLogic.normalizeConfig({
      guardrails: {
        maxChangedFiles: 3,
        maxChangedLines: 99,
      },
    }).guardrails;
    assert.equal(legacyGuard.gate1.maxChangedFiles?.getValue(), 12);
    assert.equal(legacyGuard.gate1.maxChangedLines?.getValue(), 400);
    assert.equal(legacyGuard.gate2.maxChangedFiles?.getValue(), 12);
    assert.equal(legacyGuard.gate2.maxChangedLines?.getValue(), 400);
    assert.equal(legacyGuard.gate3.maxChangedFiles?.getValue(), 12);
    assert.equal(legacyGuard.gate3.maxChangedLines?.getValue(), 400);

    const perGate = cfgLogic.normalizeConfig({
      guardrails: {
        maxChangedFiles: 3,
        maxChangedLines: 99,
        gate1: { maxChangedFiles: 10, maxChangedLines: 200 },
        gate2: { maxChangedFiles: 20, maxChangedLines: 500 },
        gate3: { maxChangedFiles: 8, maxChangedLines: 150 },
      },
    }).guardrails;
    assert.equal(perGate.gate1.maxChangedFiles?.getValue(), 10);
    assert.equal(perGate.gate1.maxChangedLines?.getValue(), 200);
    assert.equal(perGate.gate2.maxChangedFiles?.getValue(), 20);
    assert.equal(perGate.gate2.maxChangedLines?.getValue(), 500);
    assert.equal(perGate.gate3.maxChangedFiles?.getValue(), 8);
    assert.equal(perGate.gate3.maxChangedLines?.getValue(), 150);
  });

  it("B-4: 旧 HTML マーカーは解析対象にならず toheros:pr-section のみ解析・更新される", () => {
    assert.equal("PR_SECTION_START_MARKER" in constants, false);
    assert.equal("CHILD_PR_LINKS_START_MARKER" in constants, false);

    assert.deepEqual(
      extractLinkedPullRequestNumbersFromIssueBody(
        "<!-- ai-pr-link-start -->\n- Refs #111\n<!-- ai-pr-link-end -->",
      ),
      [],
    );
    assert.deepEqual(
      extractLinkedPullRequestNumbersFromIssueBody(
        "<!-- toheros:pr-section:start -->\n## Pull Request\n- PR: https://github.com/o/r/pull/222\n<!-- toheros:pr-section:end -->",
      ),
      [222],
    );

    const issuePresenter = createContainer({}).get<IIssuePresenter>(
      DI_TYPES.IssuePresenter,
    );
    const updated = issuePresenter.upsertPullRequestSection(
      "<!-- toheros:pr-section:start -->\n## Pull Request\n- PR: https://github.com/o/r/pull/1\n<!-- toheros:pr-section:end -->\n\n## 概要\n本文",
      "https://github.com/o/r/pull/2",
      "feat: update",
      2,
    );
    assert.ok(updated.includes("- Refs #2 feat: update"));
    assert.equal(
      updated.split("<!-- toheros:pr-section:start -->").length - 1,
      1,
    );

    const splitUnits = parseParentSplitUnits(
      new BodyVo(
        [
          "<!-- toheros:pr-section:start -->",
          "## Pull Request",
          "- [ ] 管理内は除外",
          "<!-- toheros:pr-section:end -->",
          "## 子タスク A",
          "- [ ] 実装",
        ].join("\n"),
      ),
    );
    assert.deepEqual(
      splitUnits.map((u) => u.title.getValue()),
      ["子タスク A"],
    );
  });

  it("B-5: depends_on 未指定・非配列は空依存 [] となり、should_create === true かつ非空 title のみ起票対象となる", () => {
    const decomp = createContainer({}).get<IDecompositionLogic>(
      DI_TYPES.DecompositionLogic,
    );
    const graph = decomp.resolveChildTaskDependencyGraph([
      { title: "task-1" },
      { title: "task-2", depends_on: null },
      { title: "task-3" },
    ]);
    assert.deepEqual(graph.dependencies, [[], [], []]);

    const omitted = parseIssueDiscovererOutput({ title: "feat: something" });
    assert.equal(
      omitted.success && omitted.data?.shouldCreate.getValue(),
      false,
    );
    assert.equal(omitted.success && omitted.data?.title, null);

    const explicitFalse = parseIssueDiscovererOutput({
      should_create: false,
      title: "feat: something",
    });
    assert.equal(
      explicitFalse.success && explicitFalse.data?.shouldCreate.getValue(),
      false,
    );

    const emptyTitle = parseIssueDiscovererOutput({
      should_create: true,
      title: "   ",
    });
    assert.equal(
      emptyTitle.success && emptyTitle.data?.shouldCreate.getValue(),
      false,
    );

    const valid = parseIssueDiscovererOutput({
      should_create: true,
      title: "feat: valid task",
    });
    assert.equal(valid.success && valid.data?.shouldCreate.getValue(), true);
    assert.equal(
      valid.success && valid.data?.title?.getValue(),
      "feat: valid task",
    );
  });

  it("C-6 & C-7: buildLegacyContainer / GitHubItemStateDto / CLAUDE_CLI_CACHE_PREFIX が廃止され TOHEROS_* が有効である", () => {
    assert.equal("buildLegacyContainer" in diModule, false);
    assert.equal("GitHubItemStateDto" in dtoModule, false);

    const customRoot = mkdtempSync(join(tmpdir(), "toheros-root-1377-"));
    try {
      assert.equal(
        resolveEngineRoot(REPO_ROOT, { TOHEROS_ENGINE_ROOT: customRoot }),
        customRoot,
      );
    } finally {
      rmSync(customRoot, { recursive: true, force: true });
    }

    const pathEnv: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
    const shell = new ShellExecutor({ runFn: () => {}, captureFn: () => "" });
    createClaudeCliSetup(
      new CacheLogic(),
      shell,
      {
        CLAUDE_CLI_CACHE_PREFIX: "/legacy-ignored",
        TOHEROS_CLAUDE_CLI_PREFIX: "/toheros-cli",
      },
      () => true,
      pathEnv,
    )();
    assert.equal(pathEnv.PATH, "/toheros-cli/bin:/usr/bin");
  });
});
