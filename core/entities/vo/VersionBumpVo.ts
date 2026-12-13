import {
  LABEL_PREFIX_VERSION,
  LABEL_VERSION_MAJOR,
  LABEL_VERSION_MINOR,
  LABEL_VERSION_PATCH,
} from "../constants/LabelsConst.ts";
import { ValueObject } from "./ValueObject.ts";

export const VERSION_BUMP_VALUES = ["patch", "minor", "major"] as const;
export type VersionBumpValue = (typeof VERSION_BUMP_VALUES)[number];

const LABEL_BY_BUMP: Readonly<Record<VersionBumpValue, string>> = {
  patch: LABEL_VERSION_PATCH,
  minor: LABEL_VERSION_MINOR,
  major: LABEL_VERSION_MAJOR,
};

/** SemVer 影響度（patch < minor < major）。未指定・不正値は minor にフォールバックする。 */
export class VersionBumpVo extends ValueObject<VersionBumpValue> {
  static readonly DEFAULT: VersionBumpValue = "minor";

  protected validator(value: VersionBumpValue): boolean {
    return (VERSION_BUMP_VALUES as readonly string[]).includes(value);
  }

  /** 任意値から生成する。不正・未指定は minor。 */
  static fromValue(raw: unknown): VersionBumpVo {
    const normalized = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    return new VersionBumpVo(
      (VERSION_BUMP_VALUES as readonly string[]).includes(normalized)
        ? (normalized as VersionBumpValue)
        : VersionBumpVo.DEFAULT,
    );
  }

  /** `version:major` 等のラベル文字列から生成する。不正は minor。 */
  static fromLabel(label: unknown): VersionBumpVo {
    if (typeof label !== "string" || !label.startsWith(LABEL_PREFIX_VERSION)) {
      return VersionBumpVo.fromValue(undefined);
    }
    return VersionBumpVo.fromValue(label.slice(LABEL_PREFIX_VERSION.length));
  }

  /** 対応する `version:*` ラベル文字列。 */
  toLabel(): string {
    return LABEL_BY_BUMP[this.value];
  }

  /** patch=0 / minor=1 / major=2。 */
  rank(): number {
    return VERSION_BUMP_VALUES.indexOf(this.value);
  }

  /** 負: this が小さい / 0: 同じ / 正: this が大きい。 */
  compareTo(other: VersionBumpVo): number {
    return this.rank() - other.rank();
  }

  /** 影響度の高い方を返す。 */
  max(other: VersionBumpVo): VersionBumpVo {
    return other.rank() > this.rank() ? other : this;
  }

  override toString(): string {
    return this.value;
  }
}
