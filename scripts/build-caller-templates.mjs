#!/usr/bin/env node
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildCostDashboardScript } from "./build-cost-dashboard.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const CALLER_TEMPLATE_SRC_DIR = "templates/caller-repo";
export const DEFAULT_STARTER_OUT_DIR = "dist/caller-repo";

/**
 * Single source-of-truth mapping between template sources under
 * `templates/caller-repo/{shared,parent,child}` (plus `scripts/cost-dashboard/main.ts`)
 * and generated outputs for:
 * - `parent`: parent repository starter set (13 files, generated into `dist/caller-repo/parent` or `--out`)
 * - `child`: child / standalone repository starter set (18 files, generated into `dist/caller-repo/child` or `--out`)
 * - `toheros`: committed `.github/**` shared caller workflows, scripts, and config in this repository (12 files)
 */
export const CALLER_TEMPLATE_MANIFEST = Object.freeze(
  [
    // 1. Identical across parent, child, and toheros (5 entries -> 15 outputs)
    {
      sourceKind: "file",
      source: "shared/.github/ISSUE_TEMPLATE/config.yml",
      outputRelPath: ".github/ISSUE_TEMPLATE/config.yml",
      targets: Object.freeze(["parent", "child", "toheros"]),
      executable: false,
      category: "shared-all",
    },
    {
      sourceKind: "cost-dashboard-bundle",
      source: "scripts/cost-dashboard/main.ts",
      outputRelPath: ".github/scripts/cost-dashboard.sh",
      targets: Object.freeze(["parent", "child", "toheros"]),
      executable: true,
      category: "shared-all",
    },
    {
      sourceKind: "file",
      source: "shared/.github/scripts/setup-board.sh",
      outputRelPath: ".github/scripts/setup-board.sh",
      targets: Object.freeze(["parent", "child", "toheros"]),
      executable: true,
      category: "shared-all",
    },
    {
      sourceKind: "file",
      source: "shared/.github/workflows/board-sync.yml",
      outputRelPath: ".github/workflows/board-sync.yml",
      targets: Object.freeze(["parent", "child", "toheros"]),
      executable: false,
      category: "shared-all",
    },
    {
      sourceKind: "file",
      source: "shared/.github/workflows/issue-write-spec.yml",
      outputRelPath: ".github/workflows/issue-write-spec.yml",
      targets: Object.freeze(["parent", "child", "toheros"]),
      executable: false,
      category: "shared-all",
    },

    // 2. Identical across parent and child starter sets (5 entries -> 10 outputs; total 10 parent==child files with group 1)
    {
      sourceKind: "file",
      source: "shared/.github/ISSUE_TEMPLATE/task-spec.en.md",
      outputRelPath: ".github/ISSUE_TEMPLATE/task-spec.en.md",
      targets: Object.freeze(["parent", "child"]),
      executable: false,
      category: "shared-parent-child",
    },
    {
      sourceKind: "file",
      source: "shared/.github/ISSUE_TEMPLATE/task-spec.md",
      outputRelPath: ".github/ISSUE_TEMPLATE/task-spec.md",
      targets: Object.freeze(["parent", "child"]),
      executable: false,
      category: "shared-parent-child",
    },
    {
      sourceKind: "file",
      source: "shared/.github/scripts/setup-labels.sh",
      outputRelPath: ".github/scripts/setup-labels.sh",
      targets: Object.freeze(["parent", "child"]),
      executable: true,
      category: "shared-parent-child",
    },
    {
      sourceKind: "file",
      source: "shared/.github/scripts/smoke-test.sh",
      outputRelPath: ".github/scripts/smoke-test.sh",
      targets: Object.freeze(["parent", "child"]),
      executable: true,
      category: "shared-parent-child",
    },
    {
      sourceKind: "file",
      source: "shared/CLAUDE.md",
      outputRelPath: "CLAUDE.md",
      targets: Object.freeze(["parent", "child"]),
      executable: false,
      category: "shared-parent-child",
    },

    // 3. Identical across child starter and toheros caller workflows (6 entries -> 12 outputs; +2 in group 1 +1 issue-decompose-project.yml below = 9 workflows)
    {
      sourceKind: "file",
      source: "child/.github/workflows/issue-implement.yml",
      outputRelPath: ".github/workflows/issue-implement.yml",
      targets: Object.freeze(["child", "toheros"]),
      executable: false,
      category: "shared-child-toheros",
    },
    {
      sourceKind: "file",
      source: "child/.github/workflows/pr-auto-merge.yml",
      outputRelPath: ".github/workflows/pr-auto-merge.yml",
      targets: Object.freeze(["child", "toheros"]),
      executable: false,
      category: "shared-child-toheros",
    },
    {
      sourceKind: "file",
      source: "child/.github/workflows/pr-review.yml",
      outputRelPath: ".github/workflows/pr-review.yml",
      targets: Object.freeze(["child", "toheros"]),
      executable: false,
      category: "shared-child-toheros",
    },
    {
      sourceKind: "file",
      source: "child/.github/workflows/pr-revise.yml",
      outputRelPath: ".github/workflows/pr-revise.yml",
      targets: Object.freeze(["child", "toheros"]),
      executable: false,
      category: "shared-child-toheros",
    },
    {
      sourceKind: "file",
      source: "child/.github/workflows/release-deploy.yml",
      outputRelPath: ".github/workflows/release-deploy.yml",
      targets: Object.freeze(["child", "toheros"]),
      executable: false,
      category: "shared-child-toheros",
    },
    {
      sourceKind: "file",
      source: "child/.github/workflows/release-promote.yml",
      outputRelPath: ".github/workflows/release-promote.yml",
      targets: Object.freeze(["child", "toheros"]),
      executable: false,
      category: "shared-child-toheros",
    },

    // 4. Single-target file (exists only in parent starter: 1 entry -> 1 output)
    {
      sourceKind: "file",
      source: "parent/.github/workflows/issue-decompose-group.yml",
      outputRelPath: ".github/workflows/issue-decompose-group.yml",
      targets: Object.freeze(["parent"]),
      executable: false,
      category: "single-target",
    },

    // 5. Same-name files with role-specific differences between parent and child (2 pairs = 4 entries -> 5 outputs)
    {
      sourceKind: "file",
      source: "parent/.github/workflows/issue-decompose-project.yml",
      outputRelPath: ".github/workflows/issue-decompose-project.yml",
      targets: Object.freeze(["parent"]),
      executable: false,
      category: "same-name-diff",
    },
    {
      sourceKind: "file",
      source: "child/.github/workflows/issue-decompose-project.yml",
      outputRelPath: ".github/workflows/issue-decompose-project.yml",
      targets: Object.freeze(["child", "toheros"]),
      executable: false,
      category: "same-name-diff",
    },
    {
      sourceKind: "file",
      source: "parent/.github/toheros.config.json",
      outputRelPath: ".github/toheros.config.json",
      targets: Object.freeze(["parent"]),
      executable: false,
      category: "same-name-diff",
    },
    {
      sourceKind: "file",
      source: "child/.github/toheros.config.json",
      outputRelPath: ".github/toheros.config.json",
      targets: Object.freeze(["child"]),
      executable: false,
      category: "same-name-diff",
    },
  ].map((entry) => Object.freeze(entry)),
);

