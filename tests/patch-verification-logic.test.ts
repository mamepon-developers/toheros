import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PatchModeChangeDto } from "../core/entities/dto/index.ts";
import { CommitSha, PositiveIntVo, TextVo } from "../core/entities/vo/index.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { PatchVerificationLogic } from "../src/logic/implement/PatchVerificationLogic.ts";
import type { PatchGuardrailOverrides } from "../src/logic/interfaces/IPatchVerificationLogic.ts";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const logic = new PatchVerificationLogic(new DiffGuardrailLogic());
const think = {
  schemaVersion: 1,
  status: "success",
  qualityGates: [{ name: "test", passed: true }],
  acceptanceCriteria: [{ criterion: "c", satisfied: true }],
};
const simple = (path: string, extra = "") =>
  `diff --git a/${path} b/${path}\n${extra}index 111..222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`;

function run(
  patch: string,
  over: {
    changedFiles?: readonly string[];
    modeChanges?: ReadonlyArray<{
      path: string;
      oldMode: string;
      newMode: string;
    }>;
    guardrails?: PatchGuardrailOverrides;
  } = {},
  thinkResult: unknown = think,
  base = SHA,
) {
  return logic.verify({
    expectedBaseSha: CommitSha.of(SHA),
    thinkResult,
    guardrails: over.guardrails,
    artifact: {
      baseSha: CommitSha.of(base),
      patch: new TextVo(patch),
      changedFiles: (over.changedFiles ?? []).map((f) => new TextVo(f)),
      modeChanges: (over.modeChanges ?? []).map(
        (m): PatchModeChangeDto => ({
          path: new TextVo(m.path),
          oldMode: new TextVo(m.oldMode),
          newMode: new TextVo(m.newMode),
        }),
      ),
    },
  });
}
function rejected(r: ReturnType<typeof run>, re: RegExp) {
  assert.equal(r.success, false);
  assert.match(r.success ? "" : (r.message ?? ""), re);
}

describe("PatchVerificationLogic", () => {
  it("正常系を受理する", () => {
    const r = run(simple("src/a.ts"));
    assert.equal(r.success, true);
    assert.equal(r.success && r.data?.totalLinesChanged.getValue(), 2);
  });
  it("ベース SHA 不一致を拒否する", () => {
    rejected(run(simple("src/a.ts"), {}, think, OTHER), /Base SHA mismatch/);
  });
  it("保護パスを拒否する", () => {
    rejected(run(simple(".github/workflows/x.yml")), /Protected path/);
    rejected(run(simple("package.json")), /Protected path/);
  });
  it(".git* パスを拒否する", () => {
    rejected(run(simple("src/.gitmodules")), /Git metadata/);
    rejected(run(simple(".gitignore")), /Git metadata/);
  });
  it("rename の移動元・移動先の両方を検査する", () => {
    const mk = (from: string, to: string) =>
      `diff --git a/${from} b/${to}\nsimilarity index 100%\nrename from ${from}\nrename to ${to}\n`;
    rejected(run(mk("package.json", "src/p.json")), /Protected path/);
    rejected(run(mk("src/p.json", "package.json")), /Protected path/);
  });
  it("symlink / submodule を拒否する", () => {
    rejected(run(simple("src/l", "new file mode 120000\n")), /Symlink/);
    rejected(run(simple("src/m", "new file mode 160000\n")), /Submodule/);
  });
  it("実行権限変更を拒否する", () => {
    rejected(
      run(simple("src/a.ts", "old mode 100644\nnew mode 100755\n")),
      /mode change/,
    );
    rejected(
      run(simple("src/a.ts"), {
        modeChanges: [
          { path: "src/a.ts", oldMode: "100644", newMode: "100755" },
        ],
      }),
      /mode changes/,
    );
    rejected(
      run(simple("src/a.ts"), {
        modeChanges: [
          { path: "src/a.ts", oldMode: "000000", newMode: "100755" },
        ],
      }),
      /mode changes/,
    );
    assert.equal(
      run(simple("src/a.ts"), {
        modeChanges: [
          { path: "src/a.ts", oldMode: "000000", newMode: "100644" },
          { path: "src/old.ts", oldMode: "100644", newMode: "000000" },
        ],
      }).success,
      true,
    );
  });
  it("../ と絶対パスを拒否する", () => {
    rejected(run(simple("src/../x.ts")), /Unsafe path/);
    rejected(run(simple("/etc/passwd")), /Unsafe path/);
    rejected(
      run(simple("src/a.ts"), { changedFiles: ["../x"] }),
      /Unsafe path/,
    );
  });
  it("Gate 2 の上限超過を拒否する", () => {
    const many = Array.from({ length: 16 }, (_, i) =>
      simple(`src/f${i}.ts`),
    ).join("");
    rejected(run(many), /maxChangedFiles/);
    const big = `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n${"+x\n".repeat(600)}`;
    rejected(run(big), /maxChangedLines/);
  });
  it("ThinkResultDto のスキーマ違反を拒否する", () => {
    rejected(
      run(simple("src/a.ts"), {}, { ...think, extra: 1 }),
      /ThinkResult/,
    );
    rejected(
      run(simple("src/a.ts"), {}, { ...think, status: "x" }),
      /ThinkResult/,
    );
  });
});

