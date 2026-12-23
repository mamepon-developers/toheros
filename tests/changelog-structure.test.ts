// CHANGELOG.md の構造を検証する。git やネットワークに依存せず、ファイルの自己整合のみを見る。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { extractChangelogSection } from "../scripts/release/changelog.ts";

const UNRELEASED_HEADING = "## [Unreleased]";
const VERSION_HEADING = /^## \[(\d+\.\d+\.\d+)\] - \d{4}-\d{2}-\d{2}$/;
const BREAKING_LINE = /^破壊的変更: (あり|なし)$/m;
const BULLET = /^\s*[-*+] /;
const REFERENCE = /#\d+|\b[0-9a-f]{7,40}\b/;
const CALLER_PREFIX = "呼び出し側の更新:";
const CALLER_LINE = /^呼び出し側の更新: (必要|不要)$/;
const CALLER_NONE = /^- (親用|子用): なし$/;
/** 呼び出し側テンプレートが親用・子用に分かれた版。 */
const ROLE_SPLIT_VERSION = "3.0.0";

/** 箇条書きを、字下げされた継続行を含む 1 項目ずつにまとめて返す。 */
function collectBullets(lines: readonly string[]): string[] {
  const bullets: string[] = [];
  let continuing = false;
  for (const line of lines) {
    if (BULLET.test(line)) {
      bullets.push(line);
      continuing = true;
    } else if (continuing && /^\s+\S/.test(line)) {
      bullets.push(`${bullets.pop()} ${line.trim()}`);
    } else {
      continuing = false;
    }
  }
  return bullets;
}

/** 「呼び出し側の更新」の行と直下の箇条書きが占める範囲。行がなければ undefined。 */
function callerBlock(
  lines: readonly string[],
): { start: number; end: number } | undefined {
  const start = lines.findIndex((line) => line.startsWith(CALLER_PREFIX));
  if (start < 0) return undefined;
  let end = start + 1;
  while (end < lines.length && /^($|\s|[-*+] )/.test(lines[end] ?? "")) end++;
  return { start, end };
}

/** 「呼び出し側の更新」欄の違反を列挙する。 */
function callerViolations(version: string, body: string): string[] {
  const lines = body.split("\n");
  const fields = lines.filter((line) => line.startsWith(CALLER_PREFIX));
  const block = callerBlock(lines);
  if (fields.length !== 1 || block === undefined) {
    return [`${version}: ${CALLER_PREFIX} の行がちょうど 1 つではありません`];
  }
  const value = CALLER_LINE.exec(fields[0] ?? "")?.[1];
  if (value === undefined) {
    return [`${version}: 呼び出し側の更新の値が 必要 / 不要 ではありません`];
  }

  const violations: string[] = [];
  const breaking = lines.findIndex((line) => BREAKING_LINE.test(line));
  const category = lines.findIndex((line) => line.startsWith("### "));
  if (block.start < breaking || (category >= 0 && block.start > category)) {
    violations.push(
      `${version}: 呼び出し側の更新は破壊的変更の後、分類見出しの前に書きます`,
    );
  }
  if (value === "不要") return violations;

  const bullets = collectBullets(lines.slice(block.start + 1, block.end));
  const labels =
    compareVersions(version, ROLE_SPLIT_VERSION) < 0
      ? ["共通"]
      : ["親用", "子用"];
  for (const label of labels) {
    if (!bullets.some((bullet) => bullet.startsWith(`- ${label}: `))) {
      violations.push(`${version}: ${label} の箇条書きがありません`);
    }
  }
  if (bullets.every((bullet) => CALLER_NONE.test(bullet))) {
    violations.push(`${version}: 差し替えるファイルの箇条書きがありません`);
  }
  for (const bullet of bullets) {
    if (!CALLER_NONE.test(bullet) && !REFERENCE.test(bullet)) {
      violations.push(`${version}: PR 番号・SHA がありません: ${bullet}`);
    }
  }
  return violations;
}

/** 節本文のうち、変更点にあたる箇条書きを返す。 */
function changeBullets(body: string): string[] {
  const lines = body.split("\n");
  // 呼び出し側の更新の箇条書きは callerViolations で別に検査する
  const block = callerBlock(lines);
  if (block) lines.splice(block.start, block.end - block.start);
  // 「破壊的変更: あり」の直後（最初の `###` より前）は影響の説明なので、参照を求めない
  const firstCategory = lines.findIndex((line) => line.startsWith("### "));
  const hasBreaking = BREAKING_LINE.exec(body)?.[1] === "あり";
  return collectBullets(
    hasBreaking ? lines.slice(Math.max(firstCategory, 0)) : lines,
  );
}

function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

/** 構造上の違反を列挙する。違反がなければ空配列。 */
function findViolations(markdown: string): string[] {
  const violations: string[] = [];
  const headings = markdown
    .split(/\r?\n/)
    .filter((line) => line.startsWith("## "));

  if (headings[0] !== UNRELEASED_HEADING) {
    violations.push(`先頭の節が ${UNRELEASED_HEADING} ではありません`);
  }

  let previous: string | undefined;
  for (const heading of headings) {
    const isUnreleased = heading === UNRELEASED_HEADING;
    const version = isUnreleased
      ? "Unreleased"
      : VERSION_HEADING.exec(heading)?.[1];
    if (version === undefined) {
      violations.push(`見出しの形式が不正です: ${heading}`);
      continue;
    }

    const body = extractChangelogSection(markdown, version);
    if (!isUnreleased) {
      if (previous !== undefined && compareVersions(previous, version) <= 0) {
        violations.push(`版数が降順ではありません: ${previous} → ${version}`);
      }
      previous = version;
      if (body === "") {
        violations.push(`${version}: 節の本文が空です`);
      }
      if (!BREAKING_LINE.test(body)) {
        violations.push(`${version}: 破壊的変更の明記がありません`);
      }
      violations.push(...callerViolations(version, body));
    }

    for (const bullet of changeBullets(body)) {
      if (!REFERENCE.test(bullet)) {
        violations.push(`${version}: PR 番号・SHA がありません: ${bullet}`);
      }
    }
  }
  return violations;
}

