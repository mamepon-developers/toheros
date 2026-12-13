import { ValueObject } from "./ValueObject.ts";

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/;
const ZERO_SHA = "0".repeat(40);
const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** Git commit SHA (40 hex digits, lowercase). */
export class CommitSha extends ValueObject<string> {
  /** Git push イベントで新規ブランチ作成時に `before` へ入る 40 桁ゼロ SHA。 */
  static readonly ZERO = new CommitSha(ZERO_SHA);
  /** Git の空ツリーオブジェクト SHA（zero-SHA との diff フォールバック用）。 */
  static readonly EMPTY_TREE = new CommitSha(EMPTY_TREE_SHA);

  /** Builds a CommitSha with the input lowercased; check `isValid()` afterwards. */
  static of(value: string): CommitSha {
    return new CommitSha(
      typeof value === "string" ? value.toLowerCase() : value,
    );
  }

  /** 40 桁すべて `0` の zero-SHA かどうかを返す。 */
  isZero(): boolean {
    return this.value === ZERO_SHA;
  }

  protected validator(value: string): boolean {
    return typeof value === "string" && COMMIT_SHA_PATTERN.test(value);
  }
}
