import { FlagVo } from "./FlagVo.ts";
import type { Nullable } from "./NullableVo.ts";
import { StructVo } from "./StructVo.ts";
import { TextVo } from "./TextVo.ts";
import { ValueObject } from "./ValueObject.ts";
import { RISK_LEVEL_VALUES, type RiskLevelValue } from "./WorkflowDomainVo.ts";

/** 1 以上の安全な正整数 VO（上限ファイル数・上限行数・最大レビュー往復回数など）。 */
export class PositiveIntVo extends ValueObject<number> {
  protected validator(value: number): boolean {
    return (
      typeof value === "number" && Number.isSafeInteger(value) && value >= 1
    );
  }
}

export type RiskMatrixRowPlain = Readonly<Record<RiskLevelValue, boolean>>;
export type RiskMatrixPlain = Readonly<
  Record<RiskLevelValue, RiskMatrixRowPlain>
>;

/** リスクマトリクスの 1 行（Severity: Low / Medium / High ごとの許可フラグ）を表す不変構造体 VO。 */
export class RiskMatrixRowVo extends StructVo<
  Readonly<Record<RiskLevelValue, FlagVo>>
> {
  static fromPlain(plain: RiskMatrixRowPlain): RiskMatrixRowVo {
    return new RiskMatrixRowVo({
      Low: new FlagVo(plain.Low),
      Medium: new FlagVo(plain.Medium),
      High: new FlagVo(plain.High),
    });
  }

  protected override validator(
    members: Readonly<Record<RiskLevelValue, FlagVo>>,
  ): boolean {
    return (
      super.validator(members) &&
      Object.keys(members).length === RISK_LEVEL_VALUES.length &&
      RISK_LEVEL_VALUES.every((level) => level in members)
    );
  }

  get(severity: RiskLevelValue): FlagVo {
    return this.value[severity];
  }
  get Low(): FlagVo {
    return this.value.Low;
  }
  get Medium(): FlagVo {
    return this.value.Medium;
  }
  get High(): FlagVo {
    return this.value.High;
  }

  toPlain(): RiskMatrixRowPlain {
    return {
      Low: this.Low.getValue(),
      Medium: this.Medium.getValue(),
      High: this.High.getValue(),
    };
  }
}

/** 3×3 の `(Impact, Severity)` 許可マトリクスを表す不変構造体 VO。 */
export class RiskMatrixVo extends StructVo<
  Readonly<Record<RiskLevelValue, RiskMatrixRowVo>>
> {
  static fromPlain(plain: RiskMatrixPlain): RiskMatrixVo {
    return new RiskMatrixVo({
      Low: RiskMatrixRowVo.fromPlain(plain.Low),
      Medium: RiskMatrixRowVo.fromPlain(plain.Medium),
      High: RiskMatrixRowVo.fromPlain(plain.High),
    });
  }

  protected override validator(
    members: Readonly<Record<RiskLevelValue, RiskMatrixRowVo>>,
  ): boolean {
    return (
      super.validator(members) &&
      Object.keys(members).length === RISK_LEVEL_VALUES.length &&
      RISK_LEVEL_VALUES.every((level) => level in members)
    );
  }

  get(impact: RiskLevelValue): RiskMatrixRowVo {
    return this.value[impact];
  }
  get Low(): RiskMatrixRowVo {
    return this.value.Low;
  }
  get Medium(): RiskMatrixRowVo {
    return this.value.Medium;
  }
  get High(): RiskMatrixRowVo {
    return this.value.High;
  }

  isAllowed(impact: RiskLevelValue, severity: RiskLevelValue): boolean {
    return this.value[impact]?.get(severity)?.getValue() === true;
  }

  toPlain(): RiskMatrixPlain {
    return {
      Low: this.Low.toPlain(),
      Medium: this.Medium.toPlain(),
      High: this.High.toPlain(),
    };
  }
}

const isNullablePositiveInt = (v: Nullable<PositiveIntVo>): boolean =>
  v === null || (v instanceof PositiveIntVo && v.isValid());

const eqNullableVo = <T>(
  a: Nullable<ValueObject<T>>,
  b: Nullable<ValueObject<T>>,
): boolean => (a === null || b === null ? a === b : a.equals(b));