/**
 * Explicit catalog of non-target files in `toheros` that are intentionally
 * excluded from starter template generation, along with reasons.
 */
export const EXCLUDED_TEMPLATE_PATHS = Object.freeze(
  [
    {
      path: ".github/workflows/reusable-board-sync.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-issue-decompose-group.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-issue-decompose-project.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-issue-implement.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-issue-write-spec.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-pr-auto-merge.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-pr-review.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-pr-revise.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-release-deploy.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/workflows/reusable-release-promote.yml",
      kind: "engine-reusable-workflow",
      reason: "workflow_call で提供するエンジン本体のため生成対象外",
    },
    {
      path: ".github/actions/archive-engine/action.yml",
      kind: "engine-composite-action",
      reason:
        "reusable workflow 内部の composite action（エンジン本体）のため生成対象外",
    },
    {
      path: ".github/actions/prepare-isolated-stage/action.yml",
      kind: "engine-composite-action",
      reason:
        "reusable workflow 内部の composite action（エンジン本体）のため生成対象外",
    },
    {
      path: ".github/actions/prepare-trusted-stage/action.yml",
      kind: "engine-composite-action",
      reason:
        "reusable workflow 内部の composite action（エンジン本体）のため生成対象外",
    },
    {
      path: ".github/actions/run-stage/action.yml",
      kind: "engine-composite-action",
      reason:
        "reusable workflow 内部の composite action（エンジン本体）のため生成対象外",
    },
    {
      path: ".github/workflows/check-develop-base.yml",
      kind: "toheros-own-ci-workflow",
      reason:
        "toheros リポジトリ固有のブランチ保護検査 CI であり導入先テンプレートではないため生成対象外",
    },
    {
      path: ".github/workflows/check-release-version.yml",
      kind: "toheros-own-ci-workflow",
      reason:
        "toheros リポジトリ固有のリリース版数検査 CI（Dependabot 更新対象）のため生成対象外",
    },
    {
      path: ".github/workflows/lint.yml",
      kind: "toheros-own-ci-workflow",
      reason:
        "toheros リポジトリ固有の Lint CI（Dependabot 更新対象）のため生成対象外",
    },
    {
      path: ".github/workflows/release.yml",
      kind: "toheros-own-ci-workflow",
      reason:
        "toheros リポジトリ固有の GitHub Release 作成ワークフロー（Dependabot 更新対象）のため生成対象外",
    },
    {
      path: ".github/workflows/test.yml",
      kind: "toheros-own-ci-workflow",
      reason:
        "toheros リポジトリ固有の単体テスト CI（Dependabot 更新対象）のため生成対象外",
    },
    {
      path: ".github/workflows/translate-readme.yml",
      kind: "toheros-own-ci-workflow",
      reason:
        "toheros リポジトリ固有の README 自動翻訳ワークフロー（Dependabot 更新対象）のため生成対象外",
    },
    {
      path: ".github/workflows/typecheck.yml",
      kind: "toheros-own-ci-workflow",
      reason:
        "toheros リポジトリ固有の型チェック CI（Dependabot 更新対象）のため生成対象外",
    },
    {
      path: ".github/dependabot.yml",
      kind: "toheros-own-ci-workflow",
      reason: "toheros リポジトリ固有の Dependabot 設定のため生成対象外",
    },
    {
      path: "CLAUDE.md",
      kind: "toheros-own-repo-config",
      reason:
        "toheros エンジン自身の開発規約（プロダクト固有設定）のため生成対象外",
    },
    {
      path: ".github/toheros.config.json",
      kind: "toheros-own-repo-config",
      reason: "toheros 自身のドッグフーディング実運用設定のため生成対象外",
    },
    {
      path: ".github/scripts/smoke-test.sh",
      kind: "toheros-own-repo-config",
      reason:
        "toheros 自身の pnpm 型チェック・テスト検証用スモークテストのため生成対象外",
    },
    {
      path: ".github/scripts/setup-labels.sh",
      kind: "toheros-own-repo-config",
      reason: "toheros 自身の設定参照付きラベル作成スクリプトのため生成対象外",
    },
    {
      path: ".github/ISSUE_TEMPLATE/task-spec.md",
      kind: "toheros-own-repo-config",
      reason: "toheros 自身の Issue テンプレートのため生成対象外",
    },
  ].map((entry) => Object.freeze(entry)),
);

