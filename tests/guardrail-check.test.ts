import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PositiveIntVo, TextVo } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDiffGuardrailLogic } from "../src/logic/interfaces/IDiffGuardrailLogic.ts";
import {
  detectTestDeletions,
  evaluateDiffGuardrails,
  globToRegExp,
  matchesAnyGlob,
  normalizeConfig,
  type PartialAiLoopConfig,
  parseNumstat,
} from "./helpers/di-policy-adapters.ts";

const sampleMonorepoConfig: PartialAiLoopConfig = {
  guardrails: {
    maxChangedFiles: 12,
    maxChangedLines: 400,
    protectedGlobs: [
      "packages/contracts/**/*.proto",
      "buf.yaml",
      "apps/migraters/**",
      "infrastructure/database/**",
      "apps/services/auth-service/**",
      "packages/core/**",
      "packages/service-shared/**",
      ".github/**",
      "environment/**",
      "**/Dockerfile",
      "package.json",
      "pnpm-lock.yaml",
    ],
    forbidTestDeletion: true,
  },
};

describe("evaluateDiffGuardrails", () => {
  it("defaults maxChangedFiles to 12, maxChangedLines to 400, maxReviewIterations to 3, and default 3x3 riskMatrix / gates", () => {
    const cfg = normalizeConfig({});
    assert.equal(cfg.guardrails.gate2.maxChangedFiles, 12);
    assert.equal(cfg.guardrails.gate2.maxChangedLines, 400);
    assert.equal(cfg.guardrails.maxReviewIterations, 3);
    assert.equal(cfg.guardrails.gate1.enabled, true);
    assert.equal(cfg.guardrails.gate1.requireRiskLabels, true);
    assert.equal(cfg.guardrails.gate2.enabled, true);
    assert.equal(cfg.guardrails.gate2.checkRiskMatrix, true);
    assert.equal(cfg.guardrails.gate2.checkSpecAlignment, true);
    assert.deepEqual(cfg.guardrails.gate1.riskMatrix, {
      Low: { Low: true, Medium: true, High: false },
      Medium: { Low: true, Medium: false, High: false },
      High: { Low: false, Medium: false, High: false },
    });
  });

  it("allows disabling maxChangedFiles / maxChangedLines limits by setting null or 0", () => {
    const numstatOutput = Array.from(
      { length: 20 },
      (_, idx) => `30\t10\tapps/services/proxy-service/src/f${idx}.ts`,
    ).join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: {
        guardrails: {
          gate2: {
            maxChangedFiles: null,
            maxChangedLines: 0,
          },
          protectedGlobs: [],
        },
      },
    });

    assert.equal(res.passed, true);
    assert.equal(res.changedFilesCount, 20);
    assert.equal(res.totalLinesChanged, 800);
    assert.deepEqual(res.violations, []);
  });

  it("passes small low-risk changes in a service with added tests", () => {
    const numstatOutput = [
      "12\t3\tapps/services/utility-service/src/logic/HealthLogic.ts",
      "20\t0\tapps/services/utility-service/tests/HealthLogic.test.ts",
    ].join("\n");

    const rawDiffOutput = `diff --git a/apps/services/utility-service/tests/HealthLogic.test.ts b/apps/services/utility-service/tests/HealthLogic.test.ts
--- a/apps/services/utility-service/tests/HealthLogic.test.ts
+++ b/apps/services/utility-service/tests/HealthLogic.test.ts
@@ -10,3 +10,8 @@
+  it("returns enriched greeting payload", () => {
+    expect(true).toBe(true);
+  });
`;

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput,
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, true);
    assert.equal(res.changedFilesCount, 2);
    assert.equal(res.totalLinesChanged, 35);
    assert.deepEqual(res.violations, []);
  });

  it("blocks modifications to gRPC .proto contracts", () => {
    const numstatOutput = "2\t1\tpackages/contracts/proto/utility.proto\n";
    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) =>
        v.includes("packages/contracts/proto/utility.proto"),
      ),
    );
  });

  it("blocks modifications to auth-service or migrate-runner", () => {
    const numstatOutput = [
      "5\t2\tapps/services/auth-service/src/logic/CheckPermission.ts",
      "4\t0\tapps/migraters/migrate-runner/src/index.ts",
    ].join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.equal(res.violations.length, 2);
  });

  it("allows editing i18n messages in packages/contracts/messages (non-proto)", () => {
    const numstatOutput = "4\t4\tpackages/contracts/messages/index.ts\n";
    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, true);
  });

  it("blocks diffs exceeding maxChangedLines (400) or maxChangedFiles (12)", () => {
    const numstatOutput = Array.from(
      { length: 13 },
      (_, idx) => `30\t5\tapps/services/proxy-service/src/f${idx}.ts`,
    ).join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput: "",
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.equal(res.changedFilesCount, 13);
    assert.equal(res.totalLinesChanged, 455);
    assert.ok(res.violations.some((v) => v.includes("maxChangedFiles")));
    assert.ok(res.violations.some((v) => v.includes("maxChangedLines")));
  });

  it("blocks deletion of existing test cases in *.test.ts", () => {
    const numstatOutput =
      "1\t6\tapps/services/utility-service/tests/HealthLogic.test.ts\n";
    const rawDiffOutput = `diff --git a/apps/services/utility-service/tests/HealthLogic.test.ts b/apps/services/utility-service/tests/HealthLogic.test.ts
--- a/apps/services/utility-service/tests/HealthLogic.test.ts
+++ b/apps/services/utility-service/tests/HealthLogic.test.ts
@@ -10,6 +10,1 @@
-  it("validates strict error handling", () => {
-    expect(fn()).toThrow();
-  });
`;

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput,
      config: sampleMonorepoConfig,
    });

    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) => v.includes("Existing test cases removed")),
    );
  });
});