const toNullablePositiveInt = (v: number | null): Nullable<PositiveIntVo> =>
  v === null ? null : new PositiveIntVo(v);

export type Gate1ConfigPlain = {
  readonly enabled: boolean;
  readonly riskMatrix: RiskMatrixPlain;
  readonly requireRiskLabels: boolean;
  readonly maxChangedFiles: number | null;
  readonly maxChangedLines: number | null;
};

export type Gate1ConfigMembers = {
  readonly enabled: FlagVo;
  readonly riskMatrix: RiskMatrixVo;
  readonly requireRiskLabels: FlagVo;
  readonly maxChangedFiles: Nullable<PositiveIntVo>;
  readonly maxChangedLines: Nullable<PositiveIntVo>;
};

/** Gate 1（実装着手判定・見積もり上限）の設定を表す不変構造体 VO。 */
export class Gate1ConfigVo extends ValueObject<Gate1ConfigMembers> {
  constructor(members: Gate1ConfigMembers) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({ ...members })
        : members) as Gate1ConfigMembers,
    );
  }

  static fromPlain(plain: Gate1ConfigPlain): Gate1ConfigVo {
    return new Gate1ConfigVo({
      enabled: new FlagVo(plain.enabled),
      riskMatrix: RiskMatrixVo.fromPlain(plain.riskMatrix),
      requireRiskLabels: new FlagVo(plain.requireRiskLabels),
      maxChangedFiles: toNullablePositiveInt(plain.maxChangedFiles),
      maxChangedLines: toNullablePositiveInt(plain.maxChangedLines),
    });
  }

  protected validator(m: Gate1ConfigMembers): boolean {
    if (typeof m !== "object" || m === null || Array.isArray(m)) return false;
    return (
      Object.keys(m).length === 5 &&
      m.enabled instanceof FlagVo &&
      m.enabled.isValid() &&
      m.riskMatrix instanceof RiskMatrixVo &&
      m.riskMatrix.isValid() &&
      m.requireRiskLabels instanceof FlagVo &&
      m.requireRiskLabels.isValid() &&
      "maxChangedFiles" in m &&
      isNullablePositiveInt(m.maxChangedFiles) &&
      "maxChangedLines" in m &&
      isNullablePositiveInt(m.maxChangedLines)
    );
  }

  override equals(
    other: ValueObject<Gate1ConfigMembers> | null | undefined,
  ): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const a = this.value,
      b = other.getValue();
    if (!a || !b || typeof a !== "object" || typeof b !== "object")
      return false;
    return (
      a.enabled.equals(b.enabled) &&
      a.riskMatrix.equals(b.riskMatrix) &&
      a.requireRiskLabels.equals(b.requireRiskLabels) &&
      eqNullableVo(a.maxChangedFiles, b.maxChangedFiles) &&
      eqNullableVo(a.maxChangedLines, b.maxChangedLines)
    );
  }

  get enabled(): FlagVo {
    return this.value.enabled;
  }
  get riskMatrix(): RiskMatrixVo {
    return this.value.riskMatrix;
  }
  get requireRiskLabels(): FlagVo {
    return this.value.requireRiskLabels;
  }
  get maxChangedFiles(): Nullable<PositiveIntVo> {
    return this.value.maxChangedFiles;
  }
  get maxChangedLines(): Nullable<PositiveIntVo> {
    return this.value.maxChangedLines;
  }

  toPlain(): Gate1ConfigPlain {
    return {
      enabled: this.enabled.getValue(),
      riskMatrix: this.riskMatrix.toPlain(),
      requireRiskLabels: this.requireRiskLabels.getValue(),
      maxChangedFiles: this.maxChangedFiles?.getValue() ?? null,
      maxChangedLines: this.maxChangedLines?.getValue() ?? null,
    };
  }
}

export type Gate2ConfigPlain = {
  readonly enabled: boolean;
  readonly riskMatrix: RiskMatrixPlain;
  readonly checkRiskMatrix: boolean;
  readonly checkSpecAlignment: boolean;
  readonly maxChangedFiles: number | null;
  readonly maxChangedLines: number | null;
};