function toPosixPath(filePath) {
  return filePath.replaceAll("\\", "/");
}

function walkRelativeFiles(dir, baseDir = dir) {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkRelativeFiles(full, baseDir));
    } else if (entry.isFile()) {
      results.push(toPosixPath(relative(baseDir, full)));
    }
  }
  return results.sort();
}

let cachedDefaultRepoCostDashboardPromise = null;

async function resolveCostDashboardBuffer(repoRoot) {
  const hasLocalDashboardSource = existsSync(
    join(repoRoot, "scripts", "cost-dashboard", "main.ts"),
  );
  if (!hasLocalDashboardSource || repoRoot === REPO_ROOT) {
    if (!cachedDefaultRepoCostDashboardPromise) {
      cachedDefaultRepoCostDashboardPromise = buildCostDashboardScript({
        repoRoot: REPO_ROOT,
      }).then((text) => Buffer.from(text, "utf8"));
    }
    return cachedDefaultRepoCostDashboardPromise;
  }
  const text = await buildCostDashboardScript({ repoRoot });
  return Buffer.from(text, "utf8");
}

function resolveManifestEntryPaths(repoRoot, srcRoot, entry) {
  if (entry.sourceKind === "cost-dashboard-bundle") {
    const hasLocal = existsSync(join(repoRoot, entry.source));
    return {
      repoRelSourcePath: entry.source,
      absSourcePath: join(hasLocal ? repoRoot : REPO_ROOT, entry.source),
    };
  }
  return {
    repoRelSourcePath: posix.join(CALLER_TEMPLATE_SRC_DIR, entry.source),
    absSourcePath: join(srcRoot, entry.source),
  };
}

