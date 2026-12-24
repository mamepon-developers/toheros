import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
} from "../core/entities/constants/index.ts";
import {
  toBodyVo,
  toBranchNameList,
  toCountVo,
  toCountVoOrNull,
  toFlagVo,
  toItemStateVo,
  toLabelNameList,
  toLabelNameOrDefault,
  toOptionalBodyVo,
  toOptionalBranchName,
  toOptionalIssueNumber,
  toOptionalItemStateVo,
  toOptionalLabelName,
  toOptionalPullRequestNumber,
  toOptionalRepositorySlug,
  toOptionalTextVo,
  toOptionalTitleVo,
  toPositiveIntVoOrNull,
  toRepositorySlugList,
  toTextVo,
  toTrimmedTextVoList,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  ClientActorVo,
  CommitSha,
  CountVo,
  FlagVo,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PullRequestReviewStateVo,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildApplyContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../src/logic/interfaces/IDiffGuardrailLogic.ts";
import type { IDiscoveryLogic } from "../src/logic/interfaces/IDiscoveryLogic.ts";
import type { IFileBundleLogic } from "../src/logic/interfaces/IFileBundleLogic.ts";
import type { IKanbanLogic } from "../src/logic/interfaces/IKanbanLogic.ts";
import type { IPatchVerificationLogic } from "../src/logic/interfaces/IPatchVerificationLogic.ts";
import type { IRevisionLogic } from "../src/logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";
import { IssueContextResolver } from "../src/router/implement/shared/IssueContextResolver.ts";
import type { IRouterConfigSource } from "../src/router/interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../src/router/interfaces/shared/ITrustPolicy.ts";
import { WorkspaceFileReader } from "../src/workspace/implement/WorkspaceFileReader.ts";

describe("VoNormalization 境界変換・正規化ルール (#1367)", () => {
  it("正整数上限 (toPositiveIntVoOrNull): 1 と Number.MAX_SAFE_INTEGER は PositiveIntVo になり、それ以外はすべて null になる", () => {
    const one = toPositiveIntVoOrNull(1);
    assert.ok(one instanceof PositiveIntVo);
    assert.equal(one.getValue(), 1);

    const maxSafe = toPositiveIntVoOrNull(Number.MAX_SAFE_INTEGER);
    assert.ok(maxSafe instanceof PositiveIntVo);
    assert.equal(maxSafe.getValue(), Number.MAX_SAFE_INTEGER);

    const passthrough = toPositiveIntVoOrNull(new PositiveIntVo(42));
    assert.equal(passthrough?.getValue(), 42);

    // 不正値を内包する PositiveIntVo インスタンスも null に正規化する
    assert.equal(toPositiveIntVoOrNull(new PositiveIntVo(0)), null);

    for (const invalid of [
      null,
      undefined,
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      "5",
      true,
      {},
      [],
    ]) {
      assert.equal(
        toPositiveIntVoOrNull(invalid),
        null,
        `expected null for ${String(invalid)}`,
      );
    }
  });

  it("CountVo (toCountVoOrNull / toCountVo): 0 と正の安全整数は保持し、不正値は optional なら null、必須なら new CountVo(0) になる", () => {
    assert.equal(toCountVoOrNull(0)?.getValue(), 0);
    assert.equal(toCountVoOrNull(1)?.getValue(), 1);
    assert.equal(
      toCountVoOrNull(Number.MAX_SAFE_INTEGER)?.getValue(),
      Number.MAX_SAFE_INTEGER,
    );
    assert.equal(toCountVo(0).getValue(), 0);
    assert.equal(toCountVo(15).getValue(), 15);
    assert.equal(
      toCountVo(Number.MAX_SAFE_INTEGER).getValue(),
      Number.MAX_SAFE_INTEGER,
    );

    assert.equal(toCountVoOrNull(new CountVo(-1)), null);
    assert.equal(toCountVo(new CountVo(-1)).getValue(), 0);

    for (const invalid of [
      null,
      undefined,
      -1,
      -0.5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      "0",
      false,
      {},
    ]) {
      assert.equal(
        toCountVoOrNull(invalid),
        null,
        `optional expected null for ${String(invalid)}`,
      );
      const required = toCountVo(invalid);
      assert.ok(required instanceof CountVo);
      assert.equal(
        required.getValue(),
        0,
        `required expected 0 for ${String(invalid)}`,
      );
    }
  });

  it("FlagVo (toFlagVo): true / false は保持され、null / undefined は各フラグの既定値に確定する", () => {
    assert.equal(toFlagVo(true, false).getValue(), true);
    assert.equal(toFlagVo(false, true).getValue(), false);
    assert.equal(toFlagVo(new FlagVo(true), false).getValue(), true);
    assert.equal(toFlagVo(new FlagVo(false), true).getValue(), false);

    assert.equal(toFlagVo(null, true).getValue(), true);
    assert.equal(toFlagVo(undefined, true).getValue(), true);
    assert.equal(toFlagVo(null, false).getValue(), false);
    assert.equal(toFlagVo(undefined, false).getValue(), false);
  });

  it("文字列・識別子系 VO: null / undefined は optional では null、必須テキストでは空文字の VO になる", () => {
    assert.deepEqual(toTextVo(null), new TextVo(""));
    assert.deepEqual(toTextVo(undefined), new TextVo(""));
    assert.equal(toTextVo("hello").getValue(), "hello");

    assert.deepEqual(toBodyVo(null), new BodyVo(""));
    assert.deepEqual(toBodyVo(undefined), new BodyVo(""));
    assert.equal(toBodyVo("spec").getValue(), "spec");

    assert.equal(toOptionalTextVo(null), null);
    assert.equal(toOptionalTextVo(undefined), null);
    assert.equal(toOptionalTextVo("")?.getValue(), "");
    assert.equal(toOptionalTextVo("abc")?.getValue(), "abc");

    assert.equal(toOptionalBodyVo(null), null);
    assert.equal(toOptionalBodyVo(undefined), null);
    assert.equal(toOptionalBodyVo("body")?.getValue(), "body");

    assert.equal(toOptionalTitleVo(null), null);
    assert.equal(toOptionalTitleVo(undefined), null);
    assert.equal(toOptionalTitleVo("   "), null);
    assert.equal(toOptionalTitleVo("  Title  ")?.getValue(), "Title");

    assert.equal(toOptionalLabelName(null), null);
    assert.equal(toOptionalLabelName(undefined), null);
    assert.equal(toOptionalLabelName("   "), null);
    assert.equal(
      toOptionalLabelName(" status:ready ")?.getValue(),
      "status:ready",
    );
    assert.equal(toLabelNameOrDefault(null).getValue(), "AI");
    assert.equal(toLabelNameOrDefault("  ", "CustomAI").getValue(), "CustomAI");

    assert.equal(toOptionalRepositorySlug(null), null);
    assert.equal(toOptionalRepositorySlug(undefined), null);
    assert.equal(toOptionalRepositorySlug("invalid"), null);
    assert.equal(
      toOptionalRepositorySlug(" owner/repo ")?.getValue(),
      "owner/repo",
    );

    assert.equal(toOptionalBranchName(null), null);
    assert.equal(toOptionalBranchName("  "), null);
    assert.equal(
      toOptionalBranchName(" feature/issue-1 ")?.getValue(),
      "feature/issue-1",
    );

    assert.equal(toOptionalIssueNumber(null), null);
    assert.equal(toOptionalIssueNumber(0), null);
    assert.equal(toOptionalIssueNumber(12)?.getValue(), 12);

    assert.equal(toOptionalPullRequestNumber(undefined), null);
    assert.equal(toOptionalPullRequestNumber(-1), null);
    assert.equal(toOptionalPullRequestNumber(34)?.getValue(), 34);

    assert.equal(toItemStateVo(null).equals(ItemStateVo.Open), true);
    assert.equal(toItemStateVo(" CLOSED ").equals(ItemStateVo.Closed), true);
    assert.equal(toItemStateVo("MERGED").equals(ItemStateVo.Closed), true);
    assert.equal(toOptionalItemStateVo(null), null);
    assert.equal(
      toOptionalItemStateVo("closed")?.equals(ItemStateVo.Closed),
      true,
    );
    assert.equal(
      toOptionalItemStateVo("merged")?.equals(ItemStateVo.Closed),
      true,
    );
  });

  it("glob・パス・ラベル配列: 各要素が trim() され空文字要素が除外された VO 配列になる", () => {
    const globs = toTrimmedTextVoList([" a ", "", "  ", new TextVo(" b/** ")]);
    assert.deepEqual(
      globs.map((g) => g.getValue()),
      ["a", "b/**"],
    );
    assert.deepEqual(
      toTrimmedTextVoList([" a ", "", "  "]).map((g) => g.getValue()),
      ["a"],
    );
    assert.deepEqual(toTrimmedTextVoList(null), []);

    const labels = toLabelNameList([
      " AI ",
      "",
      "   ",
      new LabelName(" impact:low "),
    ]);
    assert.deepEqual(
      labels.map((l) => l.getValue()),
      ["AI", "impact:low"],
    );

    const slugs = toRepositorySlugList([" owner/a ", "", "bad", "owner/b"]);
    assert.deepEqual(
      slugs.map((s) => s.getValue()),
      ["owner/a", "owner/b"],
    );

    const branches = toBranchNameList([" develop ", "", "feature/issue-1"]);
    assert.deepEqual(
      branches.map((b) => b.getValue()),
      ["develop", "feature/issue-1"],
    );
  });
});

describe("上限・カウントを扱う全 Logic / WorkspaceFileReader / Router 境界値の一貫性 (#1367)", () => {
  const container = buildApplyContainer({});
  const kanbanLogic = container.get<IKanbanLogic>(DI_TYPES.KanbanLogic);
  const diffLogic = container.get<IDiffGuardrailLogic>(
    DI_TYPES.DiffGuardrailLogic,
  );
  const riskLogic = container.get<IRiskLogic>(DI_TYPES.RiskLogic);
  const patchLogic = container.get<IPatchVerificationLogic>(
    DI_TYPES.PatchVerificationLogic,
  );
  const fileBundleLogic = container.get<IFileBundleLogic>(
    DI_TYPES.FileBundleLogic,
  );
  const discoveryLogic = container.get<IDiscoveryLogic>(
    DI_TYPES.DiscoveryLogic,
  );
  const revisionLogic = container.get<IRevisionLogic>(DI_TYPES.RevisionLogic);
  const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);

  it("PatchVerificationLogic & DiffGuardrailLogic: 未指定は既定上限、0 / null は無制限、上限ちょうどは通過し上限 + 1 は拒否される", () => {
    const baseSha = CommitSha.of("a".repeat(40));
    const thinkResult = {
      schemaVersion: 1,
      status: "success",
      qualityGates: [{ name: "test", passed: true }],
      acceptanceCriteria: [{ criterion: "c", satisfied: true }],
    };
    const makePatch = (fileCount: number): string =>
      Array.from(
        { length: fileCount },
        (_, i) =>
          `diff --git a/src/f${i}.ts b/src/f${i}.ts\nindex 111..222 100644\n--- a/src/f${i}.ts\n+++ b/src/f${i}.ts\n@@ -1 +1 @@\n-a\n+b\n`,
      ).join("");

    // PatchVerificationLogic: gate2.maxChangedFiles = undefined -> 既定 12（12 は通過、13 は拒否）
    assert.equal(
      patchLogic.verify({
        expectedBaseSha: baseSha,
        thinkResult,
        artifact: {
          baseSha,
          patch: new TextVo(makePatch(12)),
          changedFiles: toTrimmedTextVoList(
            Array.from({ length: 12 }, (_, i) => `src/f${i}.ts`),
          ),
          modeChanges: [],
        },
      }).success,
      true,
    );
    assert.equal(
      patchLogic.verify({
        expectedBaseSha: baseSha,
        thinkResult,
        artifact: {
          baseSha,
          patch: new TextVo(makePatch(13)),
          changedFiles: toTrimmedTextVoList(
            Array.from({ length: 13 }, (_, i) => `src/f${i}.ts`),
          ),
          modeChanges: [],
        },
      }).success,
      false,
    );

    // 変更点検証: 0 -> toPositiveIntVoOrNull(0) = null（明示 null と同じく無制限になり 20 ファイルでも通過）
    const twentyFiles = Array.from({ length: 20 }, (_, i) => `src/f${i}.ts`);
    const unlimitedRes = patchLogic.verify({
      expectedBaseSha: baseSha,
      thinkResult,
      artifact: {
        baseSha,
        patch: new TextVo(makePatch(20)),
        changedFiles: toTrimmedTextVoList(twentyFiles),
        modeChanges: [],
      },
      guardrails: {
        gate2: {
          maxChangedFiles: toPositiveIntVoOrNull(0),
          maxChangedLines: toPositiveIntVoOrNull(0),
        },
      },
    });
    assert.equal(unlimitedRes.success, true);

    // DiffGuardrailLogic: 上限ちょうど (2 ファイル / 10 行) と上限 + 1 (3 ファイル / 11 行)
    const limitGuardrails = {
      gate2: {
        maxChangedFiles: toPositiveIntVoOrNull(2),
        maxChangedLines: toPositiveIntVoOrNull(10),
      },
    };
    assert.equal(
      diffLogic
        .evaluate({
          numstatOutput: "5\t5\tsrc/a.ts\n0\t0\tsrc/b.ts",
          guardrails: limitGuardrails,
        })
        .passed.getValue(),
      true,
    );
    assert.equal(
      diffLogic
        .evaluate({
          numstatOutput: "6\t5\tsrc/a.ts",
          guardrails: limitGuardrails,
        })
        .passed.getValue(),
      false,
    );
    assert.equal(
      diffLogic
        .evaluate({
          numstatOutput: "1\t0\tsrc/a.ts\n1\t0\tsrc/b.ts\n1\t0\tsrc/c.ts",
          guardrails: limitGuardrails,
        })
        .passed.getValue(),
      false,
    );
  });

  it("RiskLogic.evaluateGate1: 上限未指定 / 0(無制限) / 上限ちょうど / 上限 + 1 と不正 changedLines の CountVo(0) 正規化", () => {
    const labels = toLabelNameList(["AI", "impact:low", "severity:low"]);

    // 上限ちょうど (2 ファイル / 50 行) -> eligible: true
    assert.equal(
      riskLogic.evaluateGate1({
        labels,
        guardrails: {
          gate1: {
            maxChangedFiles: toPositiveIntVoOrNull(2),
            maxChangedLines: toPositiveIntVoOrNull(50),
          },
        },
        estimatedFiles: [
          { filePath: new TextVo("src/a.ts"), changedLines: toCountVo(20) },
          { filePath: new TextVo("src/b.ts"), changedLines: toCountVo(30) },
        ],
      }).eligible,
      true,
    );

    // 上限 + 1 (51 行) -> eligible: false, Wait
    const overLines = riskLogic.evaluateGate1({
      labels,
      guardrails: {
        gate1: {
          maxChangedFiles: toPositiveIntVoOrNull(2),
          maxChangedLines: toPositiveIntVoOrNull(50),
        },
      },
      estimatedFiles: [
        { filePath: new TextVo("src/a.ts"), changedLines: toCountVo(21) },
        { filePath: new TextVo("src/b.ts"), changedLines: toCountVo(30) },
      ],
    });
    assert.equal(overLines.eligible, false);
    assert.equal(overLines.nextStatusOnReject?.equals(KanbanStatus.Wait), true);

    // 0 -> null（無制限）
    assert.equal(
      riskLogic.evaluateGate1({
        labels,
        guardrails: {
          gate1: {
            maxChangedFiles: toPositiveIntVoOrNull(0),
            maxChangedLines: toPositiveIntVoOrNull(0),
          },
        },
        estimatedFiles: [
          { filePath: new TextVo("src/a.ts"), changedLines: toCountVo(9999) },
        ],
      }).eligible,
      true,
    );

    // 変更点検証: 非整数 1.5 や Number.MAX_SAFE_INTEGER + 1 は境界で CountVo(0) に正規化される
    assert.equal(
      riskLogic.evaluateGate1({
        labels,
        guardrails: {
          gate1: { maxChangedLines: toPositiveIntVoOrNull(10) },
        },
        estimatedFiles: [
          { filePath: new TextVo("src/a.ts"), changedLines: toCountVo(1.5) },
          {
            filePath: new TextVo("src/b.ts"),
            changedLines: toCountVo(Number.MAX_SAFE_INTEGER + 1),
          },
          { filePath: new TextVo("src/c.ts"), changedLines: toCountVo(10) },
        ],
      }).eligible,
      true,
    );
  });

  it("FileBundleLogic & WorkspaceFileReader: 固定既定値を持つ上限は 0 / null / 未指定で既定値になり、上限ちょうどは採用・上限 + 1 は除外される", () => {
    const sampleContent = "line1\nline2\nline3";
    const exactBytes = Buffer.byteLength(sampleContent, "utf8");

    // extractSignatureExcerpt: 非 TS ファイルで上限ちょうどは抜粋なし全文、上限 - 1 は抜粋、0 -> null は既定上限
    assert.equal(
      fileBundleLogic.extractSignatureExcerpt(
        "src/a.txt",
        sampleContent,
        toPositiveIntVoOrNull(exactBytes),
      ).isExcerpted,
      false,
    );
    assert.equal(
      fileBundleLogic.extractSignatureExcerpt(
        "src/a.txt",
        sampleContent,
        toPositiveIntVoOrNull(exactBytes - 1),
      ).isExcerpted,
      true,
    );
    assert.equal(
      fileBundleLogic.extractSignatureExcerpt(
        "src/a.txt",
        sampleContent,
        toPositiveIntVoOrNull(0),
      ).isExcerpted,
      false,
    );

    // buildBundle: maxFiles = 2 (2 件採用)、0 -> null (既定上限で 3 件すべて採用)
    const threeCandidates = [
      {
        path: new TextVo("src/a.ts"),
        content: new TextVo(sampleContent),
        byteSize: new CountVo(exactBytes),
      },
      {
        path: new TextVo("src/b.ts"),
        content: new TextVo(sampleContent),
        byteSize: new CountVo(exactBytes),
      },
      {
        path: new TextVo("src/c.ts"),
        content: new TextVo(sampleContent),
        byteSize: new CountVo(exactBytes),
      },
    ];
    assert.equal(
      fileBundleLogic.buildBundle({
        candidates: threeCandidates,
        limits: { maxFiles: toPositiveIntVoOrNull(2) },
      }).entries.length,
      2,
    );
    assert.equal(
      fileBundleLogic.buildBundle({
        candidates: threeCandidates,
        limits: {
          maxFiles: toPositiveIntVoOrNull(0),
          maxBytesPerFile: toPositiveIntVoOrNull(0),
          maxTotalBytes: toPositiveIntVoOrNull(0),
        },
      }).entries.length,
      3,
    );

    // WorkspaceFileReader: maxReadBytes の上限ちょうど (5 bytes) / 上限 + 1 (6 bytes) / 0 (既定上限)
    const dir = mkdtempSync(join(tmpdir(), "vo-norm-reader-"));
    try {
      writeFileSync(join(dir, "five.txt"), "12345", "utf8");
      writeFileSync(join(dir, "six.txt"), "123456", "utf8");
      const reader = new WorkspaceFileReader();
      const readAtCap = reader.readSafeTextFiles(
        toTrimmedTextVoList(["five.txt", "six.txt"]),
        {
          cwd: new TextVo(dir),
          maxReadBytes: toPositiveIntVoOrNull(5),
        },
      );
      assert.deepEqual(
        readAtCap.map((f) => [f.path.getValue(), f.content.getValue()]),
        [
          ["five.txt", "12345"],
          ["six.txt", "12345"],
        ],
      );

      const readZeroDefault = reader.readSafeTextFiles(
        toTrimmedTextVoList(["five.txt", "six.txt"]),
        {
          cwd: new TextVo(dir),
          maxReadBytes: toPositiveIntVoOrNull(0),
        },
      );
      assert.deepEqual(
        readZeroDefault.map((f) => [f.path.getValue(), f.content.getValue()]),
        [
          ["five.txt", "12345"],
          ["six.txt", "123456"],
        ],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("DiscoveryLogic & RevisionLogic & ConfigLogic & IssueContextResolver: CountVo(0) と null の区別・MAX_SAFE_INTEGER + 1 拒否・配列 trim 正規化", () => {
    // DiscoveryLogic: 0 は 0 件上限として有効（0/0 -> false）、未指定 / null は既定上限 (5)
    assert.equal(
      discoveryLogic.evaluateDiscoveryQuota({
        loopConfig: { maxOpenAiBacklogIssues: toCountVoOrNull(0) },
        openAiBacklogCount: toCountVo(0),
      }).shouldDiscover,
      false,
    );
    assert.equal(
      discoveryLogic.evaluateDiscoveryQuota({
        loopConfig: { maxOpenAiBacklogIssues: toCountVoOrNull(null) },
        openAiBacklogCount: toCountVo(DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES - 1),
      }).shouldDiscover,
      true,
    );
    assert.equal(
      discoveryLogic.evaluateDiscoveryQuota({
        loopConfig: { maxOpenAiBacklogIssues: toCountVoOrNull(null) },
        openAiBacklogCount: toCountVo(DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES),
      }).shouldDiscover,
      false,
    );

    // RevisionLogic: 0 や MAX_SAFE_INTEGER + 1 は null -> DEFAULT_MAX_REVIEW_ITERATIONS (3) にフォールバック
    const sampleReview = {
      id: new CountVo(1),
      state: PullRequestReviewStateVo.ChangesRequested,
      body: new BodyVo("Fix this"),
      commitId: new CommitSha("abc1234"),
      submittedAt: new TextVo("2026-01-01T00:00:00Z"),
      htmlUrl: new TextVo("https://example.test/review/1"),
      authorAssociation: AuthorAssociationVo.Member,
      user: ClientActorVo.fromPlain({ login: "alice" }),
    };
    const atLimit = revisionLogic.evaluateReviewRevision({
      prState: ItemStateVo.Open,
      prLabels: toLabelNameList(["AI"]),
      reviews: [sampleReview],
      priorRevisionCount: toCountVo(DEFAULT_MAX_REVIEW_ITERATIONS - 1),
      maxReviewIterations: toPositiveIntVoOrNull(Number.MAX_SAFE_INTEGER + 1),
    });
    assert.equal(atLimit.maxIterations, DEFAULT_MAX_REVIEW_ITERATIONS);
    assert.equal(atLimit.shouldRevise, true);

    const overLimit = revisionLogic.evaluateReviewRevision({
      prState: ItemStateVo.Open,
      prLabels: toLabelNameList(["AI"]),
      reviews: [sampleReview],
      priorRevisionCount: toCountVo(DEFAULT_MAX_REVIEW_ITERATIONS),
      maxReviewIterations: toPositiveIntVoOrNull(0),
    });
    assert.equal(overLimit.shouldRevise, false);
    assert.equal(overLimit.escalateToWait, true);

    // ConfigLogic: protectedGlobs / reviewers / loop.focusAreas の trim + 空要素除外、0 は無制限(null)、MAX_SAFE_INTEGER + 1 は既定値へフォールバック
    const cfg = configLogic.normalizeConfig({
      reviewers: [" alice ", "", "   "],
      loop: { focusAreas: [" perf ", "", "  "] },
      guardrails: {
        protectedGlobs: [" a/** ", "", "  "],
        gate2: { maxChangedFiles: 0 },
        gate3: { maxChangedFiles: Number.MAX_SAFE_INTEGER + 1 },
        maxReviewIterations: Number.MAX_SAFE_INTEGER + 1,
      },
    });
    assert.deepEqual(
      cfg.reviewers.map((r) => r.getValue()),
      ["alice"],
    );
    assert.deepEqual(
      cfg.loop.focusAreas.map((f) => f.getValue()),
      ["perf"],
    );
    assert.deepEqual(
      cfg.guardrails.protectedGlobs.map((g) => g.getValue()),
      ["a/**"],
    );
    assert.equal(cfg.guardrails.gate1.maxChangedFiles, null);
    assert.equal(cfg.guardrails.gate2.maxChangedFiles, null);
    assert.equal(cfg.guardrails.gate3.maxChangedFiles?.getValue(), 12);
    assert.equal(
      cfg.guardrails.maxReviewIterations.getValue(),
      DEFAULT_MAX_REVIEW_ITERATIONS,
    );

    // IssueContextResolver: Router 境界で生ラベル配列が trim + 空文字除外されて VO に変換される
    const resolver = new IssueContextResolver(
      {} as ITrustPolicy,
      {} as IRouterConfigSource,
      {} as IClientIssueApi,
      kanbanLogic,
      riskLogic,
    );
    const issueDto = resolver.toIssueDto(
      new RepositorySlug("owner/repo"),
      {
        number: 10,
        title: "Test",
        body: "Body",
        state: "open",
        labels: [" AI ", "", "   ", " status:ready ", "impact:low"],
      },
      [],
      " status:ready ",
    );
    assert.deepEqual(
      issueDto.labels.map((l) => l.getValue()),
      ["AI", "status:ready", "impact:low"],
    );
    assert.equal(issueDto.status?.equals(KanbanStatus.Ready), true);
  });
});
