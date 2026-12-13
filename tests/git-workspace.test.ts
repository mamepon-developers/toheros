import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type IShellExecutor,
  type ShellCaptureOptions,
  shellQuote,
} from "../core/entities/utility/index.ts";
import { BranchName, CommitSha } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";

const SHA = "a".repeat(40);

function fake(responses: Record<string, string> = {}) {
  const runs: string[] = [];
  const captures: string[] = [];
  const captureOpts: Array<ShellCaptureOptions | undefined> = [];
  const shell = {
    run: (c: string) => void runs.push(c),
    capture: (c: string, opts?: ShellCaptureOptions) => {
      captures.push(c);
      captureOpts.push(opts);
      return responses[c] ?? "";
    },
  } as unknown as IShellExecutor;
  return { ws: new GitWorkspace(shell), runs, captures, captureOpts };
}

describe("GitWorkspace", () => {
  it("checkoutBranch が base / work 起点で shellQuote 済みコマンドを発行する", () => {
    const a = fake();
    a.ws.checkoutBranch(
      new BranchName("main"),
      new BranchName("feature/x'y"),
      "base",
    );
    assert.equal(
      a.runs[0],
      `git fetch origin 'main' && git checkout -B ${shellQuote("feature/x'y")} 'origin/main'`,
    );
    const b = fake();
    b.ws.checkoutBranch(
      new BranchName("main"),
      new BranchName("feature/x"),
      "work",
    );
    assert.equal(
      b.runs[0],
      "git fetch origin 'main' 'feature/x' && git checkout -B 'feature/x' 'origin/feature/x'",
    );
  });

  it("diffAgainst / changedFiles / hasUncommittedChanges / headSha が期待コマンドを発行する", () => {
    const { ws, captures } = fake({
      "git diff 'origin/main...HEAD'": "abcdef",
      "git diff --name-only --no-renames 'origin/main...HEAD'": "a.ts\nb.ts\n",
      "git status --porcelain": " M a.ts\n",
      "git rev-parse HEAD": `${SHA}\n`,
    });
    const main = new BranchName("main");
    assert.equal(ws.diffAgainst(main, 3), "abc");
    assert.deepEqual(ws.changedFiles(main), ["a.ts", "b.ts"]);
    assert.equal(ws.hasUncommittedChanges(), true);
    assert.equal(ws.headSha().getValue(), SHA);
    assert.equal(captures.length, 4);
  });

  it("fetchBase / numstatAgainst / lastCommitDiff / lastCommitChangedFiles が置換前と同一のコマンドを発行する", () => {
    const { ws, runs, captures } = fake({
      "git diff --numstat 'origin/main...HEAD'": "1\t2\ta.ts\n",
      "git diff HEAD~1 HEAD": "abcdef",
      "git diff --name-only HEAD~1 HEAD": "a.ts\n b.ts \n",
    });
    const main = new BranchName("main");
    ws.fetchBase(main);
    assert.deepEqual(runs, ["git fetch origin 'main'"]);
    assert.equal(ws.numstatAgainst(main), "1\t2\ta.ts\n");
    assert.equal(ws.diffLastCommit(3), "abc");
    assert.deepEqual(ws.changedFilesInLastCommit(), ["a.ts", "b.ts"]);
    assert.equal(captures.length, 3);
  });

  it("exportPatch が baseSha・changedFiles・mode/symlink/submodule 変更を返す", () => {
    const raw = [
      `:100644 100755 ${SHA} ${SHA} M`,
      "run.sh",
      `:000000 120000 ${SHA} ${SHA} A`,
      "link",
      `:160000 160000 ${SHA} ${SHA} M`,
      "sub",
      `:100644 100644 ${SHA} ${SHA} M`,
      "plain.ts",
      "",
    ].join("\0");
    const { ws, runs, captures, captureOpts } = fake({
      [`git diff --binary --full-index '${SHA}'`]: "PATCH\n \n",
      [`git diff --raw --no-renames -z '${SHA}'`]: raw,
    });
    const art = ws.exportPatch(CommitSha.of(SHA));
    assert.equal(runs[0], "git add -N .");
    assert.equal(captures.length, 2);
    assert.equal(captureOpts[0]?.trim, false);
    assert.equal(captureOpts[1]?.trim, false);
    assert.equal(art.baseSha.getValue(), SHA);
    assert.equal(art.patch.getValue(), "PATCH\n \n");
    assert.deepEqual(
      art.changedFiles.map((f) => f.getValue()),
      ["run.sh", "link", "sub", "plain.ts"],
    );
    assert.deepEqual(
      art.modeChanges.map((m) => [
        m.path.getValue(),
        m.oldMode.getValue(),
        m.newMode.getValue(),
      ]),
      [
        ["run.sh", "100644", "100755"],
        ["link", "000000", "120000"],
        ["sub", "160000", "160000"],
      ],
    );
  });

  it("不正な base SHA は拒否し、IGitWorkspace は書き込み系メソッドを持たず DI で解決できる", () => {
    assert.throws(() => fake().ws.exportPatch(CommitSha.of("zz")));
    const ws = createContainer({}).get<IGitWorkspace>(DI_TYPES.GitWorkspace);
    assert.ok(ws instanceof GitWorkspace);
    for (const m of ["commit", "push", "rebase"]) assert.equal(m in ws, false);
  });

  it("直近コミットの diff / 変更ファイルが従来と同一のコマンドで取得される", () => {
    const f = fake({
      "git diff HEAD~1 HEAD": "abcdef",
      "git diff --name-only HEAD~1 HEAD": " a.ts\n\nb.ts \n",
    });
    assert.equal(f.ws.diffLastCommit(3), "abc");
    assert.deepEqual(f.ws.changedFilesInLastCommit(), ["a.ts", "b.ts"]);
    assert.deepEqual(f.captures, [
      "git diff HEAD~1 HEAD",
      "git diff --name-only HEAD~1 HEAD",
    ]);
  });
});

describe("GitWorkspace (PromoteRelease 用)", () => {
  it("numstatAgainst / conflictedFiles が置換前と同一のコマンドを発行する", () => {
    const { ws, captures } = fake({
      "git diff --numstat 'origin/main...HEAD'": "1\t2\ta.ts\n",
      "git diff --name-only --diff-filter=U": "a.ts\n b.ts \n\n",
    });
    assert.equal(ws.numstatAgainst(new BranchName("main")), "1\t2\ta.ts\n");
    assert.deepEqual(ws.conflictedFiles(), ["a.ts", "b.ts"]);
    assert.deepEqual(captures, [
      "git diff --numstat 'origin/main...HEAD'",
      "git diff --name-only --diff-filter=U",
    ]);
  });

  it("checkoutCommit と remoteBranchSha が BranchName / CommitSha を受け付けて期待コマンドを発行する (#649)", () => {
    const branch = new BranchName("feature/issue-649");
    const { ws, runs } = fake({
      "git rev-parse --verify --quiet 'refs/remotes/origin/feature/issue-649'": `${SHA}\n`,
    });
    ws.checkoutCommit(CommitSha.of(SHA), branch);
    ws.checkoutCommit(CommitSha.of(SHA), null);
    assert.deepEqual(runs, [
      `git checkout -B 'feature/issue-649' '${SHA}'`,
      `git checkout --detach '${SHA}'`,
    ]);
    assert.equal(ws.remoteBranchSha(branch)?.getValue(), SHA);
    assert.equal(ws.remoteBranchSha(new BranchName("feature/missing")), null);
  });
});