export type Gate2ConfigMembers = {
  readonly enabled: FlagVo;
  readonly riskMatrix: RiskMatrixVo;
  readonly checkRiskMatrix: FlagVo;
  readonly checkSpecAlignment: FlagVo;
  readonly maxChangedFiles: Nullable<PositiveIntVo>;
  readonly maxChangedLines: Nullable<PositiveIntVo>;
};

/** Gate 2（PR 実差分・AI 監査判定）の設定を表す不変構造体 VO。 */
export class Gate2ConfigVo extends ValueObject<Gate2ConfigMembers> {
  constructor(members: Gate2ConfigMembers) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({ ...members })
        : members) as Gate2ConfigMembers,
    );
  }

  static fromPlain(plain: Gate2ConfigPlain): Gate2ConfigVo {
    return new Gate2ConfigVo({
      enabled: new FlagVo(plain.enabled),
      riskMatrix: RiskMatrixVo.fromPlain(plain.riskMatrix),
      checkRiskMatrix: new FlagVo(plain.checkRiskMatrix),
      checkSpecAlignment: new FlagVo(plain.checkSpecAlignment),
      maxChangedFiles: toNullablePositiveInt(plain.maxChangedFiles),
      maxChangedLines: toNullablePositiveInt(plain.maxChangedLines),
    });
  }

  protected validator(m: Gate2ConfigMembers): boolean {
    if (typeof m !== "object" || m === null || Array.isArray(m)) return false;
    return (
      Object.keys(m).length === 6 &&
      m.enabled instanceof FlagVo &&
      m.enabled.isValid() &&
      m.riskMatrix instanceof RiskMatrixVo &&
      m.riskMatrix.isValid() &&
      m.checkRiskMatrix instanceof FlagVo &&
      m.checkRiskMatrix.isValid() &&
      m.checkSpecAlignment instanceof FlagVo &&
      m.checkSpecAlignment.isValid() &&
      "maxChangedFiles" in m &&
      isNullablePositiveInt(m.maxChangedFiles) &&
      "maxChangedLines" in m &&
      isNullablePositiveInt(m.maxChangedLines)
    );
  }

  override equals(
    other: ValueObject<Gate2ConfigMembers> | null | undefined,
  ): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const a = this.value,
      b = other.getValue();
    if (!a || !b || typeof a !== "object" || typeof b !== "object")
      return false;
    return (
      a.enabled.equals(b.enabled) &&
      a.riskMatrix.equals(b.riskMatrix) &&
      a.checkRiskMatrix.equals(b.checkRiskMatrix) &&
      a.checkSpecAlignment.equals(b.checkSpecAlignment) &&
      eqNullableVo(a.maxChangedFiles, b.maxChangedFiles) &&
      eqNullableVo(a.maxChangedLines, b.maxChangedLines)
    );
  }

  get enabled(): FlagVo {
    return this.value.enabled;
  }
  get riskMatrix(): RiskMatrixVo {
    return this.value.riskMatrix;
  }
  get checkRiskMatrix(): FlagVo {
    return this.value.checkRiskMatrix;
  }
  get checkSpecAlignment(): FlagVo {
    return this.value.checkSpecAlignment;
  }
  get maxChangedFiles(): Nullable<PositiveIntVo> {
    return this.value.maxChangedFiles;
  }
  get maxChangedLines(): Nullable<PositiveIntVo> {
    return this.value.maxChangedLines;
  }

  toPlain(): Gate2ConfigPlain {
    return {
      enabled: this.enabled.getValue(),
      riskMatrix: this.riskMatrix.toPlain(),
      checkRiskMatrix: this.checkRiskMatrix.getValue(),
      checkSpecAlignment: this.checkSpecAlignment.getValue(),
      maxChangedFiles: this.maxChangedFiles?.getValue() ?? null,
      maxChangedLines: this.maxChangedLines?.getValue() ?? null,
    };
  }
}

export type Gate3ConfigPlain = {
  readonly enabled: boolean;
  readonly riskMatrix: RiskMatrixPlain;
  readonly maxChangedFiles: number | null;
  readonly maxChangedLines: number | null;
  readonly excludeProjectChildPr: boolean;
};

export type Gate3ConfigMembers = {
  readonly enabled: FlagVo;
  readonly riskMatrix: RiskMatrixVo;
  readonly maxChangedFiles: Nullable<PositiveIntVo>;
  readonly maxChangedLines: Nullable<PositiveIntVo>;
  readonly excludeProjectChildPr: FlagVo;
};

