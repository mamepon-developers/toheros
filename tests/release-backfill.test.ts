import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  type CommandResult,
  runBackfill,
} from "../scripts/release/backfill.ts";
// backfill-cli.ts を実行せずに `pnpm typecheck` の対象へ含める（tsconfig の include は scripts/ を含まない）
import type {} from "../scripts/release/backfill-cli.ts";

const CHANGELOG = [
  "## [1.2.0] - 2026-03-01",
  "",
  "- 二番目の版",
  "",
  "## [1.0.0] - 2026-01-01",
  "",
  "- 初版",
  "",
].join("\n");

const OK: CommandResult = { status: 0, stdout: "", stderr: "" };
const NG: CommandResult = { status: 1, stdout: "", stderr: "boom" };

interface FixtureOptions {
  readonly tags?: readonly string[];
  readonly existing?: readonly string[];
  readonly failing?: readonly string[];
  readonly env?: Record<string, string>;
}

/** `git` / `gh` をモックし、呼び出しと出力を記録する。 */
function fixture({
  tags = ["v1.0.0", "v1.2.0"],
  existing = [],
  failing = [],
  env = { GH_TOKEN: "dummy" },
}: FixtureOptions = {}) {
  const calls: string[][] = [];
  const notes = new Map<string, string>();
  const notesFiles: string[] = [];
  const output = { out: "", err: "" };
  const deps = {
    run: (command: string, args: readonly string[]): CommandResult => {
      calls.push([command, ...args]);
      if (command === "git") {
        return { ...OK, stdout: tags.map((tag) => `${tag}\n`).join("") };
      }
      const [, subcommand, tag = ""] = args;
      if (subcommand === "view") return existing.includes(tag) ? OK : NG;
      const notesFile = args[args.indexOf("--notes-file") + 1] ?? "";
      notesFiles.push(notesFile);
      notes.set(tag, readFileSync(notesFile, "utf8"));
      return failing.includes(tag) ? NG : OK;
    },
    readChangelog: () => CHANGELOG,
    env,
    out: (text: string) => {
      output.out += text;
    },
    err: (text: string) => {
      output.err += text;
    },
  };
  const created = () =>
    calls.filter((c) => c[2] === "create").map((c) => c[3] ?? "");
  const ghCalls = () => calls.filter((c) => c[0] === "gh");
  return { deps, calls, notes, notesFiles, output, created, ghCalls };
}

describe("runBackfill の dry-run", () => {
  it("引数なしでは gh を一度も呼ばない", () => {
    const f = fixture({ env: {} });
    assert.equal(runBackfill([], f.deps), 0);
    assert.equal(f.created().length, 0);
    assert.equal(f.ghCalls().length, 0);
  });

  it("タグごとに作成予定のコマンドと本文を出力する", () => {
    const f = fixture();
    runBackfill([], f.deps);
    for (const [tag, body] of [
      ["v1.0.0", "- 初版"],
      ["v1.2.0", "- 二番目の版"],
    ]) {
      const command = `gh release create ${tag} --title ${tag} --notes-file <tmp> --verify-tag`;
      assert.ok(f.output.out.includes(`$ ${command}\n\n${body}\n`), tag);
    }
  });
});

describe("runBackfill の --execute", () => {
  it("引数配列で gh release create を呼び、本文をファイルで渡して後始末する", () => {
    const f = fixture();
    assert.equal(runBackfill(["--execute"], f.deps), 0);
    assert.deepEqual(f.created(), ["v1.0.0", "v1.2.0"]);
    assert.deepEqual(
      f.calls.find((c) => c[2] === "create"),
      [
        "gh",
        "release",
        "create",
        "v1.0.0",
        "--title",
        "v1.0.0",
        "--notes-file",
        f.notesFiles[0],
        "--verify-tag",
      ],
    );
    assert.equal(f.notes.get("v1.0.0"), "- 初版\n");
    assert.ok(f.notesFiles.every((path) => !existsSync(path)));
  });

  it("Release が既にあるタグは skip する", () => {
    const f = fixture({ existing: ["v1.0.0"] });
    assert.equal(runBackfill(["--execute"], f.deps), 0);
    assert.deepEqual(f.created(), ["v1.2.0"]);
    assert.match(f.output.out, /skip: v1\.0\.0/);
  });

  it("作成に失敗しても他のタグを処理し、非 0 を返す", () => {
    const f = fixture({ failing: ["v1.0.0"] });
    assert.equal(runBackfill(["--execute"], f.deps), 1);
    assert.deepEqual(f.created(), ["v1.0.0", "v1.2.0"]);
    assert.match(f.output.err, /v1\.0\.0: .*boom/);
  });

  it("GH_TOKEN が未設定なら何も実行せず拒否する", () => {
    for (const env of [{}, { GH_TOKEN: "" }] as Record<string, string>[]) {
      const f = fixture({ env });
      assert.throws(() => runBackfill(["--execute"], f.deps), /GH_TOKEN/);
      assert.equal(f.calls.length, 0);
    }
  });
});

describe("runBackfill の対象タグ", () => {
  for (const args of [[], ["--execute"]]) {
    it(`節のないタグは失敗として報告し、他を継続する (${args[0] ?? "dry-run"})`, () => {
      const f = fixture({ tags: ["v1.0.0", "v1.1.0", "v1.2.0"] });
      assert.equal(runBackfill(args, f.deps), 1);
      assert.match(f.output.err, /v1\.1\.0: CHANGELOG に版数 1\.1\.0 の節/);
      assert.match(f.output.out, /v1\.2\.0/);
      assert.ok(!f.created().includes("v1.1.0"));
    });
  }

  it("--tag で対象を絞る", () => {
    const f = fixture();
    assert.equal(runBackfill(["--execute", "--tag", "v1.2.0"], f.deps), 0);
    assert.deepEqual(f.created(), ["v1.2.0"]);
  });

  it("存在しないタグや不正な形式のタグは gh に渡さない", () => {
    const f = fixture({ tags: ["v1;rm"] });
    const args = ["--execute", "--tag", "v1;rm", "--tag", "--draft"];
    assert.equal(runBackfill(args, f.deps), 1);
    assert.equal(f.ghCalls().length, 0);
    assert.match(f.output.err, /v1;rm: 不正なタグ形式/);
    assert.match(f.output.err, /--draft: ローカルにタグがありません/);
  });

  it("不明な引数や値のない --tag はエラーにする", () => {
    for (const args of [["--excute"], ["--tag"]]) {
      const f = fixture();
      assert.throws(() => runBackfill(args, f.deps), /使い方/);
      assert.equal(f.calls.length, 0);
    }
  });
});