describe("evaluateDiffGuardrails gate2.maxChangedLines", () => {
  const numstatOutput = Array.from(
    { length: 9 },
    (_, idx) => `40\t10\tsrc/f${idx}.ts`,
  ).join("\n");

  it("judges changed lines by gate2.maxChangedLines, not gate1", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate1: { maxChangedLines: 100 },
          gate2: { maxChangedLines: 500 },
          protectedGlobs: [],
        },
      },
    });
    assert.equal(res.totalLinesChanged, 450);
    assert.equal(res.passed, true);
    assert.ok(!res.violations.some((v) => v.includes("maxChangedLines")));
  });

  it("reports a gate2.maxChangedLines violation when the diff exceeds gate2", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate2: { maxChangedLines: 400 },
          protectedGlobs: [],
        },
      },
    });
    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) => v.includes("gate2.maxChangedLines (400)")),
    );
  });
});

describe("evaluateDiffGuardrails gate2.maxChangedFiles (#401)", () => {
  const numstatOutput = Array.from(
    { length: 7 },
    (_, idx) => `10\t2\tsrc/f${idx}.ts`,
  ).join("\n");

  it("judges changed files by gate2.maxChangedFiles, not gate1.maxChangedFiles", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate1: { maxChangedFiles: 5 },
          gate2: { maxChangedFiles: 8 },
          protectedGlobs: [],
        },
      },
    });
    assert.equal(res.changedFilesCount, 7);
    assert.equal(res.passed, true);
    assert.ok(!res.violations.some((v) => v.includes("maxChangedFiles")));
  });

  it("reports a gate2.maxChangedFiles violation when the diff exceeds gate2", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate1: { maxChangedFiles: 4 },
          gate2: { maxChangedFiles: 6 },
          protectedGlobs: [],
        },
      },
    });
    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) => v.includes("gate2.maxChangedFiles (6)")),
    );
    assert.ok(res.violations.some((v) => v.includes("maxChangedFiles")));
  });

  it("uses default limits when gate2 limits are omitted and enforces gate2.maxChangedFiles when specified", () => {
    const logic = createContainer({}).get<IDiffGuardrailLogic>(
      DI_TYPES.DiffGuardrailLogic,
    );
    const enforced = logic.evaluate({
      numstatOutput,
      guardrails: {
        gate2: { maxChangedFiles: new PositiveIntVo(5) },
        protectedGlobs: [],
      },
    });
    assert.equal(enforced.passed.getValue(), false);
    assert.ok(
      enforced.violations.some((v) => v.getValue().includes("maxChangedFiles")),
    );
  });
});

