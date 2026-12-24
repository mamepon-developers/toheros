import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import {
  ADVANCE_PARENT_PROJECT_ACTION_VALUES,
  AdvanceParentProjectActionVo,
  ANTHROPIC_AUTH_MODE_VALUES,
  AnthropicAuthModeVo,
  AUTO_MERGE_GATE3_OUTCOME_VALUES,
  AutoMergeGate3OutcomeVo,
  CommitSha,
  DECOMPOSE_PROJECT_OUTCOME_VALUES,
  DecomposeProjectOutcomeVo,
  EVALUATE_GATE_OUTCOME_VALUES,
  EvaluateGateOutcomeVo,
  FlagVo,
  Gate1ConfigVo,
  Gate2ConfigVo,
  Gate3ConfigVo,
  GitAuthorVo,
  guardrailsToPlain,
  IMPLEMENT_OUTCOME_VALUES,
  IMPLEMENT_PREPARE_OUTCOME_VALUES,
  ImplementOutcomeVo,
  ImplementPrepareOutcomeVo,
  PositiveIntVo,
  PROMOTE_RELEASE_OUTCOME_VALUES,
  PROMOTE_RELEASE_PREPARE_OUTCOME_VALUES,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  REVISE_PR_OUTCOME_VALUES,
  REVISE_PR_PREPARE_OUTCOME_VALUES,
  RevisePrOutcomeVo,
  RevisePrPrepareOutcomeVo,
  RiskMatrixRowVo,
  RiskMatrixVo,
  stringifyWithVo,
  TextVo,
  TRANSLATE_README_OUTCOME_VALUES,
  TranslateReadmeOutcomeVo,
  type ValueObject,
  WRITE_SPEC_OUTCOME_VALUES,
  WriteSpecOutcomeVo,
} from "../core/entities/vo/index.ts";

const ROOT = join(import.meta.dirname, "..");
const VO_DIR = join(ROOT, "core", "entities", "vo");
const DTO_DIR = join(ROOT, "core", "entities", "dto");

/** `core/entities/vo/*.ts` からエクスポートされているすべての VO クラス名を収集する。 */
function collectExportedVoClassNames(): ReadonlySet<string> {
  const voNames = new Set<string>();
  for (const entry of readdirSync(VO_DIR)) {
    if (!entry.endsWith(".ts") || entry === "index.ts") continue;
    const src = readFileSync(join(VO_DIR, entry), "utf8");
    const sf = ts.createSourceFile(entry, src, ts.ScriptTarget.Latest, true);
    for (const stmt of sf.statements) {
      if (!ts.isClassDeclaration(stmt) || !stmt.name) continue;
      const isExported = stmt.modifiers?.some(
        (m) => m.kind === ts.SyntaxKind.ExportKeyword,
      );
      const isAbstract = stmt.modifiers?.some(
        (m) => m.kind === ts.SyntaxKind.AbstractKeyword,
      );
      if (isExported && !isAbstract) voNames.add(stmt.name.text);
    }
  }
  return voNames;
}

/** `core/entities/dto/*.ts` で宣言されているすべての DTO インターフェース・型エイリアス名を収集する。 */
function collectDeclaredDtoNames(): ReadonlySet<string> {
  const dtoNames = new Set<string>();
  for (const entry of readdirSync(DTO_DIR)) {
    if (!entry.endsWith(".ts") || entry === "index.ts") continue;
    const src = readFileSync(join(DTO_DIR, entry), "utf8");
    const sf = ts.createSourceFile(entry, src, ts.ScriptTarget.Latest, true);
    for (const stmt of sf.statements) {
      if (
        (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) &&
        stmt.name.text.endsWith("Dto")
      ) {
        dtoNames.add(stmt.name.text);
      }
    }
  }
  return dtoNames;
}

const isNullTypeNode = (node: ts.TypeNode): boolean =>
  ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword;

const isAllowedLeafType = (
  node: ts.TypeNode,
  allowedLeafNames: ReadonlySet<string>,
): boolean => {
  if (!ts.isTypeReferenceNode(node)) return false;
  if (node.typeArguments && node.typeArguments.length > 0) return false;
  return (
    ts.isIdentifier(node.typeName) && allowedLeafNames.has(node.typeName.text)
  );
};

