import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  CLAUDE_DEFAULT_MODELS,
  SPEC_GENERATED_MARKER,
} from "../core/entities/constants/index.ts";
import {
  CountVo,
  FlagVo,
  KanbanStatus,
  LabelName,
  RiskFloorVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../src/logic/interfaces/IDiffGuardrailLogic.ts";
import type { IReleasePromotionLogic } from "../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IRiskLogic } from "../src/logic/interfaces/IRiskLogic.ts";

const ROOT = resolve(import.meta.dirname, "..");

function samplePathForGlob(glob: string): string {
  return glob
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/\*\*\//g, "/__dir__/")
    .replace(/^\*\*\//, "__dir__/")
    .replace(/\/\*\*$/, "/__file__")
    .replace(/\*\*/g, "__any__")
    .replace(/\*/g, "__seg__")
    .replace(/\?/g, "x");
}

function globLiteralPrefix(glob: string): string | null {
  const normalized = glob
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .toLowerCase();
  const wildcardIdx = normalized.search(/[*?]/);
  if (wildcardIdx === 0) return null;
  const rawPrefix =
    wildcardIdx === -1 ? normalized : normalized.slice(0, wildcardIdx);
  const trimmed = rawPrefix.replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : null;
}

function findOverlappingRiskFloorGlobs(
  protectedGlobs: readonly string[],
  riskFloorGlobs: readonly string[],
  diffGuardrailLogic: IDiffGuardrailLogic,
): { floorGlob: string; protectedGlob: string }[] {
  const overlaps: { floorGlob: string; protectedGlob: string }[] = [];
  for (const floorGlob of riskFloorGlobs) {
    const normFloor = floorGlob
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+/, "")
      .toLowerCase();
    const floorPrefix = globLiteralPrefix(floorGlob);
    for (const protectedGlob of protectedGlobs) {
      const normProtected = protectedGlob
        .trim()
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .toLowerCase();
      const protectedPrefix = globLiteralPrefix(protectedGlob);
      const prefixOverlaps =
        floorPrefix !== null &&
        protectedPrefix !== null &&
        (floorPrefix === protectedPrefix ||
          floorPrefix.startsWith(`${protectedPrefix}/`) ||
          protectedPrefix.startsWith(`${floorPrefix}/`));
      const matchOverlaps =
        diffGuardrailLogic.matchesAnyGlob(samplePathForGlob(floorGlob), [
          new TextVo(protectedGlob),
        ]).length > 0 ||
        diffGuardrailLogic.matchesAnyGlob(samplePathForGlob(protectedGlob), [
          new TextVo(floorGlob),
        ]).length > 0;
      if (normFloor === normProtected || prefixOverlaps || matchOverlaps) {
        overlaps.push({ floorGlob, protectedGlob });
      }
    }
  }
  return overlaps;
}

describe("templates/caller-repo i18n configuration & starter templates", () => {
  it("configures locale: ja in templates/caller-repo/.github/toheros.config.json and normalizes via ConfigLogic", () => {
    const raw = readFileSync(
      join(
        ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "caller-repo config");
    assert.equal(parsed.language, "ja");
    assert.ok(!("locale" in parsed));
    const normalized = configLogic.normalizeConfig(parsed);
    assert.equal(normalized.locale.getValue(), "ja");
    assert.equal(normalized.language.getValue(), "Japanese");
  });

  it("スターター設定の gate1/gate2/gate3 変更規模上限が引き上げ後の値で正規化される", () => {
    const raw = readFileSync(
      join(
        ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const g = configLogic.normalizeConfig(
      configLogic.parseConfigJson(raw, "caller-repo config"),
    ).guardrails;
    assert.equal(g.gate1.riskMatrix.toPlain().Medium.Medium, true);
    assert.deepEqual(
      [
        g.gate1.maxChangedFiles?.getValue(),
        g.gate1.maxChangedLines?.getValue(),
      ],
      [25, 500],
    );
    assert.equal(g.gate2.riskMatrix.toPlain().Medium.Medium, false);
    assert.deepEqual(
      [
        g.gate2.maxChangedFiles?.getValue(),
        g.gate2.maxChangedLines?.getValue(),
      ],
      [40, 800],
    );
    assert.equal(g.gate3.enabled.getValue(), false);
    assert.equal(g.gate3.excludeProjectChildPr.getValue(), true);
    assert.deepEqual(
      [
        g.gate3.maxChangedFiles?.getValue(),
        g.gate3.maxChangedLines?.getValue(),
      ],
      [25, 500],
    );
  });

  it("configures unified language: ja in .github/toheros.config.json and normalizes via ConfigLogic", () => {
    const raw = readFileSync(
      join(ROOT, ".github", "toheros.config.json"),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "repo config");
    assert.equal(parsed.language, "ja");
    assert.ok(!("locale" in parsed));
    const normalized = configLogic.normalizeConfig(parsed);
    assert.equal(normalized.locale.getValue(), "ja");
    assert.equal(normalized.language.getValue(), "Japanese");
  });

  it("provides an English manual task-spec Issue template with marker, 5 numbered headings, and checklist items", () => {
    const enTaskSpec = readFileSync(
      join(
        ROOT,
        "templates",
        "locales",
        "en",
        "caller-repo",
        ".github",
        "ISSUE_TEMPLATE",
        "task-spec.md",
      ),
      "utf8",
    );
    assert.ok(enTaskSpec.includes(SPEC_GENERATED_MARKER));
    assert.match(enTaskSpec, /^## 1\.\s+Overview/m);
    assert.match(enTaskSpec, /^## 2\.\s+.*Investigation/im);
    assert.match(enTaskSpec, /^## 3\.\s+.*Acceptance Criteria/im);
    assert.match(enTaskSpec, /^## 4\.\s+.*Test Plan/im);
    assert.match(enTaskSpec, /^## 5\.\s+.*Risk Rationale/im);
    assert.match(enTaskSpec, /^- \[ \] /m);
  });

  it("templates/caller-repo/.github/toheros.config.json の guardrails.testDirs 既定値が [] である (#826)", () => {
    const raw = readFileSync(
      join(
        ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "caller-repo config") as {
      guardrails?: { testDirs?: unknown };
    };
    assert.deepEqual(parsed.guardrails?.testDirs, []);
    const normalized = configLogic.normalizeConfig(parsed);
    assert.deepEqual(normalized.guardrails.testDirs, []);
  });

  it("templates/caller-repo/.github/toheros.config.json の guardrails.riskFloors 既定値がプリセット値で警告なく正規化される (#1055, #942)", () => {
    const raw = readFileSync(
      join(
        ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "caller-repo config");
    const expectedRiskFloors = [
      {
        globs: ["src/payment/**", "infra/**"],
        impact: "High",
        severity: "Medium",
      },
    ];
    assert.deepEqual(
      (parsed as { guardrails?: { riskFloors?: unknown } }).guardrails
        ?.riskFloors,
      expectedRiskFloors,
    );
    assert.deepEqual(configLogic.collectRiskFloorWarnings(parsed), []);
    const normalized = configLogic.normalizeConfig(parsed);
    assert.ok(
      normalized.guardrails.riskFloors.every(
        (floor) => floor instanceof RiskFloorVo && floor.isValid(),
      ),
    );
    assert.deepEqual(
      normalized.guardrails.riskFloors.map((floor) => floor.toPlain()),
      expectedRiskFloors,
    );
  });

  it("templates/caller-repo/.github/toheros.config.json の anthropic.models.acceptanceChecker が sonnet で他ロールはエンジン既定値に正規化される (#942)", () => {
    const raw = readFileSync(
      join(
        ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "caller-repo config");
    assert.deepEqual((parsed as { anthropic?: unknown }).anthropic, {
      models: { acceptanceChecker: "sonnet" },
    });
    const normalized = configLogic.normalizeConfig(parsed);
    assert.equal(
      normalized.anthropic.models.acceptanceChecker.getValue(),
      "sonnet",
    );
    assert.deepEqual(normalized.anthropic.models.toPlain(), {
      ...CLAUDE_DEFAULT_MODELS,
      acceptanceChecker: "sonnet",
    });
  });

  it("templates/caller-repo/.github/toheros.config.json の guardrails.gate3 が enabled: false かつ excludeProjectChildPr: true で正規化される (#942)", () => {
    const raw = readFileSync(
      join(
        ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(raw, "caller-repo config") as {
      guardrails?: { gate3?: Record<string, unknown> };
    };
    assert.equal(parsed.guardrails?.gate3?.enabled, false);
    assert.equal(parsed.guardrails?.gate3?.excludeProjectChildPr, true);
    const gate3 = configLogic.normalizeConfig(parsed).guardrails.gate3;
    assert.deepEqual(gate3.toPlain(), {
      enabled: false,
      riskMatrix: {
        Low: { Low: true, Medium: false, High: false },
        Medium: { Low: false, Medium: false, High: false },
        High: { Low: false, Medium: false, High: false },
      },
      maxChangedFiles: 25,
      maxChangedLines: 500,
      excludeProjectChildPr: true,
    });
  });

  it(".github/toheros.config.json の guardrails.riskFloors がスキーマに適合し Gate 2 / Gate 3 で想定どおり判定される (#1055)", () => {
    const raw = readFileSync(
      join(ROOT, ".github", "toheros.config.json"),
      "utf8",
    );
    const container = createContainer({});
    const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const riskLogic = container.get<IRiskLogic>(DI_TYPES.RiskLogic);
    const prMergeLogic = container.get<IReleasePromotionLogic>(
      DI_TYPES.ReleasePromotionLogic,
    );

    const normalized = configLogic.normalizeConfig(
      configLogic.parseConfigJson(raw, "repo config"),
    );
    assert.deepEqual(
      normalized.guardrails.riskFloors.map((floor) => floor.toPlain()),
      [
        {
          globs: [".github/**", "src/repository/**"],
          impact: "High",
          severity: "Medium",
        },
      ],
    );

    for (const floorPath of [
      ".github/workflows/lint.yml",
      "src/repository/implement/ClaudeRepositoryImpl.ts",
    ]) {
      const gate2Blocked = riskLogic.evaluateGate2({
        guardrailResult: {
          passed: new FlagVo(true),
          changedFilesCount: new CountVo(1),
          totalLinesChanged: new CountVo(5),
          changedFiles: [new TextVo(floorPath)],
        },
        aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
        guardrails: normalized.guardrails,
      });
      assert.equal(gate2Blocked.impact.getValue(), "High");
      assert.equal(gate2Blocked.severity.getValue(), "Medium");
      assert.equal(gate2Blocked.eligible.getValue(), false);
      assert.equal(gate2Blocked.nextStatus.equals(KanbanStatus.Wait), true);

      const gate3Blocked = prMergeLogic.evaluateGate3AutoMerge({
        gate3: normalized.guardrails.gate3,
        riskFloors: normalized.guardrails.riskFloors,
        prLabels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
        linkedIssueLabels: [
          new LabelName("impact:low"),
          new LabelName("severity:low"),
        ],
        changedFiles: 1,
        changedLines: 5,
        changedFileStats: [
          {
            filename: new TextVo(floorPath),
            additions: new CountVo(3),
            deletions: new CountVo(2),
          },
        ],
        protectedPathChanged: false,
        mergeable: true,
        mergeableState: "clean",
        ciSucceeded: true,
        unresolvedReviewComments: 0,
        isParentProjectPr: false,
      });
      assert.equal(gate3Blocked.shouldMerge.getValue(), false);
      assert.equal(gate3Blocked.reasonCode.getValue(), "risk_not_allowed");
    }

    const normalPath = "src/logic/implement/VersionLogic.ts";
    const gate2Allowed = riskLogic.evaluateGate2({
      guardrailResult: {
        passed: new FlagVo(true),
        changedFilesCount: new CountVo(1),
        totalLinesChanged: new CountVo(5),
        changedFiles: [new TextVo(normalPath)],
      },
      aiJudgeResult: { impact: "Low", severity: "Low", spec_aligned: true },
      guardrails: normalized.guardrails,
    });
    assert.equal(gate2Allowed.impact.getValue(), "Low");
    assert.equal(gate2Allowed.severity.getValue(), "Low");
    assert.equal(gate2Allowed.eligible.getValue(), true);
    assert.equal(gate2Allowed.nextStatus.equals(KanbanStatus.InReview), true);

    const gate3Allowed = prMergeLogic.evaluateGate3AutoMerge({
      gate3: normalized.guardrails.gate3,
      riskFloors: normalized.guardrails.riskFloors,
      prLabels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
      linkedIssueLabels: [
        new LabelName("impact:low"),
        new LabelName("severity:low"),
      ],
      changedFiles: 1,
      changedLines: 5,
      changedFileStats: [
        {
          filename: new TextVo(normalPath),
          additions: new CountVo(3),
          deletions: new CountVo(2),
        },
      ],
      protectedPathChanged: false,
      mergeable: true,
      mergeableState: "clean",
      ciSucceeded: true,
      unresolvedReviewComments: 0,
      isParentProjectPr: false,
    });
    assert.equal(gate3Allowed.shouldMerge.getValue(), true);
  });

  it("parent / child 両スターター設定の riskFloors.globs が protectedGlobs と重ならず、重なりのある設定は検出される (#1263)", () => {
    const container = createContainer({});
    const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);
    const diffGuardrailLogic = container.get<IDiffGuardrailLogic>(
      DI_TYPES.DiffGuardrailLogic,
    );
    const expectedRiskFloors = [
      {
        globs: ["src/payment/**", "infra/**"],
        impact: "High",
        severity: "Medium",
      },
    ];

    for (const role of ["parent", "child"] as const) {
      const raw = readFileSync(
        join(
          ROOT,
          "templates",
          "caller-repo",
          role,
          ".github",
          "toheros.config.json",
        ),
        "utf8",
      );
      const parsed = configLogic.parseConfigJson(
        raw,
        `${role} caller-repo config`,
      );
      assert.deepEqual(configLogic.collectRiskFloorWarnings(parsed), []);
      const normalized = configLogic.normalizeConfig(parsed);
      assert.ok(
        normalized.guardrails.riskFloors.every(
          (floor) => floor instanceof RiskFloorVo && floor.isValid(),
        ),
      );
      assert.deepEqual(
        normalized.guardrails.riskFloors.map((floor) => floor.toPlain()),
        expectedRiskFloors,
      );

      const protectedGlobs = normalized.guardrails.protectedGlobs.map((g) =>
        g.getValue(),
      );
      const riskFloorGlobs = normalized.guardrails.riskFloors.flatMap((f) =>
        f.globs.map((g) => g.getValue()),
      );
      assert.deepEqual(
        findOverlappingRiskFloorGlobs(
          protectedGlobs,
          riskFloorGlobs,
          diffGuardrailLogic,
        ),
        [],
        `${role} starter riskFloors must not overlap with protectedGlobs`,
      );
    }

    assert.deepEqual(
      findOverlappingRiskFloorGlobs(
        [".github/**", "migrations/**", "src/auth/**"],
        ["src/auth/**"],
        diffGuardrailLogic,
      ),
      [{ floorGlob: "src/auth/**", protectedGlob: "src/auth/**" }],
    );
    assert.deepEqual(
      findOverlappingRiskFloorGlobs(
        ["src/auth/**"],
        ["src/auth/oauth/**"],
        diffGuardrailLogic,
      ),
      [{ floorGlob: "src/auth/oauth/**", protectedGlob: "src/auth/**" }],
    );
    assert.deepEqual(
      findOverlappingRiskFloorGlobs(
        ["src/auth/**"],
        ["src/**"],
        diffGuardrailLogic,
      ),
      [{ floorGlob: "src/**", protectedGlob: "src/auth/**" }],
    );
  });

  it("README.md の LOG_LEVEL 節に 4 要件（Variables・値・既定値 INFO・[claude-usage] 非抑制）があり、riskFloors の例がスターター設定と一致する (#1263)", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    const logLevelSection =
      readme.split("### ログ出力（`LOG_LEVEL`）")[1]?.split("\n### ")[0] ?? "";
    assert.ok(logLevelSection.length > 0, "LOG_LEVEL section must exist");
    assert.match(logLevelSection, /Repository\s*\/\s*Organization Variable/);
    for (const level of ["FATAL", "ERROR", "WARN", "INFO", "DEBUG", "TRACE"]) {
      assert.ok(
        logLevelSection.includes(level),
        `LOG_LEVEL section must mention ${level}`,
      );
    }
    assert.match(logLevelSection, /大文字小文字は区別しない/);
    assert.match(logLevelSection, /未設定または不正な値のときは `INFO`/);
    assert.match(logLevelSection, /\[claude-usage\]/);
    assert.match(logLevelSection, /`LOG_LEVEL` に関係なく/);

    assert.match(
      readme,
      /"riskFloors":\s*\[\s*\{\s*"globs":\s*\["src\/payment\/\*\*",\s*"infra\/\*\*"\],\s*"impact":\s*"High",\s*"severity":\s*"Medium"\s*\}\s*\]/,
    );
    assert.match(
      readme,
      /protectedGlobs が.*止めて.*に対し、riskFloors は.*危険度/,
    );
  });
});
