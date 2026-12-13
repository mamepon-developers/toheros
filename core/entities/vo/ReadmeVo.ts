import { ValueObject } from "./ValueObject.ts";

export type ReadmeLineRangePlain = {
  readonly start: number;
  readonly end: number;
};

/** README の行範囲 VO（1 始まり・両端含む）。不変条件: 1 <= start <= end（いずれも安全な整数）。 */
export class ReadmeLineRangeVo extends ValueObject<ReadmeLineRangePlain> {
  constructor(start: number, end: number) {
    super(Object.freeze({ start, end }));
  }

  get start(): number {
    return this.value.start;
  }

  get end(): number {
    return this.value.end;
  }

  protected validator(value: ReadmeLineRangePlain): boolean {
    return (
      typeof value === "object" &&
      value !== null &&
      Number.isSafeInteger(value.start) &&
      Number.isSafeInteger(value.end) &&
      value.start >= 1 &&
      value.start <= value.end
    );
  }

  override equals(other: ValueObject<ReadmeLineRangePlain> | null | undefined) {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const o = other.getValue();
    return o.start === this.value.start && o.end === this.value.end;
  }

  toString(): string {
    return `${this.start}-${this.end}`;
  }
}
