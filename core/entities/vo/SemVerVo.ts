import { ValueObject } from "./ValueObject.ts";
import type { VersionBumpVo } from "./VersionBumpVo.ts";

const SEMVER_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** `v?x.y.z` 形式のバージョン文字列（プレリリース・ビルドメタデータは不正扱い）。 */
export class SemVerVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    return typeof value === "string" && SEMVER_PATTERN.test(value);
  }

  private parts(): readonly [number, number, number] {
    const m = SEMVER_PATTERN.exec(this.value);
    if (m === null) {
      throw new Error(`Invalid SemVer: ${String(this.value)}`);
    }
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }

  get major(): number {
    return this.parts()[0];
  }
  get minor(): number {
    return this.parts()[1];
  }
  get patch(): number {
    return this.parts()[2];
  }

  /** 負: this が古い / 0: 同じ / 正: this が新しい。 */
  compareTo(other: SemVerVo): number {
    const a = this.parts();
    const b = other.parts();
    for (let i = 0; i < 3; i++) {
      const diff = (a[i] as number) - (b[i] as number);
      if (diff !== 0) return diff;
    }
    return 0;
  }

  /** 影響度別に次のバージョンを返す（`v` プレフィックスは持ち越さない）。 */
  bump(bump: VersionBumpVo): SemVerVo {
    const [x, y, z] = this.parts();
    switch (bump.getValue()) {
      case "major":
        return new SemVerVo(`${x + 1}.0.0`);
      case "minor":
        return new SemVerVo(`${x}.${y + 1}.0`);
      default:
        return new SemVerVo(`${x}.${y}.${z + 1}`);
    }
  }

  /** `v` を除いた `x.y.z`。 */
  toPlainString(): string {
    return this.parts().join(".");
  }

  override toString(): string {
    return this.value;
  }
}
