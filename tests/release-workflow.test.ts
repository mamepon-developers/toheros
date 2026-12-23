import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  assertTagMatchesPackageVersion,
  extractChangelogSection,
} from "../scripts/release/changelog.ts";
import {
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");

describe("release.yml・package.json・docs/release.md の整合 (#1299)", () => {
  it("release.yml が v*.*.* タグ push トリガー・contents: write のみ・40 桁 SHA 固定・式展開排除を満たす", () => {
    const raw = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "release.yml"),
      "utf8",
    );
    const doc = parseWorkflowYaml(raw);

    const pushOn = doc.on?.push as YamlObject | undefined;
    assert.deepEqual(pushOn?.tags, ["v*.*.*"]);
    assert.deepEqual(doc.permissions, { contents: "write" });

    const job = doc.jobs?.release;
    assert.ok(job, "release ジョブが存在すること");
    assert.deepEqual(job.permissions, { contents: "write" });

    const steps = job.steps ?? [];
    const usesSteps = steps.filter((s) => typeof s.uses === "string");
    assert.ok(usesSteps.length >= 3);
    for (const step of usesSteps) {
      assert.match(
        String(step.uses),
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/,
        `third-party action は 40 桁 SHA で固定すること: ${step.uses}`,
      );
    }

    for (const step of steps) {
      if (typeof step.run === "string") {
        assert.doesNotMatch(
          step.run,
          /\$\{\{/,
          `run スクリプト内で GitHub 式を直接展開しないこと: ${step.name}`,
        );
      }
    }

    const validateIdx = steps.findIndex(
      (s) => s.name === "Validate Tag and CHANGELOG",
    );
    const notesIdx = steps.findIndex((s) => s.name === "Extract Release Notes");
    const createIdx = steps.findIndex(
      (s) => s.name === "Create GitHub Release",
    );
    assert.ok(
      validateIdx !== -1 && validateIdx < notesIdx && notesIdx < createIdx,
      "check -> notes -> gh release create の順で定義されていること",
    );
  });

  it("package.json の version に対応する節が CHANGELOG.md に存在し整合する", () => {
    const pkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
    ) as { version?: unknown };
    assert.equal(typeof pkg.version, "string");
    const tag = `v${String(pkg.version)}`;
    const { version } = assertTagMatchesPackageVersion(
      tag,
      String(pkg.version),
    );
    const changelog = readFileSync(join(REPO_ROOT, "CHANGELOG.md"), "utf8");
    const section = extractChangelogSection(changelog, version);
    assert.ok(section.length > 0);
  });

  it("docs/release.md からドラフト・仮置き表記が解消され release.yml を参照している", () => {
    const doc = readFileSync(join(REPO_ROOT, "docs", "release.md"), "utf8");
    assert.match(doc, /\.github\/workflows\/release\.yml/);
    assert.match(doc, /gh run list --workflow=release\.yml/);
    assert.doesNotMatch(doc, /仮置き/);
    assert.doesNotMatch(doc, /この手順書はドラフトです/);
  });

  it("release.yml の実行ステップが版数不一致・節なしで Release 作成前に失敗し、正常・プレリリースで期待どおり gh release create を呼ぶ", () => {
    const doc = parseWorkflowYaml(
      readFileSync(
        join(REPO_ROOT, ".github", "workflows", "release.yml"),
        "utf8",
      ),
    );
    const steps = doc.jobs?.release?.steps ?? [];
    const validateRun = steps.find(
      (s) => s.name === "Validate Tag and CHANGELOG",
    )?.run;
    const notesRun = steps.find((s) => s.name === "Extract Release Notes")?.run;
    const createRun = steps.find(
      (s) => s.name === "Create GitHub Release",
    )?.run;
    assert.ok(validateRun && notesRun && createRun);

    const sandbox = mkdtempSync(join(tmpdir(), "release-wf-test-"));
    try {
      const workDir = join(sandbox, "work");
      const runnerTemp = join(sandbox, "runner-temp");
      const fakeBin = join(sandbox, "fake-bin");
      const ghLog = join(sandbox, "gh-calls.json");
      mkdirSync(workDir, { recursive: true });
      mkdirSync(runnerTemp, { recursive: true });
      mkdirSync(fakeBin, { recursive: true });
      symlinkSync(
        join(REPO_ROOT, "node_modules"),
        join(workDir, "node_modules"),
      );
      symlinkSync(join(REPO_ROOT, "scripts"), join(workDir, "scripts"));

      const fakeGh = join(fakeBin, "gh");
      writeFileSync(
        fakeGh,
        [
          `#!${process.execPath}`,
          'import { readFileSync, writeFileSync } from "node:fs";',
          "const args = process.argv.slice(2);",
          'const notesIdx = args.indexOf("--notes-file");',
          'const notes = notesIdx >= 0 ? readFileSync(args[notesIdx + 1], "utf8") : "";',
          `writeFileSync(${JSON.stringify(ghLog)}, JSON.stringify({ args, notes }));`,
        ].join("\n"),
      );
      chmodSync(fakeGh, 0o755);

      writeFileSync(
        join(workDir, "CHANGELOG.md"),
        [
          "# Changelog",
          "",
          "## [Unreleased]",
          "",
          "## [1.2.3] - 2026-12-22",
          "",
          "破壊的変更: なし",
          "",
          "### Added",
          "",
          "- 新機能 (#1)",
          "",
          "## [0.0.0-test] - 2026-12-22",
          "",
          "破壊的変更: なし",
          "",
          "### Changed",
          "",
          "- テスト検証 (#2)",
          "",
        ].join("\n"),
      );

      const runPipeline = (tag: string, pkgVersion: string) => {
        rmSync(ghLog, { force: true });
        writeFileSync(
          join(workDir, "package.json"),
          JSON.stringify({ name: "toheros", version: pkgVersion }),
        );
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          TAG: tag,
          GH_TOKEN: "dummy-token",
          RUNNER_TEMP: runnerTemp,
          PATH: `${fakeBin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
        };
        for (const script of [validateRun, notesRun, createRun]) {
          const res = spawnSync("bash", ["-euo", "pipefail", "-c", script], {
            cwd: workDir,
            env,
            encoding: "utf8",
          });
          if (res.status !== 0) {
            return { status: res.status ?? 1, stderr: res.stderr };
          }
        }
        return { status: 0, stderr: "" };
      };

      // 1. タグと package.json の version が不一致 -> Release 作成前に失敗し gh は呼ばれない
      const mismatch = runPipeline("v1.2.3", "1.0.0");
      assert.notEqual(mismatch.status, 0);
      assert.match(mismatch.stderr, /版数が一致しません/);
      assert.equal(existsSync(ghLog), false);

      // 2. CHANGELOG に該当節がない -> Release 作成前に失敗し gh は呼ばれない
      const missingSection = runPipeline("v9.9.9", "9.9.9");
      assert.notEqual(missingSection.status, 0);
      assert.match(missingSection.stderr, /CHANGELOG に版数 9\.9\.9 の節/);
      assert.equal(existsSync(ghLog), false);

      // 3. 正常なタグ -> CHANGELOG 抽出本文で gh release create が呼ばれる
      const ok = runPipeline("v1.2.3", "1.2.3");
      assert.equal(ok.status, 0, ok.stderr);
      const okCall = JSON.parse(readFileSync(ghLog, "utf8")) as {
        args: string[];
        notes: string;
      };
      assert.deepEqual(okCall.args, [
        "release",
        "create",
        "v1.2.3",
        "--title",
        "v1.2.3",
        "--notes-file",
        join(runnerTemp, "release-notes.md"),
        "--verify-tag",
      ]);
      assert.equal(
        okCall.notes,
        "破壊的変更: なし\n\n### Added\n\n- 新機能 (#1)\n",
      );

      // 4. プレリリースタグ（例: v0.0.0-test） -> --prerelease が付与される
      const pre = runPipeline("v0.0.0-test", "0.0.0-test");
      assert.equal(pre.status, 0, pre.stderr);
      const preCall = JSON.parse(readFileSync(ghLog, "utf8")) as {
        args: string[];
        notes: string;
      };
      assert.ok(preCall.args.includes("--prerelease"));
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

describe("check-release-version.yml の版数整合チェック (#1351)", () => {
  const loadWorkflow = () =>
    parseWorkflowYaml(
      readFileSync(
        join(REPO_ROOT, ".github", "workflows", "check-release-version.yml"),
        "utf8",
      ),
    );
  const loadSteps = () =>
    loadWorkflow().jobs?.["check-release-version"]?.steps ?? [];

  const runBash = (script: string, cwd: string, env: NodeJS.ProcessEnv) =>
    spawnSync("bash", ["-euo", "pipefail", "-c", script], {
      cwd,
      env: {
        ...process.env,
        ...env,
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
      },
      encoding: "utf8",
    });

  it("pull_request で起動し、branches フィルタを持たない", () => {
    const on = loadWorkflow().on;
    assert.ok(on && "pull_request" in on);
    const pullRequest = (on.pull_request ?? {}) as YamlObject;
    assert.equal(pullRequest.branches, undefined);
    assert.equal(pullRequest["branches-ignore"], undefined);
  });

  it("権限は contents: read のみで、ジョブ側の権限指定と if を持たない", () => {
    const doc = loadWorkflow();
    assert.deepEqual(doc.permissions, { contents: "read" });
    const job = doc.jobs?.["check-release-version"];
    assert.ok(job, "check-release-version ジョブが存在すること");
    assert.equal(job.permissions, undefined);
    assert.equal(job.if, undefined);
  });

  it("40 桁 SHA 固定・checkout の安全な指定・run 内の式展開排除を満たす", () => {
    const steps = loadSteps();
    const usesSteps = steps.filter((s) => typeof s.uses === "string");
    assert.ok(usesSteps.length >= 3);
    for (const step of usesSteps) {
      assert.match(
        String(step.uses),
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/,
        `third-party action は 40 桁 SHA で固定すること: ${step.uses}`,
      );
    }

    const checkout = steps.find((s) => s.uses?.startsWith("actions/checkout@"));
    assert.equal(checkout?.with?.["persist-credentials"], false);
    assert.equal(
      checkout?.with?.ref,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub 式の文字列をそのまま比較する
      "${{ github.event.pull_request.head.sha }}",
    );

    for (const step of steps) {
      if (typeof step.run === "string") {
        assert.doesNotMatch(
          step.run,
          /\$\{\{/,
          `run スクリプト内で GitHub 式を直接展開しないこと: ${step.name}`,
        );
      }
    }
  });

  it("判定ステップより後の全ステップが is_release を条件に実行される", () => {
    const steps = loadSteps();
    const detectIdx = steps.findIndex((s) => s.id === "detect");
    assert.notEqual(detectIdx, -1);
    const following = steps.slice(detectIdx + 1);
    assert.ok(following.length > 0);
    for (const step of following) {
      assert.equal(
        step.if,
        "steps.detect.outputs.is_release == 'true'",
        `is_release の条件が必要: ${step.name}`,
      );
    }
  });

  it("判定ステップが feature/tag-X.Y.Z だけをリリース候補と判定する", () => {
    const detect = loadSteps().find((s) => s.id === "detect");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub 式の文字列をそのまま比較する
    assert.equal(detect?.env?.HEAD_REF, "${{ github.head_ref }}");
    const script = detect?.run;
    assert.ok(script);

    const sandbox = mkdtempSync(join(tmpdir(), "release-detect-test-"));
    try {
      const output = join(sandbox, "github-output");
      const runDetect = (headRef: string) => {
        writeFileSync(output, "");
        const res = runBash(script, sandbox, {
          HEAD_REF: headRef,
          GITHUB_OUTPUT: output,
        });
        assert.equal(res.status, 0, res.stderr);
        return readFileSync(output, "utf8");
      };

      assert.equal(
        runDetect("feature/tag-1.2.3"),
        "is_release=true\nversion=1.2.3\n",
      );
      for (const headRef of [
        "feature/issue-1",
        "feature/tag-1.2",
        "feature/tag-1.2.3-rc.1",
        "feature/tag-1.2.3/x",
        "feature/tag-1.2.3\nis_release=true",
      ]) {
        assert.equal(
          runDetect(headRef),
          "is_release=false\n",
          JSON.stringify(headRef),
        );
      }
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it("検査ステップが版数不一致・節なしで失敗し、整合していれば成功する", () => {
    const validate = loadSteps().find(
      (s) => s.name === "Validate Release Version",
    );
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub 式の文字列をそのまま比較する
    assert.equal(validate?.env?.TAG, "v${{ steps.detect.outputs.version }}");
    const script = validate?.run;
    assert.ok(script);

    const sandbox = mkdtempSync(join(tmpdir(), "release-check-test-"));
    try {
      symlinkSync(
        join(REPO_ROOT, "node_modules"),
        join(sandbox, "node_modules"),
      );
      symlinkSync(join(REPO_ROOT, "scripts"), join(sandbox, "scripts"));
      writeFileSync(
        join(sandbox, "CHANGELOG.md"),
        "# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-12-23\n\n破壊的変更: なし\n\n### Added\n\n- 新機能 (#1)\n",
      );

      const runCheck = (tag: string, pkgVersion: string) => {
        writeFileSync(
          join(sandbox, "package.json"),
          JSON.stringify({ name: "toheros", version: pkgVersion }),
        );
        return runBash(script, sandbox, { TAG: tag });
      };

      const mismatch = runCheck("v1.2.3", "1.0.0");
      assert.notEqual(mismatch.status, 0);
      assert.match(mismatch.stderr, /版数が一致しません/);

      const missingSection = runCheck("v9.9.9", "9.9.9");
      assert.notEqual(missingSection.status, 0);
      assert.match(missingSection.stderr, /CHANGELOG に版数 9\.9\.9 の節/);

      const ok = runCheck("v1.2.3", "1.2.3");
      assert.equal(ok.status, 0, ok.stderr);
      assert.match(ok.stdout, /OK: v1\.2\.3/);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