/**
 * DTO プロパティの型ノードが以下のいずれかであることを検査する:
 * - `Vo` / `Dto`
 * - `Nullable<Vo>` / `Nullable<Dto>` / `Vo | null` / `Dto | null`
 * - `readonly Vo[]` / `readonly Dto[]` / `ReadonlyArray<Vo>` / `ReadonlyArray<Dto>`
 */
function isAllowedDtoPropertyType(
  rawNode: ts.TypeNode,
  allowedLeafNames: ReadonlySet<string>,
): boolean {
  const node = ts.isParenthesizedTypeNode(rawNode) ? rawNode.type : rawNode;

  // 1. Vo または Dto 単体
  if (isAllowedLeafType(node, allowedLeafNames)) return true;

  // 2. Nullable<Vo | Dto> または ReadonlyArray<Vo | Dto>
  if (
    ts.isTypeReferenceNode(node) &&
    ts.isIdentifier(node.typeName) &&
    node.typeArguments?.length === 1
  ) {
    const wrapper = node.typeName.text;
    const inner = node.typeArguments[0];
    if (
      (wrapper === "Nullable" || wrapper === "ReadonlyArray") &&
      inner !== undefined &&
      isAllowedLeafType(inner, allowedLeafNames)
    ) {
      return true;
    }
    return false;
  }

  // 3. Vo | null または Dto | null
  if (ts.isUnionTypeNode(node) && node.types.length === 2) {
    const [a, b] = node.types;
    if (a && b) {
      return (
        (isAllowedLeafType(a, allowedLeafNames) && isNullTypeNode(b)) ||
        (isNullTypeNode(a) && isAllowedLeafType(b, allowedLeafNames))
      );
    }
    return false;
  }

  // 4. readonly Vo[] または readonly Dto[]（mutable な Vo[] は不可）
  if (
    ts.isTypeOperatorNode(node) &&
    node.operator === ts.SyntaxKind.ReadonlyKeyword &&
    ts.isArrayTypeNode(node.type)
  ) {
    return isAllowedLeafType(node.type.elementType, allowedLeafNames);
  }

  return false;
}

/**
 * 与えられた DTO ソース文字列を AST 走査し、VO 以外のプロパティ型・インライン構造体・非 VO 型エイリアスを検出する。
 */
export function findDtoVoViolations(
  fileName: string,
  sourceText: string,
  allowedLeafNames: ReadonlySet<string>,
): string[] {
  const sf = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const violations: string[] = [];

  for (const stmt of sf.statements) {
    if (ts.isInterfaceDeclaration(stmt)) {
      const dtoName = stmt.name.text;
      if (stmt.members.length === 0) {
        violations.push(`${fileName}: ${dtoName} has no members`);
      }
      for (const member of stmt.members) {
        if (!ts.isPropertySignature(member) || !member.type) {
          violations.push(
            `${fileName}: ${dtoName} contains non-property or untyped member (${member.getText(sf)})`,
          );
          continue;
        }
        const propName = member.name.getText(sf);
        const hasReadonly = member.modifiers?.some(
          (m) => m.kind === ts.SyntaxKind.ReadonlyKeyword,
        );
        if (!hasReadonly) {
          violations.push(
            `${fileName}: ${dtoName}.${propName} must be readonly`,
          );
        }
        if (!isAllowedDtoPropertyType(member.type, allowedLeafNames)) {
          violations.push(
            `${fileName}: ${dtoName}.${propName} has disallowed non-VO type "${member.type.getText(sf)}"`,
          );
        }
      }
    } else if (ts.isTypeAliasDeclaration(stmt)) {
      const aliasName = stmt.name.text;
      if (!isAllowedDtoPropertyType(stmt.type, allowedLeafNames)) {
        violations.push(
          `${fileName}: type ${aliasName} resolves to disallowed non-VO type "${stmt.type.getText(sf)}"`,
        );
      }
    }
  }

  return violations;
}