/** Gate 3（オプトイン無人自動マージ）の設定を表す不変構造体 VO。 */
export class Gate3ConfigVo extends ValueObject<Gate3ConfigMembers> {
  constructor(members: Gate3ConfigMembers) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({ ...members })
        : members) as Gate3ConfigMembers,
    );
  }

  static fromPlain(plain: Gate3ConfigPlain): Gate3ConfigVo {
    return new Gate3ConfigVo({
      enabled: new FlagVo(plain.enabled),
      riskMatrix: RiskMatrixVo.fromPlain(plain.riskMatrix),
      maxChangedFiles: toNullablePositiveInt(plain.maxChangedFiles),
      maxChangedLines: toNullablePositiveInt(plain.maxChangedLines),
      excludeProjectChildPr: new FlagVo(plain.excludeProjectChildPr),
    });
  }

  protected validator(m: Gate3ConfigMembers): boolean {
    if (typeof m !== "object" || m === null || Array.isArray(m)) return false;
    return (
      Object.keys(m).length === 5 &&
      m.enabled instanceof FlagVo &&
      m.enabled.isValid() &&
      m.riskMatrix instanceof RiskMatrixVo &&
      m.riskMatrix.isValid() &&
      "maxChangedFiles" in m &&
      isNullablePositiveInt(m.maxChangedFiles) &&
      "maxChangedLines" in m &&
      isNullablePositiveInt(m.maxChangedLines) &&
      m.excludeProjectChildPr instanceof FlagVo &&
      m.excludeProjectChildPr.isValid()
    );
  }

  override equals(
    other: ValueObject<Gate3ConfigMembers> | null | undefined,
  ): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const a = this.value,
      b = other.getValue();
    if (!a || !b || typeof a !== "object" || typeof b !== "object")
      return false;
    return (
      a.enabled.equals(b.enabled) &&
      a.riskMatrix.equals(b.riskMatrix) &&
      eqNullableVo(a.maxChangedFiles, b.maxChangedFiles) &&
      eqNullableVo(a.maxChangedLines, b.maxChangedLines) &&
      a.excludeProjectChildPr.equals(b.excludeProjectChildPr)
    );
  }

  get enabled(): FlagVo {
    return this.value.enabled;
  }
  get riskMatrix(): RiskMatrixVo {
    return this.value.riskMatrix;
  }
  get maxChangedFiles(): Nullable<PositiveIntVo> {
    return this.value.maxChangedFiles;
  }
  get maxChangedLines(): Nullable<PositiveIntVo> {
    return this.value.maxChangedLines;
  }

  get excludeProjectChildPr(): FlagVo {
    return this.value.excludeProjectChildPr;
  }

  toPlain(): Gate3ConfigPlain {
    return {
      enabled: this.enabled.getValue(),
      riskMatrix: this.riskMatrix.toPlain(),
      maxChangedFiles: this.maxChangedFiles?.getValue() ?? null,
      maxChangedLines: this.maxChangedLines?.getValue() ?? null,
      excludeProjectChildPr: this.excludeProjectChildPr.getValue(),
    };
  }
}

export type RiskFloorPlain = {
  readonly globs: readonly string[];
  readonly impact: RiskLevelValue;
  readonly severity: RiskLevelValue;
};

export type RiskFloorMembers = {
  readonly globs: readonly TextVo[];
  readonly impact: RiskLevelValue;
  readonly severity: RiskLevelValue;
};

