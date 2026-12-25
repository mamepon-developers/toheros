import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  IssueNumber,
  PositiveIntVo,
  PullRequestNumber,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { ImplementThinkHandler } from "../src/handler/implement/ImplementThinkHandler.ts";
import { RevisePrThinkHandler } from "../src/handler/implement/RevisePrThinkHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IRevisionLogic } from "../src/logic/interfaces/IRevisionLogic.ts";

const container = createContainer({});
const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);
const kanbanLogic = container.get<IKanbanLogic>(DI_TYPES.KanbanLogic);
const revisionLogic = container.get<IRevisionLogic>(DI_TYPES.RevisionLogic);
const config = configLogic.normalizeConfig({});

const patch = (path: string): string =>
  `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -0,0 +1 @@\n+x\n`;
const CUMULATIVE = patch("src/committed.ts") + patch("src/uncommitted.ts");
const unchecked = [
  { index: new CountVo(0), text: new TextVo("do"), details: new TextVo("") },
];

function setup() {
  const bases: string[] = [],
    implemented: string[] = [];
  const claude = {
    runAgent: async () => {},
    runJson: async (o: {
      variables: { toPlain(): Record<string, unknown> };
    }) => {
      const diff = o.variables.toPlain().IMPLEMENTED_DIFF;
      if (diff !== undefined) implemented.push(String(diff));
      return { verified_indices: [0], unmet_required_indices: [] };
    },
  };
  const shell = { setupPackageManager: () => {}, runQualityGates: () => {} };
  const git = {
    remoteBranchSha: () => null,
    hasUncommittedChanges: () => true,
    diffAgainst: () => patch("src/committed.ts"),
    diffWorkingTreeAgainst: (base: BranchName) => {
      bases.push(base.getValue());
      return CUMULATIVE;
    },
    exportPatch: (baseSha: CommitSha) => ({
      baseSha,
      patch: new TextVo(patch("src/uncommitted.ts")),
      changedFiles: [new TextVo("src/uncommitted.ts")],
      modeChanges: [],
    }),
  };
  return { bases, implemented, claude, shell, git };
}

const issue = {
  issueNumber: new IssueNumber(1),
  title: new TextVo("t"),
  body: new BodyVo("- [ ] do"),
};

describe("検収へ渡す IMPLEMENTED_DIFF", () => {
  for (const [name, baseBranch, expected] of [
    ["baseBranch 対比の作業ツリー累積差分", new BranchName("develop"), true],
    ["baseBranch が無い場合は artifact.patch", null, false],
  ] as const) {
    it(`ImplementThinkHandler は${name}を渡す`, async () => {
      const s = setup();
      const handler = new ImplementThinkHandler(
        configLogic,
        kanbanLogic,
        revisionLogic,
        s.claude as never,
        { extractUncheckedChecklist: () => unchecked } as never,
        s.shell as never,
        s.git as never,
      );
      await handler.think(
        { issue, config } as never,
        {
          baseSha: CommitSha.of("1".repeat(40)),
          baseBranch,
          resume: null,
          currentIssueBody: new TextVo("- [ ] do"),
          decidedCandidatePaths: [],
        } as never,
      );
      assert.equal(s.implemented.length, 1);
      assert.ok(s.implemented[0]?.includes("- [変更] src/uncommitted.ts"));
      assert.equal(s.implemented[0]?.includes("src/committed.ts"), expected);
      assert.deepEqual(s.bases, expected ? ["develop"] : []);
    });
  }

  it("RevisePrThinkHandler は PR の baseBranch 対比の作業ツリー累積差分を渡す", async () => {
    const dir = mkdtempSync(join(tmpdir(), "revise-diff-"));
    try {
      const s = setup();
      const handler = new RevisePrThinkHandler(
        configLogic,
        revisionLogic,
        kanbanLogic,
        s.claude as never,
        s.shell as never,
        s.git as never,
      );
      await handler.think(
        {
          config,
          artifactDir: new TextVo(dir),
          linkedIssue: issue,
          inlineComments: [],
          reviews: [],
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(2),
            title: new TextVo("t"),
            baseBranch: new BranchName("develop"),
            headBranch: new BranchName("feature/x"),
          },
        } as never,
        {
          iteration: new PositiveIntVo(1),
          maxIterations: new PositiveIntVo(3),
          feedbackMarkdown: new TextVo("fix"),
          expectedRemote: CommitSha.of("1".repeat(40)),
          decidedCandidatePaths: [],
        } as never,
        async (_c, err) => {
          throw err;
        },
      );
      assert.equal(s.implemented.length, 1);
      assert.ok(s.implemented[0]?.includes("- [変更] src/committed.ts"));
      assert.ok(s.implemented[0]?.includes("- [変更] src/uncommitted.ts"));
      assert.deepEqual(s.bases, ["develop"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
