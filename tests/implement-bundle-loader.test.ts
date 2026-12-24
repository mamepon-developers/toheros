import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { ImplementPrepareDto } from "../core/entities/dto/index.ts";
import { resolveImplementArtifactPaths } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import type { ImplementContextDto } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IStageBundleLoader } from "../src/router/interfaces/IStageBundleLoader.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import type { IIssueContextResolver } from "../src/router/interfaces/shared/IIssueContextResolver.ts";

import { createImplementContext } from "./helpers/mocks.ts";

const SHA = "b".repeat(40);
const writeJson = (p: string, v: unknown) =>
  writeFileSync(p, JSON.stringify(v));
const vals = <T>(xs?: readonly { getValue(): T }[]) =>
  xs?.map((x) => x.getValue());
const withTmp = async (fn: (dir: string) => Promise<void>) => {
  const dir = mkdtempSync(join(tmpdir(), "ibl-"));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
const mk = (env: NodeJS.ProcessEnv = {}) => {
  const c = buildBaseContainer({ GITHUB_REPOSITORY: "owner/repo", ...env }),
    r = c.get<IIssueContextResolver>(DI_TYPES.IssueContextResolver);
  c.rebind(DI_TYPES.IssueContextResolver).toConstantValue({
    ...r,
    toIssueDto: r.toIssueDto.bind(r),
    fetchIssue: async () => ({ dto: { body: new vo.BodyVo("reloaded") } }),
  });
  return c;
};
const apply = (dir: string, STAGE_THINK_JOB_RESULT = "") =>
  mk({ STAGE_ARTIFACT_DIR: dir, STAGE_THINK_JOB_RESULT })
    .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
    .loadImplementApplyInput();

describe("ImplementBundleLoader", () => {
  it("DI シングルトン解決と load() の ImplementContextLoader 委譲", async () => {
    const c = mk();
    c.rebind(DI_TYPES.ImplementContextLoader).toConstantValue({
      load: async () => ({ tag: "ctx" }),
    });
    type L = IStageBundleLoader<ImplementContextDto, unknown, unknown, unknown>;
    const a = c.get<L>(DI_TYPES.ImplementBundleLoader);
    assert.equal(a, c.get<L>(DI_TYPES.ImplementBundleLoader));
    assert.deepEqual(await a.load(), { tag: "ctx" });
  });

  it("persistDirectApplyBundle の出力形式・上書き抑止・Facade 経由の Think/Apply 往復復元", () =>
    withTmp(async (dir) => {
      const c = mk({ STAGE_ARTIFACT_DIR: dir }),
        f = c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader),
        iss = c.get<IIssueContextResolver>(DI_TYPES.IssueContextResolver),
        config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({}),
        raw = {
          number: 778,
          title: "t",
          body: "b",
          state: "open",
          labels: ["AI"],
        },
        issue = iss.toIssueDto(new vo.RepositorySlug("owner/repo"), raw),
        context: ImplementContextDto = createImplementContext({
          issue,
          config,
          defaultBranch: new vo.BranchName("develop"),
          parentIssueNumber: new vo.IssueNumber(461),
          issueComments: [{ body: new vo.BodyVo("note") }],
        }),
        prepared: ImplementPrepareDto = {
          outcome: vo.ImplementPrepareOutcomeVo.EscalatedWait,
          workingBranch: new vo.BranchName("feature/issue-778"),
          baseBranch: new vo.BranchName("feature/base-issue-461"),
          isProjectBranch: new vo.FlagVo(true),
          lockKey: new vo.TextVo("lock-461"),
          baseSha: vo.CommitSha.of(SHA),
          expectedRemote: null,
          resume: null,
          resumeDiff: new vo.TextVo(""),
          currentIssueBody: new vo.BodyVo("latest"),
          contextJson: new vo.TextVo("{}"),
          escalationReason: new vo.TextVo("gate1 blocked"),
          escalationStatus: vo.KanbanStatus.Wait,
        };
      const kind = "implement" as const;
      f.persistDirectApplyBundle({ kind, context, prepared });
      const { contextPath } = resolveImplementArtifactPaths(dir),
        saved = JSON.parse(readFileSync(contextPath, "utf8"));
      assert.equal(saved.outcome, "escalated_wait");
      assert.equal(saved.issueNumber, 778);
      assert.equal(saved.parentIssueNumber, 461);
      assert.deepEqual(saved.issue.labels, ["AI"]);
      assert.equal(saved.escalationStatus, "wait");
      const next = { ...prepared, lockKey: new vo.TextVo("x") };
      f.persistDirectApplyBundle?.({ kind, context, prepared: next });
      const reread = JSON.parse(readFileSync(contextPath, "utf8"));
      assert.equal(reread.lockKey, "lock-461");
      const ti = await f.loadImplementThinkInput();
      assert.equal(ti.prepared.workingBranch?.getValue(), "feature/issue-778");
      assert.equal(ti.context.issueComments?.[0]?.body?.getValue(), "note");
      const rl = (ti.context as ImplementContextDto).reloadLatestIssue;
      assert.equal((await rl?.())?.body.getValue(), "reloaded");
      assert.equal((await f.loadImplementApplyInput()).thought, null);
    }));

  it("loadImplementApplyInput: Think 失敗・成果物欠落・正常 Patch/RevisionSummary フィルタ", () =>
    withTmp(async (dir) => {
      const bare = mk().get<IWorkflowContextLoader>(
          DI_TYPES.WorkflowContextLoader,
        ),
        p = resolveImplementArtifactPaths(dir);
      await assert.rejects(
        () => bare.loadImplementThinkInput(),
        /STAGE_ARTIFACT_DIR/,
      );
      const ic = [
        { id: 101, pullRequestReviewId: 90, path: "a.ts", body: "c1" },
      ];
      writeJson(p.contextPath, {
        outcome: "ready",
        lockKey: "k",
        repository: "owner/repo",
        issueNumber: 778,
        issue: { state: "open", title: "t", body: "b", labels: [] },
        resume: {
          pullRequestNumber: 12,
          targetReview: { id: 90 },
          inlineComments: ic,
        },
      });
      const r1 = (await apply(dir, "cancelled")).thinkFailedReason?.getValue();
      const r2 = (await apply(dir)).thinkFailedReason?.getValue();
      assert.match(r1 ?? "", /cancelled/);
      assert.match(r2 ?? "", /Missing Think patch/);
      const tr = {
        schemaVersion: 1,
        status: "success",
        qualityGates: [],
        acceptanceCriteria: [],
      };
      const rs = {
        summary: "ok",
        replies: [
          { comment_id: 101, reply: "r1" },
          { comment_id: 999, reply: "r2" },
        ],
      };
      writeJson(p.thinkResultPath, tr);
      writeJson(p.patchPath, {
        baseSha: SHA,
        patch: "diff",
        changedFiles: ["src/a.ts"],
        modeChanges: [],
        verifiedChecklistIndices: [0, -1, 2],
        unmetRequiredIndices: [1],
        qualityGateErrorMessage: "lint err",
        agentErrorMessage: "max turns",
        revisionSummary: rs,
      });
      const t = (await apply(dir, "success")).thought;
      assert.equal(t?.artifact.baseSha.getValue(), SHA);
      assert.deepEqual(vals(t?.verifiedChecklistIndices), [0, 2]);
      assert.equal(t?.qualityGateErrorMessage?.getValue(), "lint err");
      assert.equal(t?.agentErrorMessage?.getValue(), "max turns");
      assert.deepEqual(
        t?.revisionSummary?.replies.map((r) => r.commentId.getValue()),
        [101],
      );
    }));

  it("loadImplementApplyInput: decision-result.json が outcome=wait のとき Think を要求せず EscalatedWait へ変換し、decide 失敗時は thinkFailedReason を返す", () =>
    withTmp(async (dir) => {
      const p = resolveImplementArtifactPaths(dir);
      writeJson(p.contextPath, {
        outcome: "ready",
        lockKey: "k",
        repository: "owner/repo",
        issueNumber: 886,
        issue: { state: "open", title: "t", body: "b", labels: ["AI"] },
      });

      // 1. decide ジョブ自体が異常終了して decision-result.json が欠落した場合
      const failedDecide = await mk({
        STAGE_ARTIFACT_DIR: dir,
        STAGE_DECIDE_JOB_RESULT: "failure",
        STAGE_THINK_JOB_RESULT: "skipped",
      })
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .loadImplementApplyInput();
      assert.equal(failedDecide.thought, null);
      assert.match(
        failedDecide.thinkFailedReason?.getValue() ?? "",
        /Decide job completed with status "failure"/,
      );

      // 2. decision-result.json が outcome=wait の場合、Think が skipped でも EscalatedWait として扱う
      writeJson(p.decisionResultPath, {
        outcome: "wait",
        decision: {
          proceed: false,
          needsHumanDecision: true,
          reason: "保護パスの変更が必要です。",
        },
        waitReason: "human_decision_required",
        estimatedImpact: "High",
        estimatedSeverity: "Medium",
        candidatePaths: [".github/workflows/reusable-issue-implement.yml"],
        protectedCandidatePaths: [
          ".github/workflows/reusable-issue-implement.yml",
        ],
        bypassed: false,
      });
      const waited = await mk({
        STAGE_ARTIFACT_DIR: dir,
        STAGE_DECIDE_JOB_RESULT: "success",
        STAGE_THINK_JOB_RESULT: "skipped",
      })
        .get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .loadImplementApplyInput();
      assert.equal(waited.thought, null);
      assert.equal(waited.thinkFailedReason, undefined);
      assert.equal(
        waited.prepared.outcome.equals(
          vo.ImplementPrepareOutcomeVo.EscalatedWait,
        ),
        true,
      );
      assert.equal(
        waited.prepared.escalationReason?.getValue(),
        "保護パスの変更が必要です。",
      );
      assert.equal(
        waited.prepared.escalationWaitReason?.getValue(),
        "human_decision_required",
      );
    }));

  it("fileBundle のラウンドトリップ復元と旧形式 context.json（fileBundle キー欠落）の後方互換 (#980)", () =>
    withTmp(async (dir) => {
      const c = mk({ STAGE_ARTIFACT_DIR: dir }),
        f = c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader),
        iss = c.get<IIssueContextResolver>(DI_TYPES.IssueContextResolver),
        config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({}),
        issue = iss.toIssueDto(new vo.RepositorySlug("owner/repo"), {
          number: 980,
          title: "bundle",
          body: "spec",
          state: "open",
          labels: ["AI"],
        }),
        context: ImplementContextDto = createImplementContext({
          issue,
          config,
          defaultBranch: new vo.BranchName("develop"),
        }),
        bundleMarkdown =
          "## 事前抽出された変更候補ファイルの型定義・シグネチャ抜粋（Prepare 自動添付）\n### `src/a.ts`\n```ts\nexport interface A { readonly id: string; }\n```",
        prepared: ImplementPrepareDto = {
          outcome: vo.ImplementPrepareOutcomeVo.Ready,
          workingBranch: new vo.BranchName("feature/issue-980"),
          baseBranch: new vo.BranchName("develop"),
          isProjectBranch: new vo.FlagVo(false),
          lockKey: new vo.TextVo("lock-980"),
          baseSha: vo.CommitSha.of(SHA),
          expectedRemote: null,
          resume: null,
          resumeDiff: new vo.TextVo(""),
          currentIssueBody: new vo.BodyVo("spec"),
          contextJson: new vo.TextVo("{}"),
          fileBundle: new vo.TextVo(bundleMarkdown),
        };
      f.persistDirectApplyBundle({ kind: "implement", context, prepared });
      const loaded = await f.loadImplementThinkInput();
      assert.equal(loaded.prepared.fileBundle?.getValue(), bundleMarkdown);

      // 旧形式 context.json（fileBundle プロパティなし）でも例外にならず空文字になること
      const { contextPath } = resolveImplementArtifactPaths(dir);
      const rawJson = JSON.parse(readFileSync(contextPath, "utf8")) as Record<
        string,
        unknown
      >;
      delete rawJson.fileBundle;
      writeJson(contextPath, rawJson);

      const legacyLoaded = await f.loadImplementThinkInput();
      assert.equal(legacyLoaded.prepared.fileBundle?.getValue(), "");
    }));
});
