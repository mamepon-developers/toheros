import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { RevisePrPrepareDto } from "../core/entities/dto/index.ts";
import { resolveRevisePrArtifactPaths } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";

const SHA = "c".repeat(40);
const writeJson = (p: string, v: unknown) =>
  writeFileSync(p, JSON.stringify(v));
const withTmp = async (fn: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "rbl-"));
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

describe("RevisePrBundleLoader", () => {
  it("STAGE_ARTIFACT_DIR 未設定・コンテキスト欠落でエラー", () =>
    withTmp(async (dir) => {
      await assert.rejects(
        () => facade().loadRevisePrThinkInput(),
        /STAGE_ARTIFACT_DIR is required for revise-pr-think/,
      );
      await assert.rejects(
        () => facade().loadRevisePrApplyInput(),
        /STAGE_ARTIFACT_DIR is required for revise-pr-apply/,
      );
      await assert.rejects(
        () => facade({ STAGE_ARTIFACT_DIR: dir }).loadRevisePrThinkInput(),
        /Missing revise-pr context artifact/,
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
            pullRequestNumber: new vo.PullRequestNumber(7),
            linkedIssueNumber: null,
            headBranch: new vo.BranchName("feature/issue-780"),
            baseBranch: new vo.BranchName("main"),
            title: new vo.TextVo("title"),
            body: new vo.BodyVo("body"),
            labels: [new vo.LabelName("AI")],
          },
          prState: vo.ItemStateVo.from("open"),
          linkedIssue: null,
          linkedIssueComments: [],
          config,
          reviews: [],
          inlineComments: [],
          targetReviewId: new vo.CountVo(5),
          runUrl: new vo.TextVo("https://example.com/run"),
          reloadLatestState: async () => {
            throw new Error("unused");
          },
        } as never,
        prepared: RevisePrPrepareDto = {
          outcome: vo.RevisePrPrepareOutcomeVo.EscalatedWait,
          iteration: new vo.CountVo(2),
          maxIterations: new vo.CountVo(3),
          feedbackMarkdown: new vo.TextVo("fb"),
          expectedRemote: vo.CommitSha.of(SHA),
          contextJson: new vo.TextVo("{}"),
          escalationReason: new vo.TextVo("blocked"),
        } as never;
      const kind = "revise-pr" as const;
      f.persistDirectApplyBundle?.({ kind, context, prepared });
      const { contextPath } = resolveRevisePrArtifactPaths(dir),
        saved = JSON.parse(readFileSync(contextPath, "utf8"));
      assert.equal(saved.outcome, "escalated_wait");
      assert.equal(saved.prNumber, 7);
      assert.equal(saved.headRef, "feature/issue-780");
      assert.deepEqual(saved.prLabels, ["AI"]);
      assert.equal(saved.targetReviewId, 5);
      assert.equal(saved.iteration, 2);
      assert.equal(saved.headSha, SHA);
      assert.equal(saved.escalationReason, "blocked");
      f.persistDirectApplyBundle?.({
        kind,
        context,
        prepared: { ...prepared, iteration: new vo.CountVo(9) },
      });
      assert.equal(JSON.parse(readFileSync(contextPath, "utf8")).iteration, 2);
      const ti = await f.loadRevisePrThinkInput();
      assert.equal(ti.context.pullRequest.pullRequestNumber.getValue(), 7);
      assert.equal(ti.context.targetReviewId?.getValue(), 5);
      assert.equal(ti.prepared.expectedRemote?.getValue(), SHA);
      const ai = await f.loadRevisePrApplyInput();
      assert.equal(ai.patch, null);
      assert.equal(ai.thinkFailedReason, undefined);
    }));

  it("loadRevisePrApplyInput: Think 失敗・成果物欠落・正常 Patch/RevisionSummary フィルタ", () =>
    withTmp(async (dir) => {
      const p = resolveRevisePrArtifactPaths(dir),
        apply = (job = "") =>
          facade({
            STAGE_ARTIFACT_DIR: dir,
            STAGE_THINK_JOB_RESULT: job,
          }).loadRevisePrApplyInput();
      writeJson(p.contextPath, {
        outcome: "ready",
        repository: "owner/repo",
        prNumber: 7,
        prState: "open",
        headRef: "h",
        baseRef: "main",
        reviews: [{ id: 5, state: "CHANGES_REQUESTED" }],
        inlineComments: [
          { id: 101, pullRequestReviewId: 5, path: "a.ts", body: "c1" },
        ],
        targetReviewId: 5,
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
        qualityGateErrorMessage: "lint err",
        revisionSummary: {
          summary: "ok",
          replies: [
            { comment_id: 101, reply: "r1" },
            { comment_id: 999, reply: "r2" },
          ],
        },
      });
      const r = await apply("success");
      assert.equal(r.patch?.baseSha.getValue(), SHA);
      assert.equal(r.context.qualityGateErrorMessage?.getValue(), "lint err");
      assert.deepEqual(
        r.context.revisionSummary?.replies.map((x) => x.commentId.getValue()),
        [101],
      );
    }));

  it("loadRevisePrApplyInput: decision-result.json が outcome=wait のとき Think スキップのまま EscalatedWait へ変換し、decide 失敗時は thinkFailedReason を返す", () =>
    withTmp(async (dir) => {
      const p = resolveRevisePrArtifactPaths(dir);
      writeJson(p.contextPath, {
        outcome: "ready",
        repository: "owner/repo",
        prNumber: 42,
        prState: "open",
        headRef: "feature/issue-886",
        baseRef: "develop",
      });

      const failedDecide = await facade({
        STAGE_ARTIFACT_DIR: dir,
        STAGE_DECIDE_JOB_RESULT: "failure",
        STAGE_THINK_JOB_RESULT: "skipped",
      }).loadRevisePrApplyInput();
      assert.equal(failedDecide.patch, null);
      assert.match(
        failedDecide.thinkFailedReason?.getValue() ?? "",
        /Decide job completed with status "failure"/,
      );

      writeJson(p.decisionResultPath, {
        outcome: "wait",
        decision: {
          proceed: false,
          needsHumanDecision: true,
          reason: "設計方針の判断を人間へ確認する必要があります。",
        },
        waitReason: "human_decision_required",
        candidatePaths: [],
        protectedCandidatePaths: [],
        bypassed: false,
      });
      const waited = await facade({
        STAGE_ARTIFACT_DIR: dir,
        STAGE_DECIDE_JOB_RESULT: "success",
        STAGE_THINK_JOB_RESULT: "skipped",
      }).loadRevisePrApplyInput();
      assert.equal(waited.patch, null);
      assert.equal(waited.thinkFailedReason, undefined);
      assert.equal(
        waited.prepared.outcome.equals(
          vo.RevisePrPrepareOutcomeVo.EscalatedWait,
        ),
        true,
      );
      assert.match(
        waited.prepared.escalationReason?.getValue() ?? "",
        /PR #42/,
      );
      assert.match(
        waited.prepared.escalationReason?.getValue() ?? "",
        /設計方針の判断を人間へ確認する必要があります。/,
      );
      assert.equal(
        waited.prepared.escalationWaitReason?.getValue(),
        "human_decision_required",
      );
    }));
});
