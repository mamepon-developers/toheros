import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  type PatchArtifactDto,
  serializePatchArtifact,
} from "../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  BranchName,
  CommitSha,
  GitAuthorVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { GitPublisher } from "../src/workspace/implement/GitPublisher.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);

function fake(opts: { head?: string; failOn?: RegExp } = {}) {
  const runs: string[] = [];
  const captures: string[] = [];
  const shell = {
    run: (c: string) => {
      runs.push(c);
      if (opts.failOn?.test(c)) throw new Error("fail");
    },
    capture: (c: string) => {
      captures.push(c);
      if (c.startsWith("git diff --name-only")) return "x.ts\ny.ts\n";
      return `${opts.head ?? A}\n`;
    },
  } as unknown as IShellExecutor;
  return { pub: new GitPublisher(shell), runs, captures };
}

const patch: PatchArtifactDto = {
  baseSha: CommitSha.of(A),
  patch: new TextVo("diff --git a/x b/x\n"),
  changedFiles: [new TextVo("x")],
  modeChanges: [],
};

describe("GitPublisher", () => {
  it("applyVerified は HEAD 不一致で失敗しコマンドを発行しない", () => {
    const f = fake({ head: B });
    assert.throws(() => f.pub.applyVerified(patch, CommitSha.of(A)));
    assert.deepEqual(f.runs, []);
  });

  it("applyVerified は check → apply --index → commit の順に実行する", () => {
    const f = fake();
    const sha = f.pub.applyVerified(patch, CommitSha.of(A), { message: "m" });
    assert.equal(sha.getValue(), A);
    assert.match(f.runs[0] ?? "", /^git apply --check /);
    assert.match(f.runs[1] ?? "", /^git apply --index /);
    assert.match(f.runs[2] ?? "", /git commit -m 'm'$/);
  });

  it("git apply --check 失敗時は commit / push を行わない", () => {
    const f = fake({ failOn: /git apply --check/ });
    assert.throws(() => f.pub.applyVerified(patch, CommitSha.of(A)));
    assert.equal(f.runs.length, 1);
  });

  it("push は expectedRemote 指定時のみ --force-with-lease を付与する", () => {
    const f = fake();
    f.pub.push(new BranchName("feature/x"), CommitSha.of(B));
    f.pub.push(new BranchName("feature/x"), null);
    assert.equal(
      f.runs[0],
      `git push '--force-with-lease=feature/x:${B}' origin 'feature/x'`,
    );
    assert.equal(f.runs[1], "git push origin 'feature/x'");
    assert.ok(!f.runs[1]?.includes("force"));
  });

  it("push は expectNewBranch かつ expectedRemote null のとき --force-with-lease=<branch>: を付与する", () => {
    const f = fake();
    f.pub.push(new BranchName("feature/x"), null, { expectNewBranch: true });
    f.pub.push(new BranchName("feature/x"), null, { expectNewBranch: false });
    f.pub.push(new BranchName("feature/x"), CommitSha.of(B), {
      expectNewBranch: true,
    });
    assert.equal(
      f.runs[0],
      "git push '--force-with-lease=feature/x:' origin 'feature/x'",
    );
    assert.equal(f.runs[1], "git push origin 'feature/x'");
    assert.equal(
      f.runs[2],
      `git push '--force-with-lease=feature/x:${B}' origin 'feature/x'`,
    );
  });

  it("applyVerified は GitAuthorVo 指定時に user.name / user.email を shellQuote して設定する (#649)", () => {
    const f = fake();
    const author = GitAuthorVo.of(
      "app's[bot]",
      "app[bot]@users.noreply.github.com",
    );
    f.pub.applyVerified(patch, CommitSha.of(A), { message: "m", author });
    assert.match(
      f.runs[2] ?? "",
      /^git config user\.name 'app'\\''s\[bot\]' && git config user\.email 'app\[bot\]@users\.noreply\.github\.com' && git commit -m 'm'$/,
    );
  });

  it("rebaseOnto は成功時 rebased=true を返す", () => {
    const f = fake();
    const r = f.pub.rebaseOnto(
      new BranchName("main"),
      new BranchName("feature/x"),
    );
    assert.equal(r.rebased.getValue(), true);
    assert.deepEqual(
      r.conflictedFiles.map((c) => c.getValue()),
      [],
    );
  });

  it("rebaseOnto は競合時に conflict を返し rebase --abort する", () => {
    const f = fake({ failOn: /^git rebase 'origin\/main'/ });
    const r = f.pub.rebaseOnto(
      new BranchName("main"),
      new BranchName("feature/x"),
    );
    assert.equal(r.rebased.getValue(), false);
    assert.deepEqual(
      r.conflictedFiles.map((c) => c.getValue()),
      ["x.ts", "y.ts"],
    );
    assert.ok(f.runs.includes("git rebase --abort"));
  });

  it("実 git で exportPatch → JSON ラウンドトリップ → applyVerified が末尾空行コンテキスト・行末空白・新規ファイル・バイナリを含むパッチを破損せず適用できる", () => {
    const thinkDir = mkdtempSync(join(tmpdir(), "toheros-real-think-"));
    const applyDir = mkdtempSync(join(tmpdir(), "toheros-real-apply-"));
    const shell = new ShellExecutor({
      // テスト出力のノイズを抑えつつ、defaultCapture と同一の非モック capture を使う
      runFn: (cmd, opts) => new ShellExecutor().capture(cmd, opts),
    });
    const ws = new GitWorkspace(shell);
    const pub = new GitPublisher(shell);
    try {
      shell.run(
        "git init -q && git config user.email test@example.com && git config user.name tester",
        { cwd: thinkDir },
      );
      // パッチ全体の最終行が空行コンテキスト (" \n") になるよう辞書順末尾のファイル名にする
      writeFileSync(
        join(thinkDir, "z-context-blank.ts"),
        "const a = 1;\nconst b = 2;\nconst c = 3;\n\nconst d = 4;\n",
      );
      writeFileSync(join(thinkDir, "trailing-ws.ts"), "line1\n");
      shell.run("git add . && git commit -qm base", { cwd: thinkDir });
      const baseSha = ws.headSha({ cwd: thinkDir });

      rmSync(applyDir, { recursive: true, force: true });
      shell.run(`git clone -q '${thinkDir}' '${applyDir}'`);

      // Think 側での変更（空行コンテキスト末尾・行末スペース・未追跡新規ファイル・バイナリ）
      writeFileSync(
        join(thinkDir, "z-context-blank.ts"),
        "const a = 100;\nconst b = 2;\nconst c = 3;\n\nconst d = 4;\n",
      );
      writeFileSync(join(thinkDir, "trailing-ws.ts"), "line1\nadded   \n");
      writeFileSync(
        join(thinkDir, "untracked.ts"),
        "export const fresh = 1;\n",
      );
      const binPayload = Buffer.from([0, 1, 2, 255, 0, 128, 64]);
      writeFileSync(join(thinkDir, "asset.bin"), binPayload);

      const exported = ws.exportPatch(baseSha, { cwd: thinkDir });
      assert.ok(exported.patch.getValue().endsWith("\n \n"));

      const rawJson = serializePatchArtifact(exported);
      const parsed = JSON.parse(rawJson) as {
        baseSha: string;
        patch: string;
        changedFiles: string[];
        modeChanges: Array<{ path: string; oldMode: string; newMode: string }>;
      };
      const rehydrated: PatchArtifactDto = {
        baseSha: CommitSha.of(parsed.baseSha),
        patch: new TextVo(parsed.patch),
        changedFiles: parsed.changedFiles.map((f) => new TextVo(f)),
        modeChanges: parsed.modeChanges.map((m) => ({
          path: new TextVo(m.path),
          oldMode: new TextVo(m.oldMode),
          newMode: new TextVo(m.newMode),
        })),
      };

      const committed = pub.applyVerified(rehydrated, baseSha, {
        cwd: applyDir,
        author: GitAuthorVo.DEFAULT_BOT,
        message: "feat: apply verified patch",
      });
      assert.equal(committed.isValid(), true);
      assert.notEqual(committed.getValue(), baseSha.getValue());
      assert.equal(
        readFileSync(join(applyDir, "z-context-blank.ts"), "utf8"),
        "const a = 100;\nconst b = 2;\nconst c = 3;\n\nconst d = 4;\n",
      );
      assert.equal(
        readFileSync(join(applyDir, "trailing-ws.ts"), "utf8"),
        "line1\nadded   \n",
      );
      assert.equal(
        readFileSync(join(applyDir, "untracked.ts"), "utf8"),
        "export const fresh = 1;\n",
      );
      assert.equal(
        readFileSync(join(applyDir, "asset.bin")).equals(binPayload),
        true,
      );
    } finally {
      rmSync(thinkDir, { recursive: true, force: true });
      rmSync(applyDir, { recursive: true, force: true });
    }
  });
});
