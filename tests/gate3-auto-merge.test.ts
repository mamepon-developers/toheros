import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  toCountVo,
  toFlagVo,
  toLabelNameList,
  toOptionalBranchName,
  toOptionalLabelName,
  toOptionalRiskMatrixVo,
  toOptionalTagBranchPatternVo,
  toPositiveIntVoOrNull,
  toRiskFloorVoList,
  toTextVo,
  toTrimmedTextVoList,
} from "../core/entities/utility/index.ts";
import type {
  Gate3ReasonCodeValue,
  RiskMatrixPlain,
} from "../core/entities/vo/index.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ProtectedPathLogic } from "../src/logic/implement/ProtectedPathLogic.ts";
import { ReleasePromotionLogic } from "../src/logic/implement/ReleasePromotionLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { Gate3AutoMergeInputDto } from "../src/logic/interfaces/IReleasePromotionLogic.ts";

type TestGate3Input = {
  readonly gate3: {
    readonly enabled?: boolean;
    readonly riskMatrix?: RiskMatrixPlain;
    readonly maxChangedFiles?: number | null;
    readonly maxChangedLines?: number | null;
    readonly excludeProjectChildPr?: boolean;
  };
  readonly prLabels: readonly string[];
  readonly linkedIssueLabels?: readonly string[];
  readonly changedFiles: number;
  readonly changedLines: number;
  readonly changedFileStats?: readonly {
    readonly filename: string;
    readonly additions: number;
    readonly deletions: number;
  }[];
  readonly testDirs?: readonly string[];
  readonly riskFloors?: readonly {
    readonly globs: readonly string[];
    readonly impact?: "Low" | "Medium" | "High";
    readonly severity?: "Low" | "Medium" | "High";
  }[];
  readonly protectedPathChanged: boolean;
  readonly mergeable: boolean | null;
  readonly mergeableState?: string | null;
  readonly ciSucceeded: boolean;
  readonly unresolvedReviewComments: number;
  readonly isParentProjectPr: boolean;
  readonly isProjectChildPr?: boolean;
  readonly aiLabel?: string;
  readonly isDraft?: boolean;
  readonly headBranch?: string | null;
  readonly tagPattern?: string | null;
};

function toGate3InputDto(raw: TestGate3Input): Gate3AutoMergeInputDto {
  return {
    gate3: {
      ...(raw.gate3.enabled !== undefined
        ? { enabled: toFlagVo(raw.gate3.enabled, true) }
        : {}),
      ...(raw.gate3.riskMatrix !== undefined
        ? {
            riskMatrix:
              toOptionalRiskMatrixVo(raw.gate3.riskMatrix) ?? undefined,
          }
        : {}),
      ...("maxChangedFiles" in raw.gate3
        ? { maxChangedFiles: toPositiveIntVoOrNull(raw.gate3.maxChangedFiles) }
        : {}),
      ...("maxChangedLines" in raw.gate3
        ? { maxChangedLines: toPositiveIntVoOrNull(raw.gate3.maxChangedLines) }
        : {}),
      ...(raw.gate3.excludeProjectChildPr !== undefined
        ? {
            excludeProjectChildPr: toFlagVo(
              raw.gate3.excludeProjectChildPr,
              false,
            ),
          }
        : {}),
    },
    prLabels: toLabelNameList(raw.prLabels),
    ...(raw.linkedIssueLabels !== undefined
      ? { linkedIssueLabels: toLabelNameList(raw.linkedIssueLabels) }
      : {}),
    changedFiles: raw.changedFiles,
    changedLines: raw.changedLines,
    ...(raw.changedFileStats !== undefined
      ? {
          changedFileStats: raw.changedFileStats.map((f) => ({
            filename: toTextVo(f.filename),
            additions: toCountVo(f.additions),
            deletions: toCountVo(f.deletions),
          })),
        }
      : {}),
    ...(raw.testDirs !== undefined
      ? { testDirs: toTrimmedTextVoList(raw.testDirs) }
      : {}),
    ...(raw.riskFloors !== undefined
      ? { riskFloors: toRiskFloorVoList(raw.riskFloors) }
      : {}),
    protectedPathChanged: raw.protectedPathChanged,
    mergeable: raw.mergeable,
    ...(raw.mergeableState !== undefined
      ? { mergeableState: raw.mergeableState }
      : {}),
    ciSucceeded: raw.ciSucceeded,
    unresolvedReviewComments: raw.unresolvedReviewComments,
    isParentProjectPr: raw.isParentProjectPr,
    ...(raw.isProjectChildPr !== undefined
      ? { isProjectChildPr: raw.isProjectChildPr }
      : {}),
    ...(raw.aiLabel !== undefined
      ? { aiLabel: toOptionalLabelName(raw.aiLabel) ?? undefined }
      : {}),
    ...(raw.isDraft !== undefined
      ? { isDraft: toFlagVo(raw.isDraft, false) }
      : {}),
    ...(raw.headBranch !== undefined
      ? { headBranch: toOptionalBranchName(raw.headBranch) }
      : {}),
    ...(raw.tagPattern !== undefined
      ? { tagPattern: toOptionalTagBranchPatternVo(raw.tagPattern) }
      : {}),
  };
}