describe("DTO VO-only 静的検査 (#596)", () => {
  const voNames = collectExportedVoClassNames();
  const dtoNames = collectDeclaredDtoNames();
  const allowedLeafNames = new Set<string>([...voNames, ...dtoNames]);

  it("core/entities/dto/*.ts の全 DTO が VO・readonly VO 配列・Vo | null（または他 DTO）のみで構成されている", () => {
    assert.ok(voNames.size > 0, "VO classes must be discovered");
    assert.ok(dtoNames.size > 0, "DTO declarations must be discovered");

    const dtoFiles = readdirSync(DTO_DIR).filter(
      (f) => f.endsWith(".ts") && f !== "index.ts",
    );
    // ディレクトリ列挙により新規 DTO ファイルは自動的に検査対象となる
    assert.ok(dtoFiles.length > 0, "DTO files must be discovered");
    for (const required of [
      "ClaudeInvocationDto.ts",
      "ClientDto.ts",
      "DecisionDto.ts",
      "HandlerDto.ts",
      "PatchArtifactDto.ts",
      "PresenterDto.ts",
      "RebaseResultDto.ts",
      "ThinkResultDto.ts",
      "WorkflowContextDto.ts",
      "WorkflowDecisionDto.ts",
    ]) {
      assert.ok(dtoFiles.includes(required), `${required} must exist`);
    }

    const allViolations: string[] = [];
    for (const file of dtoFiles) {
      const src = readFileSync(join(DTO_DIR, file), "utf8");
      allViolations.push(...findDtoVoViolations(file, src, allowedLeafNames));
    }
    assert.deepEqual(allViolations, []);
  });

  it("負例: 生プリミティブ・インライン構造体・Record・可変配列を含む DTO は違反として検出される", () => {
    const badCases: ReadonlyArray<{ name: string; code: string }> = [
      {
        name: "string primitive",
        code: "export interface BadDto { readonly title: string; }",
      },
      {
        name: "number | null primitive union",
        code: "export interface BadDto { readonly limit: number | null; }",
      },
      {
        name: "boolean primitive",
        code: "export interface BadDto { readonly enabled: boolean; }",
      },
      {
        name: "unknown / any primitive",
        code: "export interface BadDto { readonly payload: unknown; }",
      },
      {
        name: "string literal union",
        code: 'export type BadStateDto = "open" | "closed";',
      },
      {
        name: "inline struct TypeLiteral",
        code: "export interface BadDto { readonly gate: { readonly enabled: FlagVo }; }",
      },
      {
        name: "Record utility type",
        code: "export type BadMatrixDto = Readonly<Record<string, boolean>>;",
      },
      {
        name: "mutable VO array without readonly",
        code: "export interface BadDto { readonly items: TextVo[]; }",
      },
      {
        name: "readonly primitive array",
        code: "export interface BadDto { readonly globs: readonly string[]; }",
      },
      {
        name: "non-readonly property",
        code: "export interface BadDto { title: TextVo; }",
      },
    ];

    for (const c of badCases) {
      const violations = findDtoVoViolations(
        "SyntheticBadDto.ts",
        c.code,
        allowedLeafNames,
      );
      assert.ok(
        violations.length > 0,
        `Expected violation for negative case "${c.name}", got none`,
      );
    }
  });
});

/**
 * src/ 配下に残存を許容する既知の *Dto 宣言ファイル（リポジトリルート相対パス）。
 * interfaces 内に残存しているローカル *Dto 型（core/entities/dto/ への移設が未完了）。
 * 移設完了後に許容リストから外すこと。
 */
const SRC_DTO_ALLOWLIST: ReadonlySet<string> = new Set([
  "src/handler/interfaces/IAutoMergeGate3Handler.ts",
  "src/handler/interfaces/IDecomposeProjectHandler.ts",
  "src/handler/interfaces/IDeployAndDiscoverHandler.ts",
  "src/handler/interfaces/IImplementHandler.ts",
  "src/handler/interfaces/IPromoteReleaseHandler.ts",
  "src/handler/interfaces/ISyncKanbanHandler.ts",
  "src/handler/interfaces/IWriteSpecHandler.ts",
  "src/logic/interfaces/IBranchNamingLogic.ts",
  "src/logic/interfaces/IDecompositionLogic.ts",
  "src/logic/interfaces/IDiscoveryLogic.ts",
  "src/logic/interfaces/IKanbanLogic.ts",
  "src/logic/interfaces/IReleasePromotionLogic.ts",
  "src/logic/interfaces/IRevisionLogic.ts",
  "src/logic/interfaces/IRiskLogic.ts",
  "src/logic/interfaces/ISyncLogic.ts",
]);

