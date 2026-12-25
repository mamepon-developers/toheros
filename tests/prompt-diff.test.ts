import "reflect-metadata";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { MAX_REVIEW_DIFF_CHARS } from "../core/entities/constants/index.ts";
import {
  formatPromptDiff,
  type IShellExecutor,
} from "../core/entities/utility/index.ts";
import { BranchName } from "../core/entities/vo/index.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";

const block = (path: string, lines = 1, mark = "x"): string =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1,${lines} @@\n${`+${mark}\n`.repeat(lines)}`;

describe("formatPromptDiff", () => {
  it("空の差分は空文字を返す", () => {
    assert.equal(formatPromptDiff("", 100), "");
  });

  it("一覧を先頭に置き、実装 → テスト → ドキュメントの順（同一優先度は元の順）で格納する", () => {
    const out = formatPromptDiff(
      [
        "CHANGELOG.md",
        "README.md",
        "docs/a.txt",
        "src/b.test.ts",
        "src/z.ts",
        "tests/a.ts",
        "src/a.ts",
      ]
        .map((p) => block(p))
        .join(""),
      MAX_REVIEW_DIFF_CHARS,
    );
    assert.match(
      out,
      /^## 変更ファイル一覧（7 件）\n- \[変更\] CHANGELOG\.md\n/,
    );
    assert.deepEqual(
      [...out.matchAll(/^diff --git a\/(\S+)/gm)].map((m) => m[1]),
      [
        "src/z.ts",
        "src/a.ts",
        "src/b.test.ts",
        "tests/a.ts",
        "CHANGELOG.md",
        "README.md",
        "docs/a.txt",
      ],
    );
  });

  it("大きな README 差分があっても src と tests を保持し、省略注記を出力する", () => {
    const out = formatPromptDiff(
      block("README.md", 2000) + block("src/a.ts") + block("tests/a.test.ts"),
      500,
    );
    assert.ok(out.includes(block("src/a.ts")));
    assert.ok(out.includes(block("tests/a.test.ts")));
    assert.ok(out.includes("... [diff truncated for README.md]"));
    assert.ok(out.includes("- [変更] README.md"));
  });

  it("本文が上限ちょうどなら欠落せず、1 文字でも超えると切り詰める", () => {
    const diff = block("src/a.ts", 20);
    assert.ok(formatPromptDiff(diff, diff.length).endsWith(diff));
    assert.ok(
      formatPromptDiff(diff, diff.length - 1).includes(
        "... [diff truncated for src/a.ts]",
      ),
    );
  });

  it("単一の巨大ファイルは行単位で切り詰め、収まらないファイルは省略ファイルに記録する", () => {
    const out = formatPromptDiff(
      block("src/big.ts", 5000, "あ😀") + block("src/next.ts", 100),
      300,
    );
    assert.match(out, /\+あ😀\n\.\.\. \[diff truncated for src\/big\.ts\]\n/);
    assert.doesNotMatch(out, /\p{Surrogate}/u);
    assert.match(out, /## 本文を省略したファイル\n- src\/next\.ts\n/);
    assert.ok(out.length < 600);
  });

  it("新規・削除・リネーム・引用符付きパスを区別し、trim 済み入力も扱う", () => {
    const out = formatPromptDiff(
      [
        "diff --git a/n.ts b/n.ts\nnew file mode 100644\nindex 0000000..e69de29\n",
        "diff --git a/d.ts b/d.ts\ndeleted file mode 100644\n--- a/d.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n",
        "diff --git a/old.ts b/new.ts\nsimilarity index 100%\nrename from old.ts\nrename to new.ts\n",
        'diff --git "a/docs/\\343\\201\\202.md" "b/docs/\\343\\201\\202.md"\nold mode 100644\nnew mode 100755',
      ].join(""),
      MAX_REVIEW_DIFF_CHARS,
    );
    assert.ok(out.includes("- [追加] n.ts\n"));
    assert.ok(out.includes("- [削除] d.ts\n"));
    assert.ok(out.includes("- [リネーム] old.ts -> new.ts\n"));
    assert.ok(out.includes("- [変更] docs/あ.md\n"));
  });
});

describe("GitWorkspace.diffWorkingTreeAgainst", () => {
  it("merge-base から作業ツリーまでの差分（コミット済み・未コミット・未追跡）を返す", () => {
    const dir = mkdtempSync(join(tmpdir(), "prompt-diff-"));
    try {
      const sh = (c: string): string =>
          execFileSync("sh", ["-c", c], { cwd: dir, encoding: "utf8" }),
        commit = "git -c user.name=t -c user.email=t@example.com commit -qm c";
      sh("git init -q");
      writeFileSync(join(dir, "base.ts"), "base\n");
      sh(`git add . && ${commit}`);
      sh("git update-ref refs/remotes/origin/main HEAD");
      writeFileSync(join(dir, "committed.ts"), "committed\n");
      sh(`git add . && ${commit}`);
      writeFileSync(join(dir, "base.ts"), "edited\n");
      writeFileSync(join(dir, "untracked.ts"), "untracked\n");
      const ws = new GitWorkspace({
        run: (c: string) => void sh(c),
        capture: (c: string) => sh(c),
      } as unknown as IShellExecutor);
      const out = ws.diffWorkingTreeAgainst(new BranchName("main"), {
        cwd: dir,
      });
      for (const line of ["+committed", "+edited", "+untracked"])
        assert.ok(out.includes(line), line);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