describe("parseNumstat rename handling", () => {
  it("keeps the directory prefix and suffix for braced renames", () => {
    assert.deepEqual(parseNumstat("3\t1\tsrc/{old => new}/file.ts"), [
      { filePath: "src/new/file.ts", added: 3, deleted: 1 },
    ]);
  });

  it("resolves braced renames at the end of the path", () => {
    assert.equal(
      parseNumstat("0\t0\tsrc/{a.ts => b.ts}")[0].filePath,
      "src/b.ts",
    );
  });

  it("resolves braced renames without a prefix", () => {
    assert.equal(
      parseNumstat("1\t1\t{old => new}/x.ts")[0].filePath,
      "new/x.ts",
    );
  });

  it("normalizes duplicate slashes when the old side is empty", () => {
    const [stat] = parseNumstat("1\t0\tsrc/{ => sub}/a.ts");
    assert.equal(stat.filePath, "src/sub/a.ts");
    assert.ok(!stat.filePath.includes("//"));
  });

  it("normalizes duplicate slashes when the new side is empty", () => {
    assert.equal(
      parseNumstat("1\t0\tsrc/{sub => }/a.ts")[0].filePath,
      "src/a.ts",
    );
  });

  it("resolves renames without braces", () => {
    assert.equal(parseNumstat("2\t2\told.ts => new.ts")[0].filePath, "new.ts");
  });

  it("leaves regular paths unchanged", () => {
    assert.deepEqual(parseNumstat("4\t2\tsrc/index.ts"), [
      { filePath: "src/index.ts", added: 4, deleted: 2 },
    ]);
  });

  it("treats binary renames as zero lines and resolves the new path", () => {
    assert.deepEqual(parseNumstat("-\t-\tassets/{a.png => b.png}"), [
      { filePath: "assets/b.png", added: 0, deleted: 0 },
    ]);
  });

  it("detects renames into protected paths via evaluateDiffGuardrails", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "1\t1\t.github/{workflows => wf}/ci.yml\n",
      config: { guardrails: { protectedGlobs: [".github/**"] } },
    });
    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) =>
        v.includes("Protected path modified: `.github/wf/ci.yml`"),
      ),
    );
    assert.deepEqual(res.changedFiles, [".github/wf/ci.yml"]);
  });
});

describe("rename source protected path detection", () => {
  const protectedViolations = (violations: readonly string[]) =>
    violations.filter((v) => v.startsWith("Protected path modified"));

  it("detects braced renames out of protected paths", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "0\t0\t{.github/workflows => docs}/ci.yml",
      config: { guardrails: { protectedGlobs: [".github/**"] } },
    });
    assert.equal(res.passed, false);
    const pv = protectedViolations(res.violations);
    assert.equal(pv.length, 1);
    assert.ok(pv[0].includes(".github/workflows/ci.yml"));
    assert.ok(pv[0].includes("docs/ci.yml"));
  });

  it("detects unbraced renames out of protected paths", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "2\t2\tpackage.json => pkg/package.json",
      config: { guardrails: { protectedGlobs: ["package.json"] } },
    });
    assert.equal(res.passed, false);
    const pv = protectedViolations(res.violations);
    assert.equal(pv.length, 1);
    assert.ok(pv[0].includes("package.json"));
  });

  it("does not flag renames where both sides are unprotected", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "1\t1\tsrc/{old => new}/a.ts",
      config: { guardrails: { protectedGlobs: [".github/**"] } },
    });
    assert.equal(res.passed, true);
    assert.deepEqual(res.violations, []);
  });

  it("reports a single violation when both sides are protected", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "1\t1\t.github/{workflows => wf}/ci.yml",
      config: { guardrails: { protectedGlobs: [".github/**"] } },
    });
    const pv = protectedViolations(res.violations);
    assert.equal(pv.length, 1);
    assert.ok(pv[0].includes("Protected path modified: `.github/wf/ci.yml`"));
  });

  it("keeps changedFiles limited to new paths for rename source violations", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "0\t0\t{.github/workflows => docs}/ci.yml",
      config: { guardrails: { protectedGlobs: [".github/**"] } },
    });
    assert.deepEqual(res.changedFiles, ["docs/ci.yml"]);
    assert.equal(res.changedFilesCount, 1);
  });

  it("keeps parseNumstat output shape for renames out of protected paths", () => {
    assert.deepEqual(parseNumstat("0\t0\t{.github/workflows => docs}/ci.yml"), [
      { filePath: "docs/ci.yml", added: 0, deleted: 0 },
    ]);
  });
});