/** 指定 globs に一致する変更へ適用する最低 Impact / Severity を表す不変 VO。 */
export class RiskFloorVo extends ValueObject<RiskFloorMembers> {
  constructor(members: RiskFloorMembers) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({
            ...members,
            globs: Object.freeze([...members.globs]),
          })
        : members) as RiskFloorMembers,
    );
  }

  static fromPlain(plain: RiskFloorPlain): RiskFloorVo {
    return new RiskFloorVo({
      globs: plain.globs.map((g) => new TextVo(g)),
      impact: plain.impact,
      severity: plain.severity,
    });
  }

  protected validator(m: RiskFloorMembers): boolean {
    if (typeof m !== "object" || m === null || Array.isArray(m)) return false;
    return (
      Array.isArray(m.globs) &&
      m.globs.length > 0 &&
      m.globs.every((g) => g instanceof TextVo && g.isValid()) &&
      RISK_LEVEL_VALUES.includes(m.impact) &&
      RISK_LEVEL_VALUES.includes(m.severity)
    );
  }

  override equals(
    other: ValueObject<RiskFloorMembers> | null | undefined,
  ): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const a = this.value,
      b = other.getValue();
    return (
      a.impact === b.impact &&
      a.severity === b.severity &&
      a.globs.length === b.globs.length &&
      a.globs.every((g, i) => g.equals(b.globs[i]))
    );
  }

  get globs(): readonly TextVo[] {
    return this.value.globs;
  }
  get impact(): RiskLevelValue {
    return this.value.impact;
  }
  get severity(): RiskLevelValue {
    return this.value.severity;
  }

  toPlain(): RiskFloorPlain {
    return {
      globs: this.globs.map((g) => g.getValue()),
      impact: this.impact,
      severity: this.severity,
    };
  }
}

export type GuardrailsPlain = {
  readonly gate1: Gate1ConfigPlain;
  readonly gate2: Gate2ConfigPlain;
  readonly gate3: Gate3ConfigPlain;
  readonly maxChangedFiles: number | null;
  readonly maxChangedLines: number | null;
  readonly maxReviewIterations: number;
  readonly autoRebaseOnConflict: boolean;
  readonly protectedGlobs: readonly string[];
  readonly testDirs: readonly string[];
  readonly riskFloors: readonly RiskFloorPlain[];
  readonly forbidTestDeletion: boolean;
  readonly decision: { readonly enabled: boolean };
};

/** VO 構成のガードレール設定をプロンプト JSON・互換表示向けのプレーン構造へ変換する。 */
export const guardrailsToPlain = (g: {
  readonly gate1: Gate1ConfigVo;
  readonly gate2: Gate2ConfigVo;
  readonly gate3: Gate3ConfigVo;
  readonly maxChangedFiles: Nullable<PositiveIntVo>;
  readonly maxChangedLines: Nullable<PositiveIntVo>;
  readonly maxReviewIterations: PositiveIntVo;
  readonly autoRebaseOnConflict: FlagVo;
  readonly protectedGlobs: readonly TextVo[];
  readonly testDirs: readonly TextVo[];
  readonly riskFloors: readonly RiskFloorVo[];
  readonly forbidTestDeletion: FlagVo;
  readonly decision: { readonly enabled: FlagVo };
}): GuardrailsPlain => ({
  gate1: g.gate1.toPlain(),
  gate2: g.gate2.toPlain(),
  gate3: g.gate3.toPlain(),
  maxChangedFiles: g.maxChangedFiles?.getValue() ?? null,
  maxChangedLines: g.maxChangedLines?.getValue() ?? null,
  maxReviewIterations: g.maxReviewIterations.getValue(),
  autoRebaseOnConflict: g.autoRebaseOnConflict.getValue(),
  protectedGlobs: g.protectedGlobs.map((p) => p.getValue()),
  testDirs: g.testDirs.map((d) => d.getValue()),
  riskFloors: g.riskFloors.map((f) => f.toPlain()),
  forbidTestDeletion: g.forbidTestDeletion.getValue(),
  decision: { enabled: g.decision.enabled.getValue() },
});

/** Gate 1 / Gate 2 の既定リスクマトリクス（Low×Low / Low×Medium / Medium×Low を許可）。 */
export const DEFAULT_RISK_MATRIX_DTO: RiskMatrixVo = RiskMatrixVo.fromPlain({
  Low: { Low: true, Medium: true, High: false },
  Medium: { Low: true, Medium: false, High: false },
  High: { Low: false, Medium: false, High: false },
});

/** Gate 3 専用の既定リスクマトリクス（Low×Low のみ許可）。 */
export const DEFAULT_GATE3_RISK_MATRIX_DTO: RiskMatrixVo =
  RiskMatrixVo.fromPlain({
    Low: { Low: true, Medium: false, High: false },
    Medium: { Low: false, Medium: false, High: false },
    High: { Low: false, Medium: false, High: false },
  });
