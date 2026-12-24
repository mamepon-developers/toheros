import "reflect-metadata";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import {
  buildCallerTemplatePlan,
  CALLER_TEMPLATE_MANIFEST,
  CALLER_TEMPLATE_SRC_DIR,
  EXCLUDED_TEMPLATE_PATHS,
  pinEngineRefInCallerTemplates,
  verifyCallerTemplates,
  writeCallerTemplates,
  writeStarterBundle,
} from "../scripts/build-caller-templates.mjs";
import { WorkflowPinLogic } from "../src/logic/implement/WorkflowPinLogic.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const GENERATOR_SCRIPT = join(
  REPO_ROOT,
  "scripts",
  "build-caller-templates.mjs",
);
const BUILD_DASHBOARD_SCRIPT = join(
  REPO_ROOT,
  "scripts",
  "build-cost-dashboard.mjs",
);

interface BuildCostDashboardModule {
  writeCostDashboardScripts(options?: {
    repoRoot?: string;
    outputPaths?: readonly string[];
  }): Promise<{ content: string; outputPaths: readonly string[] }>;
}

const loadBuildDashboardModule = (): Promise<BuildCostDashboardModule> =>
  import(
    pathToFileURL(BUILD_DASHBOARD_SCRIPT).href
  ) as Promise<BuildCostDashboardModule>;

function walkRelFiles(dir: string, baseDir = dir): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkRelFiles(full, baseDir));
    } else if (entry.isFile()) {
      files.push(relative(baseDir, full).replaceAll("\\", "/"));
    }
  }
  return files.sort();
}

function createTemplateSandbox(): {
  readonly sandboxRoot: string;
  readonly starterOutDir: string;
  readonly cleanup: () => void;
} {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "caller-template-gen-"));
  for (const rel of [
    "templates/caller-repo",
    "templates/github",
    ".github",
    "CLAUDE.md",
  ]) {
    const src = join(REPO_ROOT, rel);
    const dst = join(sandboxRoot, rel);
    mkdirSync(dirname(dst), { recursive: true });
    cpSync(src, dst, { recursive: true });
  }
  return {
    sandboxRoot,
    starterOutDir: join(sandboxRoot, "dist", "caller-repo"),
    cleanup: () => rmSync(sandboxRoot, { recursive: true, force: true }),
  };
}

