import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  assertTagMatchesPackageVersion,
  extractChangelogSection,
  parseTag,
} from "../scripts/release/changelog.ts";
// cli.ts を実行せずに `pnpm typecheck` の対象へ含める（tsconfig の include は scripts/ を含まない）
import type {} from "../scripts/release/cli.ts";

const CHANGELOG = [
  "# Changelog",
  "",
  "## [Unreleased]",
  "",
  "## [1.2.0] - 2026-03-01",
  "",
  "### Added",
  "",
  "- 新機能",
  "",
  "```md",
  "## コードブロック内の見出し",
  "```",
  "",
  "## [1.2.0-rc.1] - 2026-02-20",
  "",
  "- 候補版",
  "",
  "## [1.1.0] - 2026-02-01",
  "",
  "- 初版",
  "",
  "[1.2.0]: https://example.com/v1.2.0",
  "[1.1.0]: https://example.com/v1.1.0",
  "",
].join("\n");

describe("parseTag", () => {
  it("v 接頭辞付きの版数を解析する", () => {
    assert.equal(parseTag("v1.2.3").version, "1.2.3");
    assert.equal(parseTag("v1.2.3-rc.1").version, "1.2.3-rc.1");
  });

  it("不正なタグはエラーにする", () => {
    for (const tag of ["1.2.3", "v1.2", "v01.2.3", "v1.2.3-", "release", ""]) {
      assert.throws(() => parseTag(tag), /不正なタグ形式/, tag);
    }
  });
});

describe("assertTagMatchesPackageVersion", () => {
  it("版数が一致すれば成功する", () => {
    assert.equal(
      assertTagMatchesPackageVersion("v1.2.0", "1.2.0").version,
      "1.2.0",
    );
  });

  it("版数不一致は期待値と実際値を含むエラーにする", () => {
    assert.throws(
      () => assertTagMatchesPackageVersion("v1.2.0", "1.1.0"),
      /期待値 "1\.2\.0".*実際値 "1\.1\.0"/,
    );
  });
});

describe("extractChangelogSection", () => {
  it("見出し行を除き次の節の直前までを返す", () => {
    assert.equal(
      extractChangelogSection(CHANGELOG, "1.2.0"),
      "### Added\n\n- 新機能\n\n```md\n## コードブロック内の見出し\n```",
    );
  });

  it("プレリリース版の節を区別して返す", () => {
    assert.equal(extractChangelogSection(CHANGELOG, "1.2.0-rc.1"), "- 候補版");
  });

  it("末尾節ではリンク参照行を含めない", () => {
    assert.equal(extractChangelogSection(CHANGELOG, "1.1.0"), "- 初版");
  });

  it("CRLF 改行を扱える", () => {
    assert.equal(
      extractChangelogSection(CHANGELOG.replaceAll("\n", "\r\n"), "1.1.0"),
      "- 初版",
    );
  });

  it("節がなければエラーにする", () => {
    assert.throws(
      () => extractChangelogSection(CHANGELOG, "9.9.9"),
      /版数 9\.9\.9 の節/,
    );
  });
});

describe("release cli", () => {
  const cliPath = join(import.meta.dirname, "..", "scripts/release/cli.ts");

  const runCli = (args: string[], pkgVersion: string) => {
    const dir = mkdtempSync(join(tmpdir(), "release-cli-"));
    try {
      writeFileSync(join(dir, "CHANGELOG.md"), CHANGELOG);
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ version: pkgVersion }),
      );
      return spawnSync(
        process.execPath,
        ["--import", import.meta.resolve("tsx"), cliPath, ...args],
        { cwd: dir, encoding: "utf8" },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("check は整合していれば 0 で終了する", () => {
    assert.equal(runCli(["check", "v1.2.0"], "1.2.0").status, 0);
  });

  it("check は版数不一致なら非 0 で終了する", () => {
    const result = runCli(["check", "v1.2.0"], "1.1.0");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /一致しません/);
  });

  it("check は節がなければ非 0 で終了する", () => {
    const result = runCli(["check", "v9.9.9"], "9.9.9");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /節/);
  });

  it("notes は節本文を標準出力へ出す", () => {
    const result = runCli(["notes", "v1.1.0"], "1.2.0");
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "- 初版\n");
  });

  it("引数が不足していれば非 0 で終了する", () => {
    const result = runCli(["check"], "1.2.0");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /使い方/);
  });
});