function resolveOutputDestination(
  repoRoot,
  starterOutAbs,
  target,
  outputRelPath,
) {
  if (target === "toheros") {
    return {
      absOutputPath: join(repoRoot, outputRelPath),
      displayPath: outputRelPath,
    };
  }
  if (target === "parent" || target === "child") {
    const absOutputPath = join(starterOutAbs, target, outputRelPath);
    const relToRepo = toPosixPath(relative(repoRoot, absOutputPath));
    const displayPath =
      relToRepo && !relToRepo.startsWith("..") ? relToRepo : absOutputPath;
    return { absOutputPath, displayPath };
  }
  throw new Error(`Unknown caller template target: ${String(target)}`);
}

/**
 * Builds an in-memory generation plan for all 43 template outputs
 * (12 `toheros` repo outputs + 13 `parent` starter outputs + 18 `child` starter outputs).
 */
export async function buildCallerTemplatePlan(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const srcRoot = join(repoRoot, CALLER_TEMPLATE_SRC_DIR);
  const starterOutAbs = resolve(
    repoRoot,
    options.starterOutDir ?? DEFAULT_STARTER_OUT_DIR,
  );
  const manifest = options.manifest ?? CALLER_TEMPLATE_MANIFEST;

  const registeredFileSources = new Set();
  const seenSources = new Set();
  const byTargetAndRelPath = new Map();
  const outputs = [];

  for (const entry of manifest) {
    const sourceKey = `${entry.sourceKind}:${entry.source}`;
    if (seenSources.has(sourceKey)) {
      throw new Error(
        `Duplicate source in CALLER_TEMPLATE_MANIFEST: ${entry.source}`,
      );
    }
    seenSources.add(sourceKey);
    if (entry.sourceKind === "file") {
      registeredFileSources.add(entry.source);
    }

    const { repoRelSourcePath, absSourcePath } = resolveManifestEntryPaths(
      repoRoot,
      srcRoot,
      entry,
    );
    if (!existsSync(absSourcePath)) {
      throw new Error(
        `Missing caller template source file: ${repoRelSourcePath}`,
      );
    }
    const contentBuffer =
      entry.sourceKind === "cost-dashboard-bundle"
        ? await resolveCostDashboardBuffer(repoRoot)
        : readFileSync(absSourcePath);

    for (const target of entry.targets) {
      const targetKey = `${target}:${entry.outputRelPath}`;
      if (byTargetAndRelPath.has(targetKey)) {
        throw new Error(
          `Duplicate output mapping in CALLER_TEMPLATE_MANIFEST: ${targetKey}`,
        );
      }
      const { absOutputPath, displayPath } = resolveOutputDestination(
        repoRoot,
        starterOutAbs,
        target,
        entry.outputRelPath,
      );
      const planItem = Object.freeze({
        sourceKind: entry.sourceKind,
        source: entry.source,
        repoRelSourcePath,
        absSourcePath,
        target,
        outputRelPath: entry.outputRelPath,
        displayPath,
        absOutputPath,
        executable: Boolean(entry.executable),
        category: entry.category,
        contentBuffer,
      });
      outputs.push(planItem);
      byTargetAndRelPath.set(targetKey, planItem);
    }
  }

  const actualSourceFiles = walkRelativeFiles(srcRoot);
  const unregisteredSources = actualSourceFiles
    .filter((rel) => !registeredFileSources.has(rel))
    .map((rel) => posix.join(CALLER_TEMPLATE_SRC_DIR, rel));

  return {
    repoRoot,
    srcRoot,
    starterOutAbs,
    outputs,
    byTargetAndRelPath,
    unregisteredSources,
  };
}

