import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { ErrorCode, ok } from "../core/entities/errors/index.ts";
import {
  CommitSha,
  DisplayLocale,
  FlagVo,
  ItemStateVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildApplyContainer } from "../src/di.config.ts";
import { PromoteReleaseApplyHandler } from "../src/handler/implement/PromoteReleaseApplyHandler.ts";
import type { IPromoteReleaseApplyHandler } from "../src/handler/interfaces/IPromoteReleaseApplyHandler.ts";

const SHA = CommitSha.of("a".repeat(40));
const baseCtx = {
  pullRequest: {
    repository: new RepositorySlug("o/r"),
    pullRequestNumber: new PullRequestNumber(10),
    baseBranch: { getValue: () => "main" },
    headBranch: { getValue: () => "feature/issue-10" },
    labels: [],
  },
  prState: ItemStateVo.Open,
  linkedIssue: null,
  config: { locale: DisplayLocale.Ja, aiLabel: new TextVo("AI") },
} as never;

describe("PromoteReleaseApplyHandler (#967)", () => {
  it("buildApplyContainer でシングルトン解決でき、PromoteReleaseHandler.ts が 500 行以下である", () => {
    const c = buildApplyContainer({});
    const a = c.get<IPromoteReleaseApplyHandler>(
      DI_TYPES.PromoteReleaseApplyHandler,
    );
    assert.ok(a);
    assert.equal(a, c.get(DI_TYPES.PromoteReleaseApplyHandler));
    const lines = readFileSync(
      join(
        import.meta.dirname,
        "../src/handler/implement/PromoteReleaseHandler.ts",
      ),
      "utf8",
    ).split("\n").length;
    assert.ok(lines <= 500, `Expected <= 500 lines, got ${lines}`);
  });

  it("ReadyDirect は squashMerge 後に finalizeMerged を呼び、非 artifact の Ready は ValidationError で拒否する", async () => {
    let merged = 0;
    const h = new PromoteReleaseApplyHandler(
      {} as never,
      {} as never,
      {} as never,
      { squashMerge: async () => void merged++ } as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      {
        isMergedProjectIntegrationOnTag: () => false,
        isMergedNonDefaultBranchPr: () => false,
        isProjectIntegrationPr: () => false,
      } as never,
      {
        finalizeMerged: async () =>
          ok(ErrorCode.Success, {
            outcome: PromoteReleaseOutcomeVo.Merged,
            rebased: new FlagVo(false),
            explicitlyClosedIssue: new FlagVo(false),
            advancedParent: new FlagVo(false),
          }),
        escalateWait: async () => ok(ErrorCode.Success, {} as never),
      } as never,
      {
        reloadLatest: async () => ({ headSha: SHA, approvedCommitId: SHA }),
        isStale: () => false,
      } as never,
    );
    const direct = await h.apply(
      baseCtx,
      {
        outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
      } as never,
      null,
    );
    assert.equal(
      direct.success && direct.data?.outcome,
      PromoteReleaseOutcomeVo.Merged,
    );
    assert.equal(merged, 1);

    const rejected = await h.apply(
      baseCtx,
      {
        outcome: PromoteReleasePrepareOutcomeVo.Ready,
        expectedRemote: SHA,
        rebaseClean: new FlagVo(true),
      } as never,
      null,
    );
    assert.equal(rejected.success, false);
    assert.equal(rejected.code, ErrorCode.ValidationError);
  });
});