describe("globToRegExp", () => {
  const cases: Array<[string, string, boolean]> = [
    ["**/Dockerfile", "Dockerfile", true],
    ["**/Dockerfile", "a/b/Dockerfile", true],
    ["**/Dockerfile", "a/Dockerfile.dev", false],
    [".github/**", ".github/workflows/ci.yml", true],
    [".github/**", ".github", false],
    [".github/**", "x.github/a", false],
    ["src/*.ts", "src/a.ts", true],
    ["src/*.ts", "src/a/b.ts", false],
    ["a?.ts", "ab.ts", true],
    ["a?.ts", "abc.ts", false],
    ["a?.ts", "a/.ts", false],
    ["packages/contracts/**/*.proto", "packages/contracts/a.proto", true],
    ["packages/contracts/**/*.proto", "packages/contracts/x/y/a.proto", true],
    ["package.json", "packagexjson", false],
    ["package.json", "apps/package.json", false],
    ["a+b.ts", "a+b.ts", true],
    ["a+b.ts", "aab.ts", false],
    ["file(1).ts", "file(1).ts", true],
    ["[ab].ts", "a.ts", false],
    ["[ab].ts", "[ab].ts", true],
    ["{a,b}.ts", "{a,b}.ts", true],
    ["**", "a/b/c.ts", true],
  ];
  for (const [pattern, path, expected] of cases) {
    it(`${pattern} ${expected ? "matches" : "does not match"} ${path}`, () => {
      assert.equal(globToRegExp(pattern).test(path), expected);
    });
  }
});

describe("matchesAnyGlob", () => {
  it("strips a leading slash before matching", () => {
    assert.deepEqual(matchesAnyGlob("/package.json", ["package.json"]), [
      "package.json",
    ]);
  });

  it("strips multiple leading slashes and returns all matches in input order", () => {
    assert.deepEqual(matchesAnyGlob("//.github/x", [".github/**", "**/x"]), [
      ".github/**",
      "**/x",
    ]);
  });

  it("returns an empty array for an empty glob list", () => {
    assert.deepEqual(matchesAnyGlob("src/a.ts", []), []);
  });

  it("excludes globs that do not match", () => {
    assert.deepEqual(
      matchesAnyGlob("src/Dockerfile", ["x", "**/Dockerfile", "src/**"]),
      ["**/Dockerfile", "src/**"],
    );
  });
});