function findManifestEntry(target, outputRelPath, manifest) {
  const normalized = toPosixPath(outputRelPath).replace(/^\.\//, "");
  for (const entry of manifest) {
    if (entry.outputRelPath === normalized && entry.targets.includes(target)) {
      return { entry, normalized };
    }
  }
  return null;
}

export function getExpectedStarterFileBuffer(
  target,
  outputRelPath,
  options = {},
) {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const manifest = options.manifest ?? CALLER_TEMPLATE_MANIFEST;
  const found = findManifestEntry(target, outputRelPath, manifest);
  if (!found) {
    throw new Error(
      `No caller template mapping for target="${target}" path="${outputRelPath}"`,
    );
  }
  if (found.entry.sourceKind === "cost-dashboard-bundle") {
    throw new Error(
      `Use await getExpectedStarterFileTextAsync("${target}", "${found.normalized}") for esbuild-bundled cost-dashboard.sh`,
    );
  }
  return readFileSync(
    join(repoRoot, CALLER_TEMPLATE_SRC_DIR, found.entry.source),
  );
}

export function getExpectedStarterFileText(
  target,
  outputRelPath,
  options = {},
) {
  return getExpectedStarterFileBuffer(target, outputRelPath, options).toString(
    "utf8",
  );
}

export async function getExpectedStarterFileTextAsync(
  target,
  outputRelPath,
  options = {},
) {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const manifest = options.manifest ?? CALLER_TEMPLATE_MANIFEST;
  const found = findManifestEntry(target, outputRelPath, manifest);
  if (!found) {
    throw new Error(
      `No caller template mapping for target="${target}" path="${outputRelPath}"`,
    );
  }
  if (found.entry.sourceKind === "cost-dashboard-bundle") {
    const buf = await resolveCostDashboardBuffer(repoRoot);
    return buf.toString("utf8");
  }
  return readFileSync(
    join(repoRoot, CALLER_TEMPLATE_SRC_DIR, found.entry.source),
    "utf8",
  );
}

/**
 * Convenience lookup for committed `toheros` repo outputs (e.g. `.github/workflows/issue-write-spec.yml`).
 */
export function getExpectedCallerTemplateText(repoRelOutputPath, options = {}) {
  return getExpectedStarterFileText("toheros", repoRelOutputPath, options);
}

export async function getExpectedCallerTemplateTextAsync(
  repoRelOutputPath,
  options = {},
) {
  return getExpectedStarterFileTextAsync("toheros", repoRelOutputPath, options);
}

/**
 * Verifies committed `toheros` outputs (12 files) and source registry integrity
 * (plus generated `parent` / `child` starter directories when `options.starterOutDir` is provided)
 * without mutating the working tree.
 */
export async function verifyCallerTemplates(options = {}) {
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);
  const srcRoot = join(repoRoot, CALLER_TEMPLATE_SRC_DIR);
  const manifest = options.manifest ?? CALLER_TEMPLATE_MANIFEST;
  const verifyStarters = Boolean(options.starterOutDir);
  const starterOutAbs = verifyStarters
    ? resolve(repoRoot, options.starterOutDir)
    : join(repoRoot, DEFAULT_STARTER_OUT_DIR);
  const targetsToVerify = verifyStarters
    ? ["toheros", "parent", "child"]
    : ["toheros"];
  const discrepancies = [];

  if (!existsSync(srcRoot)) {
    return {
      ok: false,
      checkedCount: 0,
      discrepancies: [
        {
          path: CALLER_TEMPLATE_SRC_DIR,
          reason: "missing template source directory",
        },
      ],
    };
  }

  const registeredFileSources = new Set();
  const expectedStarterPaths = { parent: new Set(), child: new Set() };
  let checkedCount = 0;

  for (const entry of manifest) {
    if (entry.sourceKind === "file") {
      registeredFileSources.add(entry.source);
    }
    const { repoRelSourcePath, absSourcePath } = resolveManifestEntryPaths(
      repoRoot,
      srcRoot,
      entry,
    );
    const activeTargets = entry.targets.filter((t) =>
      targetsToVerify.includes(t),
    );
    if (!existsSync(absSourcePath)) {
      discrepancies.push({
        path: repoRelSourcePath,
        reason: "missing template source file",
      });
      continue;
    }
    if (activeTargets.length === 0) continue;

    const expectedBuffer =
      entry.sourceKind === "cost-dashboard-bundle"
        ? await resolveCostDashboardBuffer(repoRoot)
        : readFileSync(absSourcePath);

    for (const target of activeTargets) {
      checkedCount++;
      if (target === "parent" || target === "child") {
        expectedStarterPaths[target].add(entry.outputRelPath);
      }
      const { absOutputPath, displayPath } = resolveOutputDestination(
        repoRoot,
        starterOutAbs,
        target,
        entry.outputRelPath,
      );

      if (!existsSync(absOutputPath)) {
        discrepancies.push({
          path: displayPath,
          reason: `missing generated output (source: ${repoRelSourcePath})`,
        });
        continue;
      }

      const actualBuffer = readFileSync(absOutputPath);
      if (Buffer.compare(actualBuffer, expectedBuffer) !== 0) {
        discrepancies.push({
          path: displayPath,
          reason: `content differs from generated output (source: ${repoRelSourcePath})`,
        });
        continue;
      }

      if (
        entry.executable &&
        process.platform !== "win32" &&
        (statSync(absOutputPath).mode & 0o111) === 0
      ) {
        discrepancies.push({
          path: displayPath,
          reason: `missing executable permission bit (source: ${repoRelSourcePath})`,
        });
      }
    }
  }

  for (const rel of walkRelativeFiles(srcRoot)) {
    if (!registeredFileSources.has(rel)) {
      discrepancies.push({
        path: posix.join(CALLER_TEMPLATE_SRC_DIR, rel),
        reason:
          "unregistered or duplicate file in templates/caller-repo not listed in CALLER_TEMPLATE_MANIFEST",
      });
    }
  }

  if (verifyStarters) {
    for (const role of ["parent", "child"]) {
      const roleDir = join(starterOutAbs, role);
      for (const rel of walkRelativeFiles(roleDir)) {
        if (!expectedStarterPaths[role].has(rel)) {
          const { displayPath } = resolveOutputDestination(
            repoRoot,
            starterOutAbs,
            role,
            rel,
          );
          discrepancies.push({
            path: displayPath,
            reason: "unexpected extra file in generated starter directory",
          });
        }
      }
    }
  }

  return {
    ok: discrepancies.length === 0,
    checkedCount,
    discrepancies,
  };
}