function walkDir(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) walkDir(full, out);
    else out.push(full);
  }
  return out;
}

/** 与えられたソースに *Dto の interface / type / class 宣言があれば名前を返す。 */
export function findDtoDeclarations(
  fileName: string,
  sourceText: string,
): string[] {
  const sf = ts.createSourceFile(
    fileName,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const names: string[] = [];
  for (const stmt of sf.statements) {
    if (
      (ts.isInterfaceDeclaration(stmt) ||
        ts.isTypeAliasDeclaration(stmt) ||
        ts.isClassDeclaration(stmt)) &&
      stmt.name?.text.endsWith("Dto")
    ) {
      names.push(stmt.name.text);
    }
  }
  return names;
}

describe("src 配下の *Dto 残存禁止の静的検査 (#652)", () => {
  const srcFiles = walkDir(join(ROOT, "src")).map((f) =>
    f
      .slice(ROOT.length + 1)
      .split("\\")
      .join("/"),
  );

  it("src/ 配下に *Dto 型宣言が残っていない（保護パスの既知例外を除く）", () => {
    const found: string[] = [];
    for (const rel of srcFiles.filter((f) => f.endsWith(".ts"))) {
      if (SRC_DTO_ALLOWLIST.has(rel)) continue;
      const names = findDtoDeclarations(
        rel,
        readFileSync(join(ROOT, rel), "utf8"),
      );
      found.push(...names.map((n) => `${rel}: ${n}`));
    }
    assert.deepEqual(found, []);
  });

  it("src/**/dto/ ディレクトリが残っていない", () => {
    const offenders = srcFiles.filter((f) => f.split("/").includes("dto"));
    assert.deepEqual(offenders, []);
  });

  it("許容リストは実在するファイルのみを指す（解消後は許容リストから外す）", () => {
    for (const allowed of SRC_DTO_ALLOWLIST) {
      assert.ok(srcFiles.includes(allowed), `${allowed} is stale`);
    }
  });

  it("負例: *Dto 宣言を含むソースは検出される", () => {
    assert.deepEqual(
      findDtoDeclarations("x.ts", "export interface FooDto { a: string }"),
      ["FooDto"],
    );
    assert.deepEqual(findDtoDeclarations("x.ts", "export type BarDto = X;"), [
      "BarDto",
    ]);
    assert.deepEqual(
      findDtoDeclarations("x.ts", "export interface Foo {}"),
      [],
    );
  });
});

describe("GuardrailsVo 構造体 VO 単体テスト（等価性・不変性・不正値拒否）", () => {
  const sampleMatrixPlain = {
    Low: { Low: true, Medium: true, High: false },
    Medium: { Low: true, Medium: false, High: false },
    High: { Low: false, Medium: false, High: false },
  } as const;

  it("PositiveIntVo は 1 以上の安全な整数のみ許可し、0・負数・小数を拒否する", () => {
    assert.equal(new PositiveIntVo(1).isValid(), true);
    assert.equal(new PositiveIntVo(400).isValid(), true);
    assert.equal(new PositiveIntVo(12).equals(new PositiveIntVo(12)), true);
    assert.equal(new PositiveIntVo(12).equals(new PositiveIntVo(15)), false);
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.equal(new PositiveIntVo(bad).isValid(), false, String(bad));
    }
  });

  it("RiskMatrixRowVo / RiskMatrixVo の等価性・不変性・isAllowed・不正値拒否", () => {
    const m1 = RiskMatrixVo.fromPlain(sampleMatrixPlain);
    const m2 = RiskMatrixVo.fromPlain(sampleMatrixPlain);
    const m3 = RiskMatrixVo.fromPlain({
      ...sampleMatrixPlain,
      Medium: { Low: false, Medium: false, High: false },
    });

    assert.equal(m1.isValid(), true);
    assert.equal(m1.equals(m2), true);
    assert.equal(m1.equals(m3), false);
    assert.equal(Object.isFrozen(m1.getValue()), true);
    assert.equal(Object.isFrozen(m1.Low.getValue()), true);
    assert.equal(m1.isAllowed("Low", "Medium"), true);
    assert.equal(m1.isAllowed("Medium", "Medium"), false);
    assert.deepEqual(m1.toPlain(), sampleMatrixPlain);

    const invalidRow = new RiskMatrixRowVo({
      Low: new FlagVo(true),
      Medium: true as unknown as FlagVo,
      High: new FlagVo(false),
    });
    assert.equal(invalidRow.isValid(), false);
  });

  it("Gate1ConfigVo / Gate2ConfigVo / Gate3ConfigVo と guardrailsToPlain の等価性・不変性・不正値拒否", () => {
    const g1a = Gate1ConfigVo.fromPlain({
      enabled: true,
      riskMatrix: sampleMatrixPlain,
      requireRiskLabels: true,
      maxChangedFiles: 12,
      maxChangedLines: null,
    });
    const g1b = Gate1ConfigVo.fromPlain({
      enabled: true,
      riskMatrix: sampleMatrixPlain,
      requireRiskLabels: true,
      maxChangedFiles: 12,
      maxChangedLines: null,
    });
    const g1Invalid = Gate1ConfigVo.fromPlain({
      enabled: true,
      riskMatrix: sampleMatrixPlain,
      requireRiskLabels: true,
      maxChangedFiles: 0,
      maxChangedLines: 400,
    });
    assert.equal(g1a.isValid(), true);
    assert.equal(g1a.equals(g1b), true);
    assert.equal(Object.isFrozen(g1a.getValue()), true);
    assert.equal(g1Invalid.isValid(), false);

    const g2 = Gate2ConfigVo.fromPlain({
      enabled: true,
      riskMatrix: sampleMatrixPlain,
      checkRiskMatrix: true,
      checkSpecAlignment: false,
      maxChangedFiles: 15,
      maxChangedLines: 500,
    });
    const g3 = Gate3ConfigVo.fromPlain({
      enabled: false,
      riskMatrix: sampleMatrixPlain,
      maxChangedFiles: null,
      maxChangedLines: null,
      excludeProjectChildPr: true,
    });
    assert.equal(g3.equals(Gate3ConfigVo.fromPlain(g3.toPlain())), true);
    assert.equal(g2.isValid(), true);
    assert.equal(g3.isValid(), true);

    const plain = guardrailsToPlain({
      gate1: g1a,
      gate2: g2,
      gate3: g3,
      maxChangedFiles: new PositiveIntVo(15),
      maxChangedLines: null,
      maxReviewIterations: new PositiveIntVo(3),
      autoRebaseOnConflict: new FlagVo(true),
      protectedGlobs: [new TextVo(".github/**")],
      testDirs: [],
      riskFloors: [],
      forbidTestDeletion: new FlagVo(true),
      decision: { enabled: new FlagVo(true) },
    });
    assert.equal(plain.gate1.maxChangedFiles, 12);
    assert.equal(plain.gate1.maxChangedLines, null);
    assert.equal(plain.gate2.checkSpecAlignment, false);
    assert.deepEqual(plain.protectedGlobs, [".github/**"]);
  });

  it("GitAuthorVo の DEFAULT_BOT・fromPlain・toPlain・stringifyWithVo 往復と不正値拒否 (#649)", () => {
    const bot = GitAuthorVo.DEFAULT_BOT;
    assert.equal(bot.isValid(), true);
    assert.equal(bot.name.getValue(), "toheros-bot");
    assert.equal(bot.email.getValue(), "toheros-bot@users.noreply.github.com");
    assert.deepEqual(bot.toPlain(), {
      name: "toheros-bot",
      email: "toheros-bot@users.noreply.github.com",
    });

    const appBot = GitAuthorVo.of(
      "my-app[bot]",
      "my-app[bot]@users.noreply.github.com",
    );
    const parsed = GitAuthorVo.fromPlain(
      JSON.parse(stringifyWithVo({ commitAuthor: appBot })).commitAuthor,
    );
    assert.ok(parsed);
    assert.equal(parsed.equals(appBot), true);
    assert.equal(parsed.equals(bot), false);
    assert.equal(Object.isFrozen(appBot.getValue()), true);

    assert.equal(GitAuthorVo.fromPlain(null), null);
    assert.equal(GitAuthorVo.fromPlain(undefined), null);
    assert.equal(GitAuthorVo.fromPlain({ name: "  ", email: "a@b" }), null);
    assert.equal(GitAuthorVo.fromPlain({ name: "bot", email: "" }), null);
    assert.equal(GitAuthorVo.fromPlain({ name: 123, email: "a@b" }), null);
  });

  it("CommitSha の ZERO / EMPTY_TREE / isZero 判定と SHA 変換検証 (#649)", () => {
    const validUpper = "ABCDEF1234567890ABCDEF1234567890ABCDEF12";
    const sha = CommitSha.of(validUpper);
    assert.equal(sha.isValid(), true);
    assert.equal(sha.isZero(), false);
    assert.equal(sha.getValue(), validUpper.toLowerCase());

    assert.equal(CommitSha.ZERO.isValid(), true);
    assert.equal(CommitSha.ZERO.isZero(), true);
    assert.equal(CommitSha.of("0".repeat(40)).isZero(), true);

    assert.equal(CommitSha.EMPTY_TREE.isValid(), true);
    assert.equal(CommitSha.EMPTY_TREE.isZero(), false);

    for (const invalid of ["", "abcdef1", "0".repeat(39), "z".repeat(40)]) {
      const bad = CommitSha.of(invalid);
      assert.equal(bad.isValid(), false, invalid);
      assert.equal(bad.isZero(), false, invalid);
    }
  });

  it("HandlerOutcomeVo 群は許容値のみ有効とし、静的定数との等価性と不正値拒否を満たす (#650)", () => {
    const specs: ReadonlyArray<{
      readonly name: string;
      readonly Ctor: new (v: never) => ValueObject<string>;
      readonly allowed: readonly string[];
      readonly statics: readonly ValueObject<string>[];
    }> = [
      {
        name: "AdvanceParentProjectActionVo",
        Ctor: AdvanceParentProjectActionVo,
        allowed: ADVANCE_PARENT_PROJECT_ACTION_VALUES,
        statics: [
          AdvanceParentProjectActionVo.NoParent,
          AdvanceParentProjectActionVo.NotReady,
          AdvanceParentProjectActionVo.SkipNoIntegrationBranch,
          AdvanceParentProjectActionVo.AlreadyOpen,
          AdvanceParentProjectActionVo.OpenedIntegrationPr,
          AdvanceParentProjectActionVo.CompletedWithoutIntegrationPr,
        ],
      },
      {
        name: "AutoMergeGate3OutcomeVo",
        Ctor: AutoMergeGate3OutcomeVo,
        allowed: AUTO_MERGE_GATE3_OUTCOME_VALUES,
        statics: [
          AutoMergeGate3OutcomeVo.Skipped,
          AutoMergeGate3OutcomeVo.Held,
          AutoMergeGate3OutcomeVo.Merged,
          AutoMergeGate3OutcomeVo.EscalatedWait,
        ],
      },
      {
        name: "DecomposeProjectOutcomeVo",
        Ctor: DecomposeProjectOutcomeVo,
        allowed: DECOMPOSE_PROJECT_OUTCOME_VALUES,
        statics: [
          DecomposeProjectOutcomeVo.Skipped,
          DecomposeProjectOutcomeVo.EscalatedWait,
          DecomposeProjectOutcomeVo.Decomposed,
          DecomposeProjectOutcomeVo.SkippedStaleState,
        ],
      },
      {
        name: "EvaluateGateOutcomeVo",
        Ctor: EvaluateGateOutcomeVo,
        allowed: EVALUATE_GATE_OUTCOME_VALUES,
        statics: [
          EvaluateGateOutcomeVo.Skipped,
          EvaluateGateOutcomeVo.CiFailed,
          EvaluateGateOutcomeVo.Gate2DisabledEligible,
          EvaluateGateOutcomeVo.Evaluated,
          EvaluateGateOutcomeVo.SkippedStaleState,
        ],
      },
      {
        name: "ImplementPrepareOutcomeVo",
        Ctor: ImplementPrepareOutcomeVo,
        allowed: IMPLEMENT_PREPARE_OUTCOME_VALUES,
        statics: [
          ImplementPrepareOutcomeVo.Skipped,
          ImplementPrepareOutcomeVo.EscalatedWait,
          ImplementPrepareOutcomeVo.Ready,
        ],
      },
      {
        name: "ImplementOutcomeVo",
        Ctor: ImplementOutcomeVo,
        allowed: IMPLEMENT_OUTCOME_VALUES,
        statics: [
          ImplementOutcomeVo.Skipped,
          ImplementOutcomeVo.EscalatedWait,
          ImplementOutcomeVo.Implemented,
          ImplementOutcomeVo.SkippedStaleState,
        ],
      },
      {
        name: "PromoteReleasePrepareOutcomeVo",
        Ctor: PromoteReleasePrepareOutcomeVo,
        allowed: PROMOTE_RELEASE_PREPARE_OUTCOME_VALUES,
        statics: [
          PromoteReleasePrepareOutcomeVo.Skipped,
          PromoteReleasePrepareOutcomeVo.EscalatedWait,
          PromoteReleasePrepareOutcomeVo.Merged,
          PromoteReleasePrepareOutcomeVo.Ready,
          PromoteReleasePrepareOutcomeVo.ReadyDirect,
        ],
      },
      {
        name: "PromoteReleaseOutcomeVo",
        Ctor: PromoteReleaseOutcomeVo,
        allowed: PROMOTE_RELEASE_OUTCOME_VALUES,
        statics: [
          PromoteReleaseOutcomeVo.Skipped,
          PromoteReleaseOutcomeVo.EscalatedWait,
          PromoteReleaseOutcomeVo.Merged,
          PromoteReleaseOutcomeVo.SkippedStaleState,
        ],
      },
      {
        name: "RevisePrPrepareOutcomeVo",
        Ctor: RevisePrPrepareOutcomeVo,
        allowed: REVISE_PR_PREPARE_OUTCOME_VALUES,
        statics: [
          RevisePrPrepareOutcomeVo.Skipped,
          RevisePrPrepareOutcomeVo.EscalatedWait,
          RevisePrPrepareOutcomeVo.Ready,
        ],
      },
      {
        name: "RevisePrOutcomeVo",
        Ctor: RevisePrOutcomeVo,
        allowed: REVISE_PR_OUTCOME_VALUES,
        statics: [
          RevisePrOutcomeVo.Skipped,
          RevisePrOutcomeVo.EscalatedWait,
          RevisePrOutcomeVo.Revised,
          RevisePrOutcomeVo.SkippedStaleState,
        ],
      },
      {
        name: "TranslateReadmeOutcomeVo",
        Ctor: TranslateReadmeOutcomeVo,
        allowed: TRANSLATE_README_OUTCOME_VALUES,
        statics: [
          TranslateReadmeOutcomeVo.Translated,
          TranslateReadmeOutcomeVo.Unchanged,
        ],
      },
      {
        name: "WriteSpecOutcomeVo",
        Ctor: WriteSpecOutcomeVo,
        allowed: WRITE_SPEC_OUTCOME_VALUES,
        statics: [
          WriteSpecOutcomeVo.Skipped,
          WriteSpecOutcomeVo.DeferredBlankHumanDecision,
          WriteSpecOutcomeVo.Written,
          WriteSpecOutcomeVo.SkippedStaleState,
        ],
      },
      {
        name: "AnthropicAuthModeVo",
        Ctor: AnthropicAuthModeVo,
        allowed: ANTHROPIC_AUTH_MODE_VALUES,
        statics: [AnthropicAuthModeVo.Oidc, AnthropicAuthModeVo.ApiKey],
      },
    ];

    for (const spec of specs) {
      assert.equal(
        spec.statics.length,
        spec.allowed.length,
        `${spec.name} static instances count must match allowed values`,
      );
      for (const [idx, val] of spec.allowed.entries()) {
        const vo = new spec.Ctor(val as never);
        const st = spec.statics[idx];
        assert.equal(vo.isValid(), true, `${spec.name}(${val}) must be valid`);
        assert.equal(vo.getValue(), val);
        assert.equal(vo.toString(), val);
        assert.equal(st.isValid(), true);
        assert.equal(vo.equals(st), true);
      }
      for (const bad of ["", "INVALID", "READY", "unknown_outcome"]) {
        const invalidVo = new spec.Ctor(bad as never);
        assert.equal(
          invalidVo.isValid(),
          false,
          `${spec.name}(${bad}) must be invalid`,
        );
      }
    }

    assert.equal(
      ImplementOutcomeVo.Skipped.equals(
        DecomposeProjectOutcomeVo.Skipped as unknown as ImplementOutcomeVo,
      ),
      false,
    );
  });
});