const kanban = new KanbanLogic(),
  diffGuardrail = new DiffGuardrailLogic(),
  protectedPathLogic = new ProtectedPathLogic(diffGuardrail),
  releasePromotionLogic = new ReleasePromotionLogic(
    new RiskLogic(kanban),
    diffGuardrail,
  ),
  logic = {
    evaluateGate3AutoMerge: (raw: TestGate3Input) =>
      releasePromotionLogic.evaluateGate3AutoMerge(toGate3InputDto(raw)),
  },
  baseLabels = ["AI", "auto-release:eligible"] as const,
  issueBaseLabels = ["impact:low", "severity:low"] as const,
  base: TestGate3Input = {
    gate3: { enabled: true, maxChangedFiles: 12, maxChangedLines: 400 },
    prLabels: baseLabels,
    linkedIssueLabels: issueBaseLabels,
    changedFiles: 12,
    changedLines: 400,
    protectedPathChanged: false,
    mergeable: true,
    mergeableState: "clean",
    ciSucceeded: true,
    unresolvedReviewComments: 0,
    isParentProjectPr: false,
  },
  without = (...names: string[]): string[] =>
    baseLabels.filter((l) => !names.includes(l)),
  issueWithout = (...names: string[]): string[] =>
    issueBaseLabels.filter((l) => !names.includes(l)),
  rejectCases: readonly [
    string,
    Partial<TestGate3Input>,
    Gate3ReasonCodeValue,
  ][] = [
    ["enabled=false", { gate3: { ...base.gate3, enabled: false } }, "disabled"],
    ["AI ラベルなし", { prLabels: without("AI") }, "missing_ai_label"],
    [
      "eligible なし",
      { prLabels: without("auto-release:eligible") },
      "missing_eligible_label",
    ],
    [
      "blocked あり",
      { prLabels: [...baseLabels, "auto-release:blocked"] },
      "blocked_label",
    ],
    ["Wait あり", { prLabels: [...baseLabels, "status:wait"] }, "wait_label"],
    [
      "Impact ラベルなし",
      { linkedIssueLabels: issueWithout("impact:low") },
      "missing_risk_labels",
    ],
    [
      "Severity ラベルなし",
      { linkedIssueLabels: issueWithout("severity:low") },
      "missing_risk_labels",
    ],
    [
      "Low×Medium は既定で不許可",
      {
        linkedIssueLabels: [...issueWithout("severity:low"), "severity:medium"],
      },
      "risk_not_allowed",
    ],
    [
      "Medium×Low は既定で不許可",
      {
        linkedIssueLabels: [...issueWithout("impact:low"), "impact:medium"],
      },
      "risk_not_allowed",
    ],
    ["ファイル数 13", { changedFiles: 13 }, "too_many_files"],
    ["行数 401", { changedLines: 401 }, "too_many_lines"],
    [
      "保護パス変更あり",
      { protectedPathChanged: true },
      "protected_path_changed",
    ],
    ["CI 未成功", { ciSucceeded: false }, "ci_not_success"],
    ["mergeable=false", { mergeable: false }, "not_mergeable"],
    ["dirty", { mergeableState: "dirty" }, "dirty"],
    [
      "未解決レビューコメントあり",
      { unresolvedReviewComments: 1 },
      "unresolved_review_comments",
    ],
    ["親 Project 統合 PR", { isParentProjectPr: true }, "parent_project_pr"],
  ];