function removeEmptyDirectories(dir, stopAt) {
  let current = dir;
  while (current !== stopAt && current.startsWith(`${stopAt}/`)) {
    if (!existsSync(current) || readdirSync(current).length > 0) break;
    rmSync(current, { recursive: true, force: true });
    current = dirname(current);
  }
}

function cleanStaleFilesInDirectory(targetDir, expectedRelPaths) {
  if (!existsSync(targetDir)) return;
  for (const rel of walkRelativeFiles(targetDir)) {
    if (!expectedRelPaths.has(rel)) {
      const staleAbs = join(targetDir, rel);
      unlinkSync(staleAbs);
      removeEmptyDirectories(dirname(staleAbs), targetDir);
    }
  }
}

function writeBufferIfChanged(absOutputPath, contentBuffer, executable) {
  mkdirSync(dirname(absOutputPath), { recursive: true });
  const needsWrite =
    !existsSync(absOutputPath) ||
    Buffer.compare(readFileSync(absOutputPath), contentBuffer) !== 0;
  if (needsWrite) {
    writeFileSync(absOutputPath, contentBuffer);
  }
  if (executable) {
    chmodSync(absOutputPath, 0o755);
  }
}

/**
 * Generates a single role starter set (`parent`: 13 files or `child`: 18 files)
 * directly into `outDir` (cleaning any stale extra files in `outDir`).
 */
export async function writeStarterBundle(options) {
  const role = options?.role;
  if (role !== "parent" && role !== "child") {
    throw new Error(
      `Invalid starter role '${String(role)}' (expected 'parent' or 'child')`,
    );
  }
  if (!options?.outDir) {
    throw new Error("writeStarterBundle requires outDir");
  }
  const outDir = resolve(options.outDir);
  const plan = await buildCallerTemplatePlan({
    repoRoot: options.repoRoot,
    manifest: options.manifest,
  });
  if (plan.unregisteredSources.length > 0) {
    throw new Error(
      `Unregistered template source files: ${plan.unregisteredSources.join(", ")}`,
    );
  }

  const roleItems = plan.outputs.filter((item) => item.target === role);
  cleanStaleFilesInDirectory(
    outDir,
    new Set(roleItems.map((item) => item.outputRelPath)),
  );

  const outputPaths = [];
  for (const item of roleItems) {
    const dest = join(outDir, item.outputRelPath);
    writeBufferIfChanged(dest, item.contentBuffer, item.executable);
    outputPaths.push(dest);
  }
  return { role, outDir, outputCount: outputPaths.length, outputPaths };
}