describe("detectTestDeletions", () => {
  const header = (path: string) =>
    `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n`;

  it("returns an empty array for empty or undefined input", () => {
    assert.deepEqual(detectTestDeletions(""), []);
    assert.deepEqual(detectTestDeletions(undefined as unknown as string), []);
  });

  it("reports a deleted test file exactly once", () => {
    const diff = [
      "diff --git a/t/a.test.ts b/t/a.test.ts",
      "deleted file mode 100644",
      "index 1111111..0000000",
      "--- a/t/a.test.ts",
      "+++ /dev/null",
      "@@ -1,2 +0,0 @@",
      '-it("x", () => {});',
      '-test("y", () => {});',
      "",
    ].join("\n");
    assert.deepEqual(detectTestDeletions(diff), [
      "Deleted test file: t/a.test.ts",
    ]);
  });

  it("ignores non-test files", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "deleted file mode 100644",
      "--- a/src/a.ts",
      "+++ /dev/null",
      '-it("x", () => {});',
      "",
    ].join("\n");
    assert.deepEqual(detectTestDeletions(diff), []);
    assert.deepEqual(
      detectTestDeletions(`${header("src/a.ts")}-it("x", () => {});\n`),
      [],
    );
  });

  it("does not report when removed and added counts are equal", () => {
    const diff = `${header("t/a.spec.mjs")}-test("x", () => {});\n+test("y", () => {});\n`;
    assert.deepEqual(detectTestDeletions(diff), []);
  });

  it("reports when removed exceeds added, counting whitespace before (", () => {
    const diff = `${header("t/a.test.tsx")}-  it ("x", () => {});\n-test("z", () => {});\n+it("y", () => {});\n`;
    assert.deepEqual(detectTestDeletions(diff), [
      "Existing test cases removed in t/a.test.tsx (removed: 2, added: 1)",
    ]);
  });

  it("does not count describe, it.skip or commented-out it", () => {
    const diff = `${header("t/a.test.ts")}-describe("d", () => {});\n-  it.skip("s", () => {});\n-  // it("c", () => {});\n`;
    assert.deepEqual(detectTestDeletions(diff), []);
  });

  it("handles multiple blocks in input order and skips non-JS/TS extensions", () => {
    const diff = [
      `${header("t/a.test.cjs")}-it("a", () => {});\n`,
      `${header("t/b.spec.jsx")}-it("b", () => {});\n`,
      `${header("t/c.test.py")}-it("c", () => {});\n`,
    ].join("");
    assert.deepEqual(detectTestDeletions(diff), [
      "Existing test cases removed in t/a.test.cjs (removed: 1, added: 0)",
      "Existing test cases removed in t/b.spec.jsx (removed: 1, added: 0)",
    ]);
  });

  const renameDiff = (
    from: string,
    to: string,
    similarity: number,
    hunk = "",
  ) =>
    `diff --git a/${from} b/${to}\nsimilarity index ${similarity}%\nrename from ${from}\nrename to ${to}\n${
      hunk
        ? `index 1111111..2222222 100644\n--- a/${from}\n+++ b/${to}\n@@ -1,3 +1,2 @@\n${hunk}`
        : ""
    }`;

  it("テストファイルを非テスト名へリネームした場合（similarity 100%）を削除違反として報告する", () => {
    assert.deepEqual(
      detectTestDeletions(
        "diff --git a/t/a.test.ts b/t/a.ts\nsimilarity index 100%\nrename from t/a.test.ts\nrename to t/a.ts\n",
      ),
      ["Deleted test file: t/a.test.ts (renamed to t/a.ts)"],
    );
  });

  it("類似度100%未満のテスト→非テストのリネームは削除違反1件のみを報告する", () => {
    const diff = renameDiff(
      "t/b.spec.js",
      "src/b.js",
      80,
      '-it("x", () => {});\n',
    );
    assert.deepEqual(detectTestDeletions(diff), [
      "Deleted test file: t/b.spec.js (renamed to src/b.js)",
    ]);
  });

  it("テスト→テストのリネーム（hunk なし）は違反を報告しない", () => {
    assert.deepEqual(
      detectTestDeletions(renameDiff("t/a.test.ts", "t/b.test.ts", 100)),
      [],
    );
  });

  it("テスト→テストのリネームでテストケースが減った場合は変更後パスで報告する", () => {
    const diff = renameDiff(
      "t/a.test.ts",
      "t/b.test.ts",
      90,
      '-it("x", () => {});\n',
    );
    assert.deepEqual(detectTestDeletions(diff), [
      "Existing test cases removed in t/b.test.ts (removed: 1, added: 0)",
    ]);
  });

  it("非テスト→テストのリネームは違反を報告しない", () => {
    assert.deepEqual(
      detectTestDeletions(renameDiff("src/a.ts", "t/a.test.ts", 100)),
      [],
    );
  });

  it("evaluate() 経由でテスト→非テストのリネームを与えると passed が false になる", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "0\t0\tt/{a.test.ts => a.ts}",
      rawDiffOutput: renameDiff("t/a.test.ts", "t/a.ts", 100),
      config: {},
    });
    assert.equal(res.passed, false);
    assert.ok(
      res.violations.includes(
        "Deleted test file: t/a.test.ts (renamed to t/a.ts)",
      ),
    );
  });
});