describe("PrMergeLogic.evaluateGate3AutoMerge", () => {
  const withExclude = (
    patch: Partial<TestGate3Input> = {},
  ): TestGate3Input => ({
    ...base,
    gate3: { ...base.gate3, excludeProjectChildPr: true },
    ...patch,
  });
  it("excludeProjectChildPr=true かつ子 PR は project_child_pr で拒否", () => {
    const res = logic.evaluateGate3AutoMerge(
      withExclude({ isProjectChildPr: true }),
    );
    assert.equal(res.shouldMerge.getValue(), false);
    assert.equal(res.reasonCode.getValue(), "project_child_pr");
  });
  it("excludeProjectChildPr 未指定（既定）の子 PR は従来どおりマージ可", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      isProjectChildPr: true,
    });
    assert.equal(res.shouldMerge.getValue(), true);
    assert.equal(res.reasonCode.getValue(), "ok");
  });
  it("excludeProjectChildPr=true でも通常 PR はマージ可", () => {
    const res = logic.evaluateGate3AutoMerge(
      withExclude({ isProjectChildPr: false }),
    );
    assert.equal(res.shouldMerge.getValue(), true);
  });
  it("excludeProjectChildPr の値に依存せず親統合 PR は parent_project_pr", () => {
    for (const v of [true, false]) {
      const res = logic.evaluateGate3AutoMerge({
        ...base,
        gate3: { ...base.gate3, excludeProjectChildPr: v },
        isParentProjectPr: true,
        isProjectChildPr: true,
      });
      assert.equal(res.reasonCode.getValue(), "parent_project_pr");
    }
  });
  it("excludeProjectChildPr=true でも先行する判定（CI）が優先される", () => {
    const res = logic.evaluateGate3AutoMerge(
      withExclude({ isProjectChildPr: true, ciSucceeded: false }),
    );
    assert.equal(res.reasonCode.getValue(), "ci_not_success");
  });
  for (const [name, patch, code] of rejectCases)
    it(`${name} は shouldMerge=false / ${code}`, () => {
      const res = logic.evaluateGate3AutoMerge({ ...base, ...patch });
      assert.equal(res.shouldMerge.getValue(), false);
      assert.equal(res.reasonCode.getValue(), code);
    });

  it("全条件を満たす境界値入力（Low×Low / 12 ファイル / 400 行）は shouldMerge=true", () => {
    const res = logic.evaluateGate3AutoMerge(base);
    assert.equal(res.shouldMerge.getValue(), true);
    assert.equal(res.reasonCode.getValue(), "ok");
  });

  it("gate3.riskMatrix で Low×Medium を許可すると Low×Medium の PR が通る", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: {
        ...base.gate3,
        riskMatrix: {
          Low: { Low: true, Medium: true, High: false },
          Medium: { Low: false, Medium: false, High: false },
          High: { Low: false, Medium: false, High: false },
        },
      },
      linkedIssueLabels: [...issueWithout("severity:low"), "severity:medium"],
    });
    assert.equal(res.shouldMerge.getValue(), true);
  });

  it("上限値 0 は無制限として扱う", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: { enabled: true, maxChangedFiles: 0, maxChangedLines: 0 },
      changedFiles: 9999,
      changedLines: 999999,
    });
    assert.equal(res.shouldMerge.getValue(), true);
  });

  it("mergeable=null（未確定）は不許可", () => {
    assert.equal(
      logic
        .evaluateGate3AutoMerge({ ...base, mergeable: null })
        .reasonCode.getValue(),
      "not_mergeable",
    );
  });

  it("PR にリスクなし・Issue に impact:low+severity:low なら ok", () => {
    const res = logic.evaluateGate3AutoMerge(base);
    assert.equal(res.reasonCode.getValue(), "ok");
  });

  it("PR のみにリスクがあり Issue に無い場合は missing_risk_labels", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      prLabels: [...baseLabels, "impact:low", "severity:low"],
      linkedIssueLabels: [],
    });
    assert.equal(res.shouldMerge.getValue(), false);
    assert.equal(res.reasonCode.getValue(), "missing_risk_labels");
  });

  it("linkedIssueLabels 未指定は missing_risk_labels", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      linkedIssueLabels: undefined,
    });
    assert.equal(res.reasonCode.getValue(), "missing_risk_labels");
  });

  it("Issue の impact:high は risk_not_allowed", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      linkedIssueLabels: ["impact:high", "severity:low"],
    });
    assert.equal(res.reasonCode.getValue(), "risk_not_allowed");
  });

  it("AI ラベルが Issue のみにあっても通り、どちらにも無ければ missing_ai_label", () => {
    const issueAi = logic.evaluateGate3AutoMerge({
      ...base,
      prLabels: without("AI"),
      linkedIssueLabels: [...issueBaseLabels, "AI"],
    });
    assert.equal(issueAi.reasonCode.getValue(), "ok");
    const none = logic.evaluateGate3AutoMerge({
      ...base,
      prLabels: without("AI"),
    });
    assert.equal(none.reasonCode.getValue(), "missing_ai_label");
  });

  it("status:wait が Issue のみにあっても wait_label", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      linkedIssueLabels: [...issueBaseLabels, "status:wait"],
    });
    assert.equal(res.reasonCode.getValue(), "wait_label");
  });
});