/**
 * Generates committed `toheros` outputs (12 files in `.github/**`) and, unless
 * `skipStarters` is true, also generates both `parent` (13 files) and `child`
 * (18 files) starter bundles under `starterOutDir` (default `dist/caller-repo`).
 * Non-target files in `toheros` are never touched or deleted.
 */
export async function writeCallerTemplates(options = {}) {
  const skipStarters = Boolean(options.skipStarters);
  const plan = await buildCallerTemplatePlan(options);
  if (plan.unregisteredSources.length > 0) {
    throw new Error(
      `Unregistered template source files: ${plan.unregisteredSources.join(", ")}`,
    );
  }

  if (!skipStarters) {
    for (const role of ["parent", "child"]) {
      const roleItems = plan.outputs.filter((item) => item.target === role);
      cleanStaleFilesInDirectory(
        join(plan.starterOutAbs, role),
        new Set(roleItems.map((item) => item.outputRelPath)),
      );
    }
  }

  const activeItems = skipStarters
    ? plan.outputs.filter((item) => item.target === "toheros")
    : plan.outputs;

  const outputPaths = [];
  for (const item of activeItems) {
    writeBufferIfChanged(
      item.absOutputPath,
      item.contentBuffer,
      item.executable,
    );
    outputPaths.push(item.absOutputPath);
  }

  return {
    starterOutDir: skipStarters ? null : plan.starterOutAbs,
    outputCount: outputPaths.length,
    outputPaths,
  };
}

/**
 * Atomically updates `<engineRepoSlug>/.github/workflows/reusable-*.yml@<40-char SHA> # <vX.Y.Z>`
 * across all 11 workflow source files in `templates/caller-repo/{shared,parent,child}/`
 * and regenerates outputs, keeping sources and `.github/workflows/` in sync during release C2.
 */
export async function pinEngineRefInCallerTemplates(options) {
  const repoRoot = resolve(options?.repoRoot ?? REPO_ROOT);
  const sha = String(options?.sha ?? "")
    .trim()
    .toLowerCase();
  const tag = String(options?.tag ?? "").trim();
  const engineRepoSlug = String(
    options?.engineRepoSlug ?? "mamepon-developers/toheros",
  ).trim();

  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error(
      `Invalid engine commit SHA '${options?.sha ?? ""}' (expected 40 lowercase hex chars)`,
    );
  }
  if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tag)) {
    throw new Error(
      `Invalid release tag '${tag}' (expected vX.Y.Z or vX.Y.Z-prerelease)`,
    );
  }

  const escapedSlug = engineRepoSlug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const reusablePathsGroup = EXCLUDED_TEMPLATE_PATHS.filter(
    (e) => e.kind === "engine-reusable-workflow",
  )
    .map((e) => e.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const pinPattern = new RegExp(
    `(${escapedSlug}/(?:${reusablePathsGroup}))@[0-9a-f]{40} # v\\S+`,
    "g",
  );

  const srcRoot = join(repoRoot, CALLER_TEMPLATE_SRC_DIR);
  const manifest = options?.manifest ?? CALLER_TEMPLATE_MANIFEST;
  const updatedSourcePaths = [];

  for (const entry of manifest) {
    if (
      entry.sourceKind !== "file" ||
      !entry.outputRelPath.startsWith(".github/workflows/")
    ) {
      continue;
    }
    const absSourcePath = join(srcRoot, entry.source);
    const original = readFileSync(absSourcePath, "utf8");
    if (!original.match(pinPattern)) {
      throw new Error(
        `No engine reusable workflow pin found in ${posix.join(CALLER_TEMPLATE_SRC_DIR, entry.source)}`,
      );
    }
    const updated = original.replace(pinPattern, `$1@${sha} # ${tag}`);
    if (updated !== original) {
      writeFileSync(absSourcePath, updated, "utf8");
    }
    updatedSourcePaths.push(posix.join(CALLER_TEMPLATE_SRC_DIR, entry.source));
  }

  const written = await writeCallerTemplates({
    repoRoot,
    manifest,
    starterOutDir: options?.starterOutDir,
    skipStarters: options?.skipStarters,
  });
  return {
    sha,
    tag,
    updatedSourcePaths,
    outputCount: written.outputCount,
  };
}