describe("親用・子用・toheros 用テンプレート共通生成・重複コピー廃止 (Issue #1370)", () => {
  it("templates/caller-repo/{shared,parent,child} に重複コピーが存在せず、分類（重複 10 個・9 個と重なり 2 個、1 つしかない 1 個、同名差分 2 組 4 個、対象外と理由）が単一マニフェストに網羅されている", () => {
    assert.equal(CALLER_TEMPLATE_MANIFEST.length, 21);

    // templates/caller-repo/ には重複のない静的元ファイル 20 個（shared 9 + child 8 + parent 3）のみが存在し、cost-dashboard.sh のバンドル重複を持たない
    const srcFilesOnDisk = walkRelFiles(
      join(REPO_ROOT, CALLER_TEMPLATE_SRC_DIR),
    );
    assert.equal(srcFilesOnDisk.length, 20);
    assert.equal(
      srcFilesOnDisk.filter((f) => f.startsWith("shared/")).length,
      9,
    );
    assert.equal(
      srcFilesOnDisk.filter((f) => f.startsWith("child/")).length,
      8,
    );
    assert.equal(
      srcFilesOnDisk.filter((f) => f.startsWith("parent/")).length,
      3,
    );
    assert.equal(
      srcFilesOnDisk.some((f) => f.endsWith("cost-dashboard.sh")),
      false,
    );

    // shared にあるファイルが parent/ や child/ に重複残存していないこと
    const sharedRelSet = new Set(
      srcFilesOnDisk
        .filter((f) => f.startsWith("shared/"))
        .map((f) => f.slice("shared/".length)),
    );
    for (const f of srcFilesOnDisk) {
      if (f.startsWith("child/")) {
        assert.equal(sharedRelSet.has(f.slice("child/".length)), false, f);
      }
      if (f.startsWith("parent/")) {
        assert.equal(sharedRelSet.has(f.slice("parent/".length)), false, f);
      }
    }

    // 1. 親用と子用で同一のファイル: 10 個
    const sharedParentChild = CALLER_TEMPLATE_MANIFEST.filter(
      (e) => e.targets.includes("parent") && e.targets.includes("child"),
    );
    assert.equal(sharedParentChild.length, 10);

    // 2. toheros 自身の .github/workflows と子用で同一のファイル: 9 個（うち親用とも重なるものが 2 個）
    const sharedChildToherosWorkflows = CALLER_TEMPLATE_MANIFEST.filter(
      (e) =>
        e.outputRelPath.startsWith(".github/workflows/") &&
        e.targets.includes("child") &&
        e.targets.includes("toheros"),
    );
    assert.equal(sharedChildToherosWorkflows.length, 9);
    const overlapWorkflows = sharedChildToherosWorkflows
      .filter((e) => e.targets.includes("parent"))
      .map((e) => e.outputRelPath)
      .sort();
    assert.deepEqual(overlapWorkflows, [
      ".github/workflows/board-sync.yml",
      ".github/workflows/issue-write-spec.yml",
    ]);

    // 3. 1 つしかないファイル: issue-decompose-group.yml
    const singleTargets = CALLER_TEMPLATE_MANIFEST.filter(
      (e) => e.category === "single-target",
    );
    assert.deepEqual(
      singleTargets.map((e) => ({
        source: e.source,
        targets: [...e.targets],
      })),
      [
        {
          source: "parent/.github/workflows/issue-decompose-group.yml",
          targets: ["parent"],
        },
      ],
    );

    // 4. 同名で差分があるファイル: issue-decompose-project.yml と toheros.config.json の 2 組（4 元ファイル）
    const sameNameDiffs = CALLER_TEMPLATE_MANIFEST.filter(
      (e) => e.category === "same-name-diff",
    );
    assert.equal(sameNameDiffs.length, 4);
    assert.deepEqual(
      [...new Set(sameNameDiffs.map((e) => e.outputRelPath))].sort(),
      [
        ".github/toheros.config.json",
        ".github/workflows/issue-decompose-project.yml",
      ],
    );

    // 5. 各出力先の件数（親用 13・子用 18・toheros 用 12 = 計 43）
    const countFor = (target: "parent" | "child" | "toheros") =>
      CALLER_TEMPLATE_MANIFEST.filter((e) => e.targets.includes(target)).length;
    assert.equal(countFor("parent"), 13);
    assert.equal(countFor("child"), 18);
    assert.equal(countFor("toheros"), 12);

    // 6. 生成対象外一覧: toheros 内の非生成 .github/** + ルート CLAUDE.md がすべて理由付きで網羅されている
    const generatedToherosPaths = new Set(
      CALLER_TEMPLATE_MANIFEST.filter((e) => e.targets.includes("toheros")).map(
        (e) => e.outputRelPath,
      ),
    );
    const excludedSet = new Set(EXCLUDED_TEMPLATE_PATHS.map((e) => e.path));
    for (const entry of EXCLUDED_TEMPLATE_PATHS) {
      assert.equal(
        generatedToherosPaths.has(entry.path),
        false,
        `${entry.path} must not be in both generated and excluded lists`,
      );
      assert.ok(entry.reason.length > 0, `${entry.path} must have a reason`);
      assert.equal(
        existsSync(join(REPO_ROOT, entry.path)),
        true,
        `excluded file ${entry.path} should exist in repo`,
      );
    }

    const allGithubAndClaudeFiles = [
      "CLAUDE.md",
      ...walkRelFiles(join(REPO_ROOT, ".github")).map(
        (rel) => `.github/${rel}`,
      ),
    ];
    for (const path of allGithubAndClaudeFiles) {
      assert.equal(
        generatedToherosPaths.has(path) || excludedSet.has(path),
        true,
        `${path} must be explicitly classified as either generated or excluded`,
      );
    }
  });

  it("コミット済みの toheros 出力 12 ファイルが元ファイルとバイト単位で一致し、生成ヘッダーが追加されていない", async () => {
    const verification = await verifyCallerTemplates({ repoRoot: REPO_ROOT });
    assert.equal(
      verification.ok,
      true,
      `Expected clean verification, got: ${JSON.stringify(verification.discrepancies)}`,
    );
    assert.equal(verification.checkedCount, 12);

    const plan = await buildCallerTemplatePlan({ repoRoot: REPO_ROOT });
    assert.deepEqual(plan.unregisteredSources, []);
    for (const item of plan.outputs.filter((o) => o.target === "toheros")) {
      const actual = readFileSync(item.absOutputPath);
      assert.equal(
        Buffer.compare(actual, item.contentBuffer),
        0,
        `${item.displayPath} must match ${item.repoRelSourcePath} byte-for-byte`,
      );
      if (item.outputRelPath.startsWith(".github/workflows/")) {
        assert.doesNotMatch(
          actual.toString("utf8"),
          /Generated by|Do not edit by hand|自動生成/i,
          `${item.displayPath} must not contain a generated header`,
        );
      }
    }

    const cliCheck = spawnSync(
      process.execPath,
      [GENERATOR_SCRIPT, "--check"],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
      },
    );
    assert.equal(cliCheck.status, 0, cliCheck.stderr);
  });

  it("生成コマンド（全体生成および --role parent|child --out）を 2 回続けて実行しても冪等で差分が出ず、生成対象外のファイルは変更・削除されない", async () => {
    const { sandboxRoot, starterOutDir, cleanup } = createTemplateSandbox();
    try {
      const extraNonTarget = join(
        sandboxRoot,
        ".github",
        "workflows",
        "custom-local-only.yml",
      );
      writeFileSync(extraNonTarget, "name: Custom\n", "utf8");

      const excludedSnapshots = new Map<string, Buffer>();
      for (const entry of EXCLUDED_TEMPLATE_PATHS) {
        excludedSnapshots.set(
          entry.path,
          readFileSync(join(sandboxRoot, entry.path)),
        );
      }

      const firstRun = await writeCallerTemplates({
        repoRoot: sandboxRoot,
        starterOutDir,
      });
      assert.equal(firstRun.outputCount, 43);
      assert.equal(walkRelFiles(join(starterOutDir, "parent")).length, 13);
      assert.equal(walkRelFiles(join(starterOutDir, "child")).length, 18);

      const afterFirstSnapshots = new Map<string, Buffer>();
      for (const outPath of firstRun.outputPaths) {
        afterFirstSnapshots.set(outPath, readFileSync(outPath));
      }

      const secondRun = await writeCallerTemplates({
        repoRoot: sandboxRoot,
        starterOutDir,
      });
      assert.equal(secondRun.outputCount, 43);

      for (const outPath of secondRun.outputPaths) {
        assert.equal(
          Buffer.compare(
            readFileSync(outPath),
            afterFirstSnapshots.get(outPath) ?? Buffer.alloc(0),
          ),
          0,
          `Second run must produce zero diff for ${outPath}`,
        );
      }

      const fullVerify = await verifyCallerTemplates({
        repoRoot: sandboxRoot,
        starterOutDir,
      });
      assert.equal(fullVerify.ok, true);
      assert.equal(fullVerify.checkedCount, 43);

      // 単一ロール書き出し（writeStarterBundle / --role --out）
      const customChildOut = join(sandboxRoot, "out-child");
      const bundleRes = await writeStarterBundle({
        repoRoot: sandboxRoot,
        role: "child",
        outDir: customChildOut,
      });
      assert.equal(bundleRes.outputCount, 18);
      assert.equal(walkRelFiles(customChildOut).length, 18);

      // 生成対象外ファイルが変更・削除されていないこと
      assert.equal(readFileSync(extraNonTarget, "utf8"), "name: Custom\n");
      for (const [relPath, beforeBuf] of excludedSnapshots) {
        const abs = join(sandboxRoot, relPath);
        assert.equal(existsSync(abs), true, `${relPath} must not be deleted`);
        assert.equal(
          Buffer.compare(readFileSync(abs), beforeBuf),
          0,
          `${relPath} must not be modified`,
        );
      }
    } finally {
      cleanup();
    }
  });

  it("重複ファイルの元ファイルを 1 つ修正して生成を 1 回実行すると、parent・child・toheros の全出力先に反映される", async () => {
    const { sandboxRoot, starterOutDir, cleanup } = createTemplateSandbox();
    try {
      await writeCallerTemplates({ repoRoot: sandboxRoot, starterOutDir });

      const sharedSource = join(
        sandboxRoot,
        CALLER_TEMPLATE_SRC_DIR,
        "shared/.github/workflows/board-sync.yml",
      );
      const updatedYaml = `${readFileSync(sharedSource, "utf8")}# propagation-marker\n`;
      writeFileSync(sharedSource, updatedYaml, "utf8");

      // 再生成前は一致検査が失敗し、3 つの出力先パスすべてが不整合として報告される
      const staleCheck = await verifyCallerTemplates({
        repoRoot: sandboxRoot,
        starterOutDir,
      });
      assert.equal(staleCheck.ok, false);
      assert.deepEqual(staleCheck.discrepancies.map((d) => d.path).sort(), [
        ".github/workflows/board-sync.yml",
        "dist/caller-repo/child/.github/workflows/board-sync.yml",
        "dist/caller-repo/parent/.github/workflows/board-sync.yml",
      ]);

      // 1 回の生成で 3 つの出力先すべてに反映される
      await writeCallerTemplates({ repoRoot: sandboxRoot, starterOutDir });
      assert.equal(
        (await verifyCallerTemplates({ repoRoot: sandboxRoot, starterOutDir }))
          .ok,
        true,
      );
      for (const outPath of [
        join(sandboxRoot, ".github/workflows/board-sync.yml"),
        join(starterOutDir, "child/.github/workflows/board-sync.yml"),
        join(starterOutDir, "parent/.github/workflows/board-sync.yml"),
      ]) {
        assert.equal(readFileSync(outPath, "utf8"), updatedYaml);
      }
    } finally {
      cleanup();
    }
  });

  it("出力先の手書き変更・出力先の削除・元ファイルのみの未生成変更・未登録重複ファイル混入で一致テストが失敗して該当パスを表示し、作業ツリーを一切書き換えない", async () => {
    const { sandboxRoot, starterOutDir, cleanup } = createTemplateSandbox();
    try {
      await writeCallerTemplates({ repoRoot: sandboxRoot, starterOutDir });

      // 1. コミット対象の toheros 出力ファイルを手で書き換えた場合
      const editedRel = ".github/workflows/pr-review.yml";
      const editedAbs = join(sandboxRoot, editedRel);
      const originalContent = readFileSync(editedAbs, "utf8");
      const tamperedContent = `${originalContent}# hand-edited\n`;
      writeFileSync(editedAbs, tamperedContent, "utf8");

      const editRes = await verifyCallerTemplates({ repoRoot: sandboxRoot });
      assert.equal(editRes.ok, false);
      assert.deepEqual(
        editRes.discrepancies.map((d) => d.path),
        [editedRel],
      );
      assert.equal(readFileSync(editedAbs, "utf8"), tamperedContent);

      const cliEditFail = spawnSync(
        process.execPath,
        [GENERATOR_SCRIPT, "--check"],
        { cwd: sandboxRoot, encoding: "utf8" },
      );
      assert.notEqual(cliEditFail.status, 0);
      assert.ok(
        cliEditFail.stderr.includes(editedRel),
        `stderr must report tampered path ${editedRel} (got: ${cliEditFail.stderr})`,
      );
      assert.equal(readFileSync(editedAbs, "utf8"), tamperedContent);

      writeFileSync(editedAbs, originalContent, "utf8");
      assert.equal(
        (await verifyCallerTemplates({ repoRoot: sandboxRoot })).ok,
        true,
      );

      // 2. 出力先のファイルを削除した場合
      const deletedRel = ".github/workflows/issue-write-spec.yml";
      const deletedAbs = join(sandboxRoot, deletedRel);
      unlinkSync(deletedAbs);

      const delRes = await verifyCallerTemplates({ repoRoot: sandboxRoot });
      assert.equal(delRes.ok, false);
      assert.deepEqual(
        delRes.discrepancies.map((d) => d.path),
        [deletedRel],
      );
      assert.equal(existsSync(deletedAbs), false);

      await writeCallerTemplates({ repoRoot: sandboxRoot, starterOutDir });
      assert.equal(existsSync(deletedAbs), true);
      assert.equal(
        (await verifyCallerTemplates({ repoRoot: sandboxRoot })).ok,
        true,
      );

      // 3. 元ファイルだけを変更して再生成していない場合
      const childWfSrc = join(
        sandboxRoot,
        CALLER_TEMPLATE_SRC_DIR,
        "child/.github/workflows/issue-implement.yml",
      );
      const originalImplOut = readFileSync(
        join(sandboxRoot, ".github/workflows/issue-implement.yml"),
        "utf8",
      );
      writeFileSync(childWfSrc, `${originalImplOut}# unregenerated\n`, "utf8");

      const unregeneratedRes = await verifyCallerTemplates({
        repoRoot: sandboxRoot,
      });
      assert.equal(unregeneratedRes.ok, false);
      assert.deepEqual(
        unregeneratedRes.discrepancies.map((d) => d.path),
        [".github/workflows/issue-implement.yml"],
      );
      assert.equal(
        readFileSync(
          join(sandboxRoot, ".github/workflows/issue-implement.yml"),
          "utf8",
        ),
        originalImplOut,
      );
      writeFileSync(childWfSrc, originalImplOut, "utf8");

      // 4. templates/caller-repo/ に未登録の重複ファイルが紛れ込んだ場合
      const dupPath = join(
        sandboxRoot,
        CALLER_TEMPLATE_SRC_DIR,
        "parent/CLAUDE.md",
      );
      writeFileSync(dupPath, "# duplicate\n", "utf8");
      const dupRes = await verifyCallerTemplates({ repoRoot: sandboxRoot });
      assert.equal(dupRes.ok, false);
      assert.deepEqual(
        dupRes.discrepancies.map((d) => d.path),
        ["templates/caller-repo/parent/CLAUDE.md"],
      );
    } finally {
      cleanup();
    }
  });

  it("自動更新処理（cost-dashboard 再生成・リリース時の SHA 一括更新・Dependabot 除外）を実行しても元ファイルと生成物の一致が保たれる", async () => {
    const { sandboxRoot, starterOutDir, cleanup } = createTemplateSandbox();
    try {
      for (const rel of ["core", "src", "scripts", "tsconfig.json"]) {
        cpSync(join(REPO_ROOT, rel), join(sandboxRoot, rel), {
          recursive: true,
        });
      }
      const dashboardEntry = join(
        sandboxRoot,
        "scripts",
        "cost-dashboard",
        "main.ts",
      );
      writeFileSync(
        dashboardEntry,
        `${readFileSync(dashboardEntry, "utf8")}\nexport const __SANDBOX_MARKER__ = 1;\n`,
        "utf8",
      );
      // 再生成前は .github/scripts/cost-dashboard.sh が不整合として検出される
      const staleDashboard = await verifyCallerTemplates({
        repoRoot: sandboxRoot,
      });
      assert.equal(staleDashboard.ok, false);
      assert.deepEqual(
        staleDashboard.discrepancies.map((d) => d.path),
        [".github/scripts/cost-dashboard.sh"],
      );

      // build-cost-dashboard.mjs 実行でコミット対象の .github/scripts/cost-dashboard.sh が更新され一致テストを通過する
      const { writeCostDashboardScripts } = await loadBuildDashboardModule();
      await writeCostDashboardScripts({ repoRoot: sandboxRoot });
      assert.equal(
        (await verifyCallerTemplates({ repoRoot: sandboxRoot })).ok,
        true,
      );

      // 2. リリース C2 のエンジン SHA 一括更新（--pin-engine）
      const newSha = "a".repeat(40);
      const newTag = "v9.8.7";
      const pinRes = await pinEngineRefInCallerTemplates({
        repoRoot: sandboxRoot,
        starterOutDir,
        sha: newSha,
        tag: newTag,
      });
      assert.equal(pinRes.updatedSourcePaths.length, 11);
      assert.equal(pinRes.outputCount, 43);
      assert.equal(
        (
          await verifyCallerTemplates({
            repoRoot: sandboxRoot,
            starterOutDir,
          })
        ).ok,
        true,
      );

      const pinLogic = new WorkflowPinLogic();
      const tagMap = new Map([[newTag, newSha]]);
      const plan = await buildCallerTemplatePlan({
        repoRoot: sandboxRoot,
        starterOutDir,
      });
      const wfOutputs = plan.outputs.filter((o) =>
        o.outputRelPath.startsWith(".github/workflows/"),
      );
      assert.equal(wfOutputs.length, 22);
      for (const wf of wfOutputs) {
        const verified = pinLogic.verifyPins(
          readFileSync(wf.absOutputPath, "utf8"),
          "mamepon-developers/toheros",
          tagMap,
        );
        assert.equal(
          verified.success,
          true,
          `${wf.displayPath} must pass WorkflowPinLogic after pinEngineRefInCallerTemplates`,
        );
      }

      // 3. Dependabot 設定が自己呼び出し reusable workflow の単独書き換えを抑止していること
      const dependabotYml = readFileSync(
        join(REPO_ROOT, ".github", "dependabot.yml"),
        "utf8",
      );
      assert.match(
        dependabotYml,
        /dependency-name:\s*"mamepon-developers\/toheros\*"/,
      );
    } finally {
      cleanup();
    }
  });
});