describe("IDiffGuardrailLogic.isTestPath", () => {
  const logic = createContainer({}).get<IDiffGuardrailLogic>(
    DI_TYPES.DiffGuardrailLogic,
  );

  it("プレフィックス指定（tests, tests/, ./tests）に一致する", () => {
    for (const dir of ["tests", "tests/", "./tests", "./tests/"]) {
      const dirs = [new TextVo(dir)];
      assert.equal(logic.isTestPath("tests/a.test.ts", dirs), true);
      assert.equal(logic.isTestPath("tests/sub/b.test.ts", dirs), true);
      assert.equal(logic.isTestPath("./tests/a.test.ts", dirs), true);
    }
  });

  it("glob 指定（src/**/__tests__）に一致する", () => {
    const dirs = [new TextVo("src/**/__tests__")];
    assert.equal(logic.isTestPath("src/__tests__/a.test.ts", dirs), true);
    assert.equal(logic.isTestPath("src/logic/__tests__/a.test.ts", dirs), true);
    assert.equal(
      logic.isTestPath("src/a/b/__tests__/nested/c.test.ts", dirs),
      true,
    );
  });

  it("境界一致: tests-extra/x.ts などの類似プレフィックスや別階層は一致しない", () => {
    const testsDir = [new TextVo("tests")];
    const srcTestsDir = [new TextVo("src/**/__tests__")];
    assert.equal(logic.isTestPath("tests-extra/x.ts", testsDir), false);
    assert.equal(logic.isTestPath("tests-extra", testsDir), false);
    assert.equal(logic.isTestPath("src/tests/a.test.ts", testsDir), false);
    assert.equal(
      logic.isTestPath("src/logic/__tests__-extra/a.ts", srcTestsDir),
      false,
    );
    assert.equal(
      logic.isTestPath("packages/foo/__tests__/a.test.ts", srcTestsDir),
      false,
    );
  });

  it("TextVo 配列を受け取り、空配列や不正パスのときは false を返す", () => {
    const testsDir = [new TextVo("tests")];
    assert.equal(logic.isTestPath("tests/a.test.ts", testsDir), true);
    assert.equal(logic.isTestPath("tests/a.test.ts", []), false);
    assert.equal(logic.isTestPath("", testsDir), false);
    assert.equal(logic.isTestPath("tests/../src/a.ts", testsDir), false);
    assert.equal(logic.isTestPath("../tests/a.test.ts", testsDir), false);
    assert.equal(
      logic.isTestPath(
        "src/a.ts",
        ["", ".", "./", ".."].map((d) => new TextVo(d)),
      ),
      false,
    );
  });
});

