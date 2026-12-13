import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import {
  FlagVo,
  Gate1ConfigVo,
  Gate2ConfigVo,
  Gate3ConfigVo,
  guardrailsToPlain,
  PositiveIntVo,
  RiskMatrixRowVo,
  RiskMatrixVo,
  TextVo,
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
    assert.deepEqual(dtoFiles.sort(), [
      "AiLoopConfigDto.ts",
      "ClientDto.ts",
      "DecisionDto.ts",
      "PatchArtifactDto.ts",
      "RebaseResultDto.ts",
      "ThinkResultDto.ts",
      "WorkflowContextDto.ts",
      "WorkflowDecisionDto.ts",
    ]);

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
    });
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
      forbidTestDeletion: new FlagVo(true),
      decision: { enabled: new FlagVo(true) },
    });
    assert.equal(plain.gate1.maxChangedFiles, 12);
    assert.equal(plain.gate1.maxChangedLines, null);
    assert.equal(plain.gate2.checkSpecAlignment, false);
    assert.deepEqual(plain.protectedGlobs, [".github/**"]);
  });
});
