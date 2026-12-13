import { BranchName } from "./GitHubTargetVo.ts";
import { ValueObject } from "./ValueObject.ts";

export const TAG_BRANCH_VERSION_PLACEHOLDER = "{{VERSION}}";
export const DEFAULT_TAG_BRANCH_PATTERN = `feature/tag-${TAG_BRANCH_VERSION_PLACEHOLDER}`;

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** tag ブランチ名パターン。`{{VERSION}}` をちょうど 1 つ含む必要がある。 */
export class TagBranchPatternVo extends ValueObject<string> {
  static default(): TagBranchPatternVo {
    return new TagBranchPatternVo(DEFAULT_TAG_BRANCH_PATTERN);
  }

  protected validator(value: string): boolean {
    if (typeof value !== "string") return false;
    if (value.split(TAG_BRANCH_VERSION_PLACEHOLDER).length - 1 !== 1) {
      return false;
    }
    const expanded = value.replace(TAG_BRANCH_VERSION_PLACEHOLDER, "1.0.0");
    return !/\{\{|\}\}/.test(expanded) && new BranchName(expanded).isValid();
  }

  /** バージョン文字列（`v` なし推奨）を展開してブランチ名を返す。 */
  expand(version: string): string {
    return this.value.replace(TAG_BRANCH_VERSION_PLACEHOLDER, () => version);
  }

  /** ブランチ名から `x.y.z` 部分を抽出する。不一致は null。 */
  extractVersion(branch: string): string | null {
    const [prefix = "", suffix = ""] = this.value.split(
      TAG_BRANCH_VERSION_PLACEHOLDER,
    );
    const re = new RegExp(
      `^${escapeRegExp(prefix)}(v?\\d+\\.\\d+\\.\\d+)${escapeRegExp(suffix)}$`,
    );
    return re.exec(branch)?.[1] ?? null;
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}
