import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
} from "../core/entities/constants/index.ts";
import { getExpectedStarterFileText } from "../scripts/build-caller-templates.mjs";
import { ensureGeneratedStarters } from "./helpers/generated-starters.ts";

const { parentDir: GENERATED_PARENT_DIR, childDir: GENERATED_CHILD_DIR } =
  await ensureGeneratedStarters();
const CHILD_SCRIPT_PATH = join(
  GENERATED_CHILD_DIR,
  ".github/scripts/setup-labels.sh",
);
const PARENT_SCRIPT_PATH = join(
  GENERATED_PARENT_DIR,
  ".github/scripts/setup-labels.sh",
);

const script = readFileSync(CHILD_SCRIPT_PATH, "utf8");
const starterConfig = JSON.parse(
  readFileSync(
    "templates/caller-repo/child/.github/toheros.config.json",
    "utf8",
  ),
) as { branches: Record<string, string> };

function scriptLabels(): Map<string, { color: string; desc: string }> {
  const map = new Map<string, { color: string; desc: string }>();
  for (const m of script.matchAll(
    /^create_label\s+"([^"]+)"\s+"([^"]+)"\s+"([^"]*)"/gm,
  )) {
    map.set(m[1], { color: m[2], desc: m[3] });
  }
  return map;
}

describe("導入先スターターの整合", () => {
  it("setup-labels.sh に version:major/minor/patch が含まれる", () => {
    const labels = scriptLabels();
    for (const n of ["version:major", "version:minor", "version:patch"]) {
      assert.ok(labels.has(n), `${n} が未定義`);
    }
  });

  it("LabelsConst に version:* の色・説明が定義されている", () => {
    for (const n of ["version:major", "version:minor", "version:patch"]) {
      assert.ok(LABEL_COLORS[n], `${n} の色が未定義`);
      assert.ok(LABEL_DESCRIPTIONS[n], `${n} の説明が未定義`);
    }
  });

  it("setup-labels.sh の既存ラベルが LabelsConst の色・説明と一致する", () => {
    for (const [name, { color, desc }] of scriptLabels()) {
      if (name in LABEL_COLORS) assert.equal(color, LABEL_COLORS[name], name);
      if (name in LABEL_DESCRIPTIONS)
        assert.equal(desc, LABEL_DESCRIPTIONS[name], name);
    }
  });

  it("スターター設定の branches.tag が {{VERSION}} をちょうど1回含む", () => {
    const tag = starterConfig.branches.tag;
    assert.equal(tag, "feature/tag-{{VERSION}}");
    assert.equal(tag.split("{{VERSION}}").length - 1, 1);
  });

  it("スターター CLAUDE.md に 4 階層ブランチ運用が記載されている", () => {
    const md = readFileSync("templates/caller-repo/shared/CLAUDE.md", "utf8");
    assert.match(md, /feature\/tag-<x\.y\.z>/);
    assert.match(md, /version:major/);
    assert.match(md, /人間/);
  });
});