describe("PatchVerificationLogic with guardrails.testDirs (#825)", () => {
  const bigTestPatch = (path = "tests/big.test.ts", lines = 600) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n${"+x\n".repeat(lines)}`;

  it("testDirs 配下のファイル数・行数を規模上限チェックと totalLinesChanged から除外する", () => {
    const manyTests = Array.from({ length: 16 }, (_, i) =>
      simple(`tests/f${i}.test.ts`),
    ).join("");
    const patch = `${manyTests}${bigTestPatch()}${simple("src/a.ts")}`;
    const r = run(patch, {
      guardrails: {
        testDirs: [new TextVo("tests")],
        protectedGlobs: [],
        gate2: {
          maxChangedFiles: new PositiveIntVo(5),
          maxChangedLines: new PositiveIntVo(100),
        },
      },
    });
    assert.equal(r.success, true);
    assert.equal(r.success && r.data?.totalLinesChanged.getValue(), 2);
    assert.ok(
      r.success &&
        r.data?.changedFiles.some((f) => f.getValue() === "tests/big.test.ts"),
    );
    assert.ok(
      r.success &&
        r.data?.changedFiles.some((f) => f.getValue() === "src/a.ts"),
    );
  });

  it("testDirs が空配列の場合は従来どおり上限超過を拒否する", () => {
    const patch = `${bigTestPatch()}${simple("src/a.ts")}`;
    rejected(
      run(patch, {
        guardrails: {
          testDirs: [],
          protectedGlobs: [],
          gate2: { maxChangedLines: new PositiveIntVo(500) },
        },
      }),
      /maxChangedLines/,
    );
  });

  it("testDirs 以外の本体変更が上限を超える場合は従来どおり拒否する", () => {
    const manySrc = Array.from({ length: 6 }, (_, i) =>
      simple(`src/f${i}.ts`),
    ).join("");
    rejected(
      run(`${manySrc}${simple("tests/a.test.ts")}`, {
        guardrails: {
          testDirs: [new TextVo("tests")],
          protectedGlobs: [],
          gate2: {
            maxChangedFiles: new PositiveIntVo(5),
            maxChangedLines: new PositiveIntVo(100),
          },
        },
      }),
      /maxChangedFiles/,
    );
    const bigSrc = `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n${"+x\n".repeat(200)}`;
    rejected(
      run(`${bigSrc}${simple("tests/a.test.ts")}`, {
        guardrails: {
          testDirs: [new TextVo("tests")],
          protectedGlobs: [],
          gate2: {
            maxChangedFiles: new PositiveIntVo(5),
            maxChangedLines: new PositiveIntVo(100),
          },
        },
      }),
      /maxChangedLines/,
    );
  });

  it("testDirs 配下であっても protectedGlobs に一致する場合は Protected path で拒否する", () => {
    rejected(
      run(simple("tests/protected/secret.test.ts"), {
        guardrails: {
          testDirs: [new TextVo("tests")],
          protectedGlobs: [new TextVo("tests/protected/**")],
        },
      }),
      /Protected path/,
    );
  });

  it("非テスト領域から testDirs へのリネームは除外せず、testDirs 内のリネームは除外する", () => {
    const renamePatch = (from: string, to: string, addedLines: number) =>
      `diff --git a/${from} b/${to}\nsimilarity index 50%\nrename from ${from}\nrename to ${to}\n--- a/${from}\n+++ b/${to}\n@@ -1 +1 @@\n${"+x\n".repeat(addedLines)}`;
    rejected(
      run(renamePatch("src/a.ts", "tests/a.ts", 200), {
        guardrails: {
          testDirs: [new TextVo("tests")],
          protectedGlobs: [],
          gate2: { maxChangedLines: new PositiveIntVo(100) },
        },
      }),
      /maxChangedLines/,
    );
    const withinTests = run(
      renamePatch("tests/old.test.ts", "tests/new.test.ts", 200),
      {
        guardrails: {
          testDirs: [new TextVo("tests")],
          protectedGlobs: [],
          gate2: { maxChangedLines: new PositiveIntVo(100) },
        },
      },
    );
    assert.equal(withinTests.success, true);
    assert.equal(
      withinTests.success && withinTests.data?.totalLinesChanged.getValue(),
      0,
    );
  });
});
