import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { PromoteReleasePrepareDto } from "../core/entities/dto/index.ts";
import { resolvePromoteReleaseArtifactPaths } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";

const SHA = "d".repeat(40);
const writeJson = (p: string, v: unknown) =>
  writeFileSync(p, JSON.stringify(v));
const withTmp = async (fn: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "prbl-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const mk = (env: NodeJS.ProcessEnv = {}) =>
  buildBaseContainer({ GITHUB_REPOSITORY: "owner/repo", ...env });
const facade = (env: NodeJS.ProcessEnv = {}) =>
  mk(env).get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader);

describe("PromoteReleaseBundleLoader", () => {
  it("STAGE_ARTIFACT_DIR 未設定・コンテキスト欠落でエラー", () =>
    withTmp(async (dir) => {
      await assert.rejects(
        () => facade().loadPromoteReleaseThinkInput(),
        /STAGE_ARTIFACT_DIR is required for promote-release-think/,
      );
      await assert.rejects(
        () => facade().loadPromoteReleaseApplyInput(),
        /STAGE_ARTIFACT_DIR is required for promote-release-apply/,
      );
      await assert.rejects(
        () =>
          facade({ STAGE_ARTIFACT_DIR: dir }).loadPromoteReleaseThinkInput(),
        /Missing promote-release context artifact/,
      );
    }));

  it("persistDirectApplyBundle の出力・上書き抑止と Think/Apply 入力の復元", () =>
    withTmp(async (dir) => {
      const c = mk({ STAGE_ARTIFACT_DIR: dir }),
        f = c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader),
        config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({}),
        context = {
          pullRequest: {
            repository: new vo.RepositorySlug("owner/repo"),
            pullRequestNumber: new vo.PullRequestNumber(9),
            linkedIssueNumber: null,
            headBranch: new vo.BranchName("feature/issue-782"),
            baseBranch: new vo.BranchName("main"),
            title: new vo.TextVo("title"),
            body: new vo.BodyVo("body"),
            labels: [new vo.LabelName("AI")],
          },
          prState: vo.ItemStateVo.from("open"),
          linkedIssue: null,
          config,
          defaultBranch: new vo.BranchName("main"),
          runUrl: "https://example.com/run",
        } as never,
        prepared: PromoteReleasePrepareDto = {
          outcome: vo.PromoteReleasePrepareOutcomeVo.EscalatedWait,
          directMergeError: new vo.TextVo("err"),
          rebaseClean: new vo.FlagVo(false),
          conflictedFiles: [new vo.TextVo("a.ts")],
          baseSha: null,
          expectedRemote: vo.CommitSha.of(SHA),
          result: null,
          contextJson: new vo.TextVo("{}"),
          escalationReason: new vo.TextVo("blocked"),
        };
      const kind = "promote-release" as const;
      f.persistDirectApplyBundle?.({ kind, context, prepared });
      const { contextPath } = resolvePromoteReleaseArtifactPaths(dir),
        saved = JSON.parse(readFileSync(contextPath, "utf8"));
      assert.equal(saved.outcome, "escalated_wait");
      assert.equal(saved.prNumber, 9);
      assert.equal(saved.headRef, "feature/issue-782");
      assert.deepEqual(saved.prLabels, ["AI"]);
      assert.deepEqual(saved.conflictedFiles, ["a.ts"]);
      assert.equal(saved.headSha, SHA);
      assert.equal(saved.escalationReason, "blocked");
      f.persistDirectApplyBundle?.({
        kind,
        context,
        prepared: { ...prepared, directMergeError: new vo.TextVo("other") },
      });
      assert.equal(
        JSON.parse(readFileSync(contextPath, "utf8")).directMergeError,
        "err",
      );
      const ti = await f.loadPromoteReleaseThinkInput();
      assert.equal(ti.context.pullRequest.pullRequestNumber.getValue(), 9);
      assert.equal(ti.prepared.expectedRemote?.getValue(), SHA);
      const ai = await f.loadPromoteReleaseApplyInput();
      assert.equal(ai.patch, null);
      assert.equal(ai.thinkFailedReason, undefined);
    }));

  it("loadPromoteReleaseApplyInput: Think 失敗・成果物欠落・正常 Patch", () =>
    withTmp(async (dir) => {
      const p = resolvePromoteReleaseArtifactPaths(dir),
        apply = (job = "") =>
          facade({
            STAGE_ARTIFACT_DIR: dir,
            STAGE_THINK_JOB_RESULT: job,
          }).loadPromoteReleaseApplyInput();
      writeJson(p.contextPath, {
        outcome: "ready",
        repository: "owner/repo",
        prNumber: 9,
        prState: "open",
        headRef: "h",
        baseRef: "main",
      });
      const r1 = (await apply("cancelled")).thinkFailedReason?.getValue();
      const r2 = (await apply()).thinkFailedReason?.getValue();
      assert.match(r1 ?? "", /cancelled/);
      assert.match(r2 ?? "", /Missing Think patch/);
      writeJson(p.thinkResultPath, {
        schemaVersion: 1,
        status: "success",
        qualityGates: [],
        acceptanceCriteria: [],
      });
      writeJson(p.patchPath, {
        baseSha: SHA,
        patch: "diff",
        changedFiles: ["src/a.ts"],
        modeChanges: [],
      });
      const r = await apply("success");
      assert.equal(r.patch?.baseSha.getValue(), SHA);
      assert.ok(r.context.thinkResult);
    }));
});