const isMain =
  Boolean(process.argv[1]) &&
  existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

function parseCliArgs(rawArgs) {
  let repoRoot;
  let role;
  let outDir;
  let starterOutDir;
  const positional = [];

  const takeValue = (flag, index) => {
    const val = rawArgs[index + 1];
    if (!val) throw new Error(`${flag} requires a value`);
    return val;
  };

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === "--repo-root") {
      repoRoot = resolve(takeValue(arg, i));
      i++;
    } else if (arg.startsWith("--repo-root=")) {
      repoRoot = resolve(arg.slice("--repo-root=".length));
    } else if (arg === "--role") {
      role = takeValue(arg, i);
      i++;
    } else if (arg.startsWith("--role=")) {
      role = arg.slice("--role=".length);
    } else if (arg === "--out") {
      outDir = resolve(takeValue(arg, i));
      i++;
    } else if (arg.startsWith("--out=")) {
      outDir = resolve(arg.slice("--out=".length));
    } else if (arg === "--starter-out") {
      starterOutDir = resolve(takeValue(arg, i));
      i++;
    } else if (arg.startsWith("--starter-out=")) {
      starterOutDir = resolve(arg.slice("--starter-out=".length));
    } else {
      positional.push(arg);
    }
  }

  if (!repoRoot) {
    const cwd = process.cwd();
    repoRoot = existsSync(join(cwd, CALLER_TEMPLATE_SRC_DIR, "shared"))
      ? cwd
      : REPO_ROOT;
  }
  return { repoRoot, role, outDir, starterOutDir, args: positional };
}

if (isMain) {
  let parsed;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(
      `[build-caller-templates] ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  }
  const { repoRoot, role, outDir, starterOutDir, args } = parsed;

  if (args.length === 1 && args[0] === "--check") {
    const result = await verifyCallerTemplates({ repoRoot, starterOutDir });
    if (!result.ok) {
      for (const d of result.discrepancies) {
        console.error(
          `[build-caller-templates] Out of sync: ${d.path} (${d.reason})`,
        );
      }
      console.error(
        "[build-caller-templates] Run `pnpm build:templates` after editing `templates/caller-repo/`.",
      );
      process.exit(1);
    }
    console.log(
      `[build-caller-templates] All ${result.checkedCount} verified template files are up to date.`,
    );
  } else if (args[0] === "--pin-engine") {
    const [, sha, tag] = args;
    if (!sha || !tag || args.length !== 3) {
      console.error(
        "Usage: node scripts/build-caller-templates.mjs --pin-engine <40-char-sha> <vX.Y.Z>",
      );
      process.exit(1);
    }
    const res = await pinEngineRefInCallerTemplates({
      repoRoot,
      sha,
      tag,
      starterOutDir,
    });
    console.log(
      `[build-caller-templates] Pinned ${res.updatedSourcePaths.length} workflow sources to ${res.sha} (${res.tag}) and generated ${res.outputCount} files.`,
    );
  } else if (role || outDir) {
    if (args.length > 0 || !role || !outDir) {
      console.error(
        "Usage: node scripts/build-caller-templates.mjs --role <parent|child> --out <target-dir>",
      );
      process.exit(1);
    }
    const res = await writeStarterBundle({ repoRoot, role, outDir });
    console.log(
      `[build-caller-templates] Generated ${res.outputCount} '${res.role}' starter files into ${res.outDir}.`,
    );
  } else if (args.length > 0) {
    console.error(
      `[build-caller-templates] Unknown arguments: ${args.join(" ")}\nUsage: node scripts/build-caller-templates.mjs [--check | --role <parent|child> --out <dir> | --pin-engine <40-char-sha> <vX.Y.Z>] [--starter-out <dir>]`,
    );
    process.exit(1);
  } else {
    const res = await writeCallerTemplates({ repoRoot, starterOutDir });
    console.log(
      `[build-caller-templates] Generated ${res.outputCount} files (toheros .github/** + starter sets in ${res.starterOutDir}).`,
    );
  }
}