describe("setup-labels.sh --role 必須オプション (#1223)", () => {
  function withMockGh<T>(
    fn: (ctx: {
      dir: string;
      env: NodeJS.ProcessEnv;
      readCalls: () => string[];
    }) => T,
  ): T {
    const dir = mkdtempSync(join(tmpdir(), "setup-labels-test-"));
    try {
      const binDir = join(dir, "bin");
      const logFile = join(dir, "gh-calls.log");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(logFile, "", "utf8");
      const ghMock = join(binDir, "gh");
      writeFileSync(
        ghMock,
        [
          "#!/usr/bin/env bash",
          "set -euo pipefail",
          'if [ $# -ge 2 ] && [ "$1" = "repo" ] && [ "$2" = "view" ]; then',
          '  echo "mock-org/mock-repo"',
          "  exit 0",
          "fi",
          'if [ $# -ge 2 ] && [ "$1" = "label" ] && [ "$2" = "create" ]; then',
          `  printf '%s\\n' "$*" >> ${JSON.stringify(logFile)}`,
          "  exit 0",
          "fi",
          "exit 1",
          "",
        ].join("\n"),
        "utf8",
      );
      chmodSync(ghMock, 0o755);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ""}`,
      };
      delete env.REPO_ROLE;
      const readCalls = () =>
        readFileSync(logFile, "utf8").split("\n").filter(Boolean);
      return fn({ dir, env, readCalls });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  function extractCreatedLabelNames(calls: readonly string[]): string[] {
    return calls.map((line) => {
      const m = /^label create (\S+) --repo (\S+)/.exec(line);
      assert.ok(m, `unexpected gh call: ${line}`);
      return m[1];
    });
  }

  it("parent / child 両セットの setup-labels.sh が同一内容で実行権限と構文整合を維持している", () => {
    const childSrc = readFileSync(CHILD_SCRIPT_PATH, "utf8");
    const parentSrc = readFileSync(PARENT_SCRIPT_PATH, "utf8");
    assert.equal(
      parentSrc,
      getExpectedStarterFileText("parent", ".github/scripts/setup-labels.sh"),
    );
    assert.equal(
      childSrc,
      getExpectedStarterFileText("child", ".github/scripts/setup-labels.sh"),
    );
    assert.notEqual(statSync(CHILD_SCRIPT_PATH).mode & 0o111, 0);
    assert.notEqual(statSync(PARENT_SCRIPT_PATH).mode & 0o111, 0);
    execFileSync("bash", ["-n", CHILD_SCRIPT_PATH]);
    execFileSync("bash", ["-n", PARENT_SCRIPT_PATH]);
  });

  it("REPO_ROLE 環境変数・toheros.config.json 自動判定・child フォールバックが残っていない", () => {
    for (const path of [CHILD_SCRIPT_PATH, PARENT_SCRIPT_PATH]) {
      const content = readFileSync(path, "utf8");
      assert.doesNotMatch(content, /REPO_ROLE/);
      assert.doesNotMatch(content, /toheros\.config\.json/);
      assert.doesNotMatch(content, /:-child\}/);
    }
  });

  it("--role 省略時（REPO_ROLE 環境変数や config があっても）および不正値の場合は stderr に Usage を出力して非 0 で終了する", () => {
    withMockGh(({ dir, env, readCalls }) => {
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "toheros.config.json"),
        JSON.stringify({
          repositories: { role: "parent", children: ["org/c"] },
        }),
        "utf8",
      );

      const invalidCases: string[][] = [
        [],
        ["my-org/my-repo"],
        ["--role"],
        ["--role", ""],
        ["--role="],
        ["--role", "standalone"],
        ["--role=invalid", "my-org/my-repo"],
        ["--unknown", "--role", "child"],
      ];

      for (const args of invalidCases) {
        const res = spawnSync("bash", [CHILD_SCRIPT_PATH, ...args], {
          cwd: dir,
          env: { ...env, REPO_ROLE: "parent" },
          encoding: "utf8",
        });
        assert.notEqual(
          res.status,
          0,
          `expected non-zero exit for args: ${JSON.stringify(args)}`,
        );
        assert.match(
          res.stderr,
          /Usage: .*--role <parent\|child>/,
          `expected usage on stderr for args: ${JSON.stringify(args)} (got: ${res.stderr})`,
        );
      }
      assert.deepEqual(readCalls(), []);
    });
  });

  it("--role parent で status:projectgroup のみ、--role child で status:taskgroup のみを含むラベル集合が作成される", () => {
    const allExpected = Object.keys(LABEL_COLORS);

    withMockGh(({ dir, env, readCalls }) => {
      const parentRun = spawnSync(
        "bash",
        [PARENT_SCRIPT_PATH, "--role", "parent", "my-org/parent-repo"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.equal(parentRun.status, 0, parentRun.stderr);
      const parentCalls = readCalls();
      const parentLabels = extractCreatedLabelNames(parentCalls);
      assert.ok(parentLabels.includes("status:projectgroup"));
      assert.ok(parentLabels.includes("status:sync"));
      assert.equal(parentLabels.includes("status:taskgroup"), false);
      assert.deepEqual(
        parentLabels.sort(),
        allExpected.filter((n) => n !== "status:taskgroup").sort(),
      );
      assert.ok(
        parentCalls.every((c) => c.includes("--repo my-org/parent-repo ")),
      );
    });

    withMockGh(({ dir, env, readCalls }) => {
      const childRun = spawnSync(
        "bash",
        [CHILD_SCRIPT_PATH, "my-org/child-repo", "--role=child"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.equal(childRun.status, 0, childRun.stderr);
      const childCalls = readCalls();
      const childLabels = extractCreatedLabelNames(childCalls);
      assert.ok(childLabels.includes("status:taskgroup"));
      assert.equal(childLabels.includes("status:projectgroup"), false);
      assert.equal(childLabels.includes("status:sync"), false);
      assert.deepEqual(
        childLabels.sort(),
        allExpected
          .filter((n) => n !== "status:projectgroup" && n !== "status:sync")
          .sort(),
      );
      assert.ok(
        childCalls.every((c) => c.includes("--repo my-org/child-repo ")),
      );
    });

    withMockGh(({ dir, env, readCalls }) => {
      const omitRepoRun = spawnSync(
        "bash",
        [CHILD_SCRIPT_PATH, "--role", "child"],
        { cwd: dir, env, encoding: "utf8" },
      );
      assert.equal(omitRepoRun.status, 0, omitRepoRun.stderr);
      assert.ok(
        readCalls().every((c) => c.includes("--repo mock-org/mock-repo ")),
      );
    });
  });
});