describe("evaluateDiffGuardrails with guardrails.testDirs (#824)", () => {
  it("testDirs 配下のファイルを changedFilesCount・totalLinesChanged の集計から除外する", () => {
    const numstatOutput = ["300\t0\ttests/a.test.ts", "10\t0\tsrc/a.ts"].join(
      "\n",
    );

    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          testDirs: ["tests"],
          protectedGlobs: [],
        },
      },
    });

    assert.equal(res.passed, true);
    assert.equal(res.changedFilesCount, 1);
    assert.equal(res.totalLinesChanged, 10);
    assert.deepEqual(res.changedFiles, ["tests/a.test.ts", "src/a.ts"]);
    assert.deepEqual(res.violations, []);
  });

  it("testDirs 配下のファイル数・行数が上限を超えていても上限超過 violation にならない", () => {
    const testFiles = Array.from(
      { length: 20 },
      (_, idx) => `100\t20\ttests/f${idx}.test.ts`,
    );
    const numstatOutput = [...testFiles, "15\t5\tsrc/feature.ts"].join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate2: { maxChangedFiles: 5, maxChangedLines: 100 },
          testDirs: ["tests"],
          protectedGlobs: [],
        },
      },
    });

    assert.equal(res.passed, true);
    assert.equal(res.changedFilesCount, 1);
    assert.equal(res.totalLinesChanged, 20);
    assert.deepEqual(res.violations, []);
  });

  it("testDirs 以外の変更が上限を超える場合は従来どおり violation になる", () => {
    const srcFiles = Array.from(
      { length: 4 },
      (_, idx) => `40\t0\tsrc/f${idx}.ts`,
    );
    const numstatOutput = [...srcFiles, "500\t0\ttests/big.test.ts"].join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate2: { maxChangedFiles: 3, maxChangedLines: 100 },
          testDirs: ["tests"],
          protectedGlobs: [],
        },
      },
    });

    assert.equal(res.passed, false);
    assert.equal(res.changedFilesCount, 4);
    assert.equal(res.totalLinesChanged, 160);
    assert.ok(res.violations.some((v) => v.includes("gate2.maxChangedFiles")));
    assert.ok(res.violations.some((v) => v.includes("gate2.maxChangedLines")));
  });

  it("testDirs 未設定（[]）の場合はテストファイルも含めて従来どおり集計する", () => {
    const numstatOutput = ["300\t0\ttests/a.test.ts", "10\t0\tsrc/a.ts"].join(
      "\n",
    );

    const res = evaluateDiffGuardrails({
      numstatOutput,
      config: {
        guardrails: {
          gate2: { maxChangedLines: 200 },
          testDirs: [],
          protectedGlobs: [],
        },
      },
    });

    assert.equal(res.passed, false);
    assert.equal(res.changedFilesCount, 2);
    assert.equal(res.totalLinesChanged, 310);
    assert.ok(res.violations.some((v) => v.includes("gate2.maxChangedLines")));
  });

  it("testDirs 配下であっても protectedGlobs に一致する場合は Protected path の violation になる", () => {
    const res = evaluateDiffGuardrails({
      numstatOutput: "20\t0\ttests/protected/secret.test.ts\n",
      config: {
        guardrails: {
          testDirs: ["tests"],
          protectedGlobs: ["tests/protected/**"],
        },
      },
    });

    assert.equal(res.passed, false);
    assert.equal(res.changedFilesCount, 0);
    assert.equal(res.totalLinesChanged, 0);
    assert.ok(
      res.violations.some((v) =>
        v.includes("Protected path modified: `tests/protected/secret.test.ts`"),
      ),
    );
  });

  it("testDirs 配下であっても forbidTestDeletion によるテスト削除検出は従来どおり動作する", () => {
    const numstatOutput = "0\t5\ttests/a.test.ts\n";
    const rawDiffOutput = [
      "diff --git a/tests/a.test.ts b/tests/a.test.ts",
      "--- a/tests/a.test.ts",
      "+++ b/tests/a.test.ts",
      "@@ -1,5 +1,1 @@",
      '-  it("existing case", () => {});',
      "",
    ].join("\n");

    const res = evaluateDiffGuardrails({
      numstatOutput,
      rawDiffOutput,
      config: {
        guardrails: {
          testDirs: ["tests"],
          protectedGlobs: [],
          forbidTestDeletion: true,
        },
      },
    });

    assert.equal(res.passed, false);
    assert.ok(
      res.violations.some((v) =>
        v.includes("Existing test cases removed in tests/a.test.ts"),
      ),
    );
  });

  it("非テスト領域から testDirs へのリネームは除外せず、testDirs 内のリネームは除外する", () => {
    const resFromSrc = evaluateDiffGuardrails({
      numstatOutput: "50\t0\tsrc/a.ts => tests/a.ts\n",
      config: {
        guardrails: {
          testDirs: ["tests"],
          protectedGlobs: [],
          forbidTestDeletion: false,
        },
      },
    });
    assert.equal(resFromSrc.changedFilesCount, 1);
    assert.equal(resFromSrc.totalLinesChanged, 50);

    const resWithinTests = evaluateDiffGuardrails({
      numstatOutput: "50\t0\ttests/{old.test.ts => new.test.ts}\n",
      config: {
        guardrails: {
          testDirs: ["tests"],
          protectedGlobs: [],
        },
      },
    });
    assert.equal(resWithinTests.changedFilesCount, 0);
    assert.equal(resWithinTests.totalLinesChanged, 0);
  });
});
