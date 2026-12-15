import { ValueObject } from "./ValueObject.ts";

/** 件数 VO。0 以上の安全な整数のみ許可する（負数・小数・NaN・Infinity は不正）。上限は設けない。 */
export class CountVo extends ValueObject<number> {
  protected validator(value: number): boolean {
    return (
      typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    );
  }
}

/** 実行コスト（USD）VO。0 以上の有限数のみ許可する。 */
export class UsdCostVo extends ValueObject<number> {
  protected validator(value: number): boolean {
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
  }
}

/** 比率 VO。0 以上 1 以下の有限数のみ許可する（キャッシュ読取率等）。 */
export class RateVo extends ValueObject<number> {
  protected validator(value: number): boolean {
    return (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 1
    );
  }
}