const VALID = `# Changelog

## [Unreleased]

### Added

- 未リリースの変更 (#3)

## [1.10.0] - 2026-01-02

破壊的変更: あり

- 設定キーを削除しました。

呼び出し側の更新: 必要

- 共通: a.yml を差し替え (#2)

### Removed

- 設定キー (#2)

## [1.9.0] - 2026-01-01

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 最初の変更
  (41b7199)

[1.9.0]: https://example.com/releases/tag/v1.9.0
`;

describe("CHANGELOG.md の構造", () => {
  it("実際の CHANGELOG.md に違反がない", () => {
    const markdown = readFileSync(
      new URL("../CHANGELOG.md", import.meta.url),
      "utf8",
    );
    assert.match(markdown, /^## \[\d+\.\d+\.\d+\]/m);
    assert.deepEqual(findViolations(markdown), []);
  });

  it("正しい構造の Markdown は違反なしと判定する", () => {
    assert.deepEqual(findViolations(VALID), []);
  });

  const invalidCases = [
    {
      name: "破壊的変更の明記が欠けた節",
      markdown: VALID.replace("破壊的変更: なし\n", ""),
      expected: /1\.9\.0: 破壊的変更の明記がありません/,
    },
    {
      name: "版数の順序違反",
      markdown: VALID.replace("[1.10.0]", "[1.8.0]"),
      expected: /版数が降順ではありません: 1\.8\.0 → 1\.9\.0/,
    },
    {
      name: "版数の重複",
      markdown: VALID.replace("[1.10.0]", "[1.9.0]"),
      expected: /版数が降順ではありません: 1\.9\.0 → 1\.9\.0/,
    },
    {
      name: "先頭にない Unreleased 節",
      markdown: VALID.replace(UNRELEASED_HEADING, "## [2.0.0] - 2026-01-03"),
      expected: /先頭の節が/,
    },
    {
      name: "日付のない版の見出し",
      markdown: VALID.replace(" - 2026-01-01", ""),
      expected: /見出しの形式が不正です: ## \[1\.9\.0\]/,
    },
    {
      name: "本文が空の節",
      markdown: `${UNRELEASED_HEADING}\n\n## [1.0.0] - 2026-01-01\n`,
      expected: /1\.0\.0: 節の本文が空です/,
    },
    {
      name: "PR 番号・SHA のない変更点",
      markdown: VALID.replace("設定キー (#2)", "設定キー"),
      expected: /1\.10\.0: PR 番号・SHA がありません/,
    },
    {
      name: "6 桁の SHA しかない変更点",
      markdown: VALID.replace("41b7199", "41b719"),
      expected: /1\.9\.0: PR 番号・SHA がありません/,
    },
    {
      name: "PR 番号・SHA のない未リリースの変更点",
      markdown: VALID.replace(" (#3)", ""),
      expected: /Unreleased: PR 番号・SHA がありません/,
    },
    {
      name: "呼び出し側の更新の欄がない節",
      markdown: VALID.replace("呼び出し側の更新: 不要\n", ""),
      expected: /1\.9\.0: 呼び出し側の更新: の行がちょうど 1 つではありません/,
    },
    {
      name: "呼び出し側の更新の欄が重複した節",
      markdown: VALID.replace(
        "呼び出し側の更新: 不要\n",
        "呼び出し側の更新: 不要\n呼び出し側の更新: 不要\n",
      ),
      expected: /1\.9\.0: 呼び出し側の更新: の行がちょうど 1 つではありません/,
    },
    {
      name: "呼び出し側の更新の不正な値",
      markdown: VALID.replace(
        "呼び出し側の更新: 不要",
        "呼び出し側の更新: なし",
      ),
      expected: /1\.9\.0: 呼び出し側の更新の値が/,
    },
    {
      name: "必要なのに箇条書きがない節",
      markdown: VALID.replace("- 共通: a.yml を差し替え (#2)\n", ""),
      expected: /1\.10\.0: 差し替えるファイルの箇条書きがありません/,
    },
    {
      name: "親子分割後の版で親用・子用に分けていない箇条書き",
      markdown: VALID.replace("[1.10.0]", "[3.0.0]"),
      expected: /3\.0\.0: 親用 の箇条書きがありません/,
    },
    {
      name: "親用・子用がどちらも「なし」の必要な版",
      markdown: VALID.replace("[1.10.0]", "[3.0.0]").replace(
        "- 共通: a.yml を差し替え (#2)",
        "- 親用: なし\n- 子用: なし",
      ),
      expected: /3\.0\.0: 差し替えるファイルの箇条書きがありません/,
    },
    {
      name: "PR 番号・SHA のない呼び出し側の箇条書き",
      markdown: VALID.replace("を差し替え (#2)", "を差し替え"),
      expected: /1\.10\.0: PR 番号・SHA がありません: - 共通/,
    },
  ];

  for (const { name, markdown, expected } of invalidCases) {
    it(`${name}を検出する`, () => {
      assert.match(findViolations(markdown).join("\n"), expected);
    });
  }
});