describe("evaluateGate3AutoMerge: リリース候補 PR (feature/tag-*) は自動マージ禁止 (#626)", () => {
  it("gate3 が有効でも feature/tag-<x.y.z> head の PR は release_candidate_pr で拒否する", () => {
    const d = logic.evaluateGate3AutoMerge({
      ...base,
      headBranch: "feature/tag-1.2.0",
    });
    assert.equal(d.shouldMerge.getValue(), false);
    assert.equal(d.reasonCode.getValue(), "release_candidate_pr");
  });
  it("通常の feature/issue-* head は従来どおりマージ可能", () => {
    const d = logic.evaluateGate3AutoMerge({
      ...base,
      headBranch: "feature/issue-1",
    });
    assert.equal(d.shouldMerge.getValue(), true);
  });
});

describe("evaluateGate3AutoMerge with guardrails.testDirs (#825)", () => {
  it("テスト +600 行・本体 +10 行・maxChangedLines: 500 のとき testDirs 設定で行数超過にならない", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: { enabled: true, maxChangedFiles: 12, maxChangedLines: 500 },
      changedFiles: 2,
      changedLines: 610,
      changedFileStats: [
        { filename: "tests/a.test.ts", additions: 600, deletions: 0 },
        { filename: "src/a.ts", additions: 10, deletions: 0 },
      ],
      testDirs: ["tests"],
    });
    assert.equal(res.shouldMerge.getValue(), true);
    assert.equal(res.reasonCode.getValue(), "ok");
  });

  it("testDirs 配下のファイルが多数でもそれだけを理由にファイル数超過にならない", () => {
    const testStats = Array.from({ length: 30 }, (_, i) => ({
      filename: `tests/f${i}.test.ts`,
      additions: 20,
      deletions: 5,
    }));
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: { enabled: true, maxChangedFiles: 12, maxChangedLines: 500 },
      changedFiles: 31,
      changedLines: 760,
      changedFileStats: [
        ...testStats,
        { filename: "src/feature.ts", additions: 8, deletions: 2 },
      ],
      testDirs: ["tests"],
    });
    assert.equal(res.shouldMerge.getValue(), true);
    assert.equal(res.reasonCode.getValue(), "ok");
  });

  it("testDirs が [] の場合はテストファイルも含めて従来どおり超過判定される", () => {
    const res = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: { enabled: true, maxChangedFiles: 12, maxChangedLines: 500 },
      changedFiles: 2,
      changedLines: 610,
      changedFileStats: [
        { filename: "tests/a.test.ts", additions: 600, deletions: 0 },
        { filename: "src/a.ts", additions: 10, deletions: 0 },
      ],
      testDirs: [],
    });
    assert.equal(res.shouldMerge.getValue(), false);
    assert.equal(res.reasonCode.getValue(), "too_many_lines");
  });

  it("testDirs 配下のパスが protectedGlobs に一致する場合は従来どおり保護パスとして拒否する", () => {
    const protectedMatches = protectedPathLogic.findProtectedPathChanges(
      "tests/protected/secret.test.ts\nsrc/a.ts",
      toTrimmedTextVoList(["tests/protected/**"]),
    );
    assert.deepEqual(protectedMatches, ["tests/protected/secret.test.ts"]);

    const res = logic.evaluateGate3AutoMerge({
      ...base,
      changedFiles: 2,
      changedLines: 20,
      changedFileStats: [
        {
          filename: "tests/protected/secret.test.ts",
          additions: 10,
          deletions: 0,
        },
        { filename: "src/a.ts", additions: 10, deletions: 0 },
      ],
      testDirs: ["tests"],
      protectedPathChanged: protectedMatches.length > 0,
    });
    assert.equal(res.shouldMerge.getValue(), false);
    assert.equal(res.reasonCode.getValue(), "protected_path_changed");
  });

  it("本体側の変更が上限を超える場合は testDirs 設定時でも従来どおり超過と判定する", () => {
    const manySrc = Array.from({ length: 13 }, (_, i) => ({
      filename: `src/f${i}.ts`,
      additions: 5,
      deletions: 0,
    }));
    const tooManyFiles = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: { enabled: true, maxChangedFiles: 12, maxChangedLines: 500 },
      changedFiles: 14,
      changedLines: 165,
      changedFileStats: [
        ...manySrc,
        { filename: "tests/a.test.ts", additions: 100, deletions: 0 },
      ],
      testDirs: ["tests"],
    });
    assert.equal(tooManyFiles.shouldMerge.getValue(), false);
    assert.equal(tooManyFiles.reasonCode.getValue(), "too_many_files");

    const tooManyLines = logic.evaluateGate3AutoMerge({
      ...base,
      gate3: { enabled: true, maxChangedFiles: 12, maxChangedLines: 500 },
      changedFiles: 2,
      changedLines: 700,
      changedFileStats: [
        { filename: "src/big.ts", additions: 501, deletions: 0 },
        { filename: "tests/a.test.ts", additions: 199, deletions: 0 },
      ],
      testDirs: ["tests"],
    });
    assert.equal(tooManyLines.shouldMerge.getValue(), false);
    assert.equal(tooManyLines.reasonCode.getValue(), "too_many_lines");
  });
});

describe("evaluateGate3AutoMerge: riskFloors のパス下限 (#1053)", () => {
  const riskFloors = [
    { globs: ["core/**"], impact: "Medium", severity: "Low" },
  ] as const;
  const stats = (filename: string) => [
    { filename, additions: 1, deletions: 1 },
  ];
  it("一致パスあり: Low×Low でも risk_not_allowed", () => {
    const d = logic.evaluateGate3AutoMerge({
      ...base,
      riskFloors,
      changedFileStats: stats("core/a.ts"),
    });
    assert.equal(d.shouldMerge.getValue(), false);
    assert.equal(d.reasonCode.getValue(), "risk_not_allowed");
  });
  it("一致パスなしは従来どおり許可", () => {
    const d = logic.evaluateGate3AutoMerge({
      ...base,
      riskFloors,
      changedFileStats: stats("docs/a.md"),
    });
    assert.equal(d.shouldMerge.getValue(), true);
  });
  it("riskFloors 空・未指定は changedFileStats の有無に依らず従来どおり", () => {
    for (const rf of [undefined, []] as const) {
      const d = logic.evaluateGate3AutoMerge({ ...base, riskFloors: rf });
      assert.equal(d.shouldMerge.getValue(), true);
    }
  });
  it("riskFloors 有効で changedFileStats 未指定は risk_not_allowed", () => {
    const d = logic.evaluateGate3AutoMerge({ ...base, riskFloors });
    assert.equal(d.reasonCode.getValue(), "risk_not_allowed");
  });
  it("testDirs 一致ファイルも floors 判定の対象", () => {
    const d = logic.evaluateGate3AutoMerge({
      ...base,
      riskFloors: [{ globs: ["tests/**"], impact: "High", severity: "Low" }],
      changedFileStats: stats("tests/a.test.ts"),
      testDirs: ["tests"],
    });
    assert.equal(d.reasonCode.getValue(), "risk_not_allowed");
  });
});
