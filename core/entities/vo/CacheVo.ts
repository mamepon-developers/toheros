import { ValueObject } from "./ValueObject.ts";

export const PACKAGE_MANAGER_NAME_VALUES = ["pnpm", "yarn", "npm"] as const;
export type PackageManagerNameValue =
  (typeof PACKAGE_MANAGER_NAME_VALUES)[number];

/** パッケージマネージャ名 VO。`""` は「キャッシュ対象なし」を表す。 */
export class PackageManagerNameVo extends ValueObject<
  PackageManagerNameValue | ""
> {
  static readonly None = new PackageManagerNameVo("");
  static readonly Pnpm = new PackageManagerNameVo("pnpm");
  static readonly Yarn = new PackageManagerNameVo("yarn");
  static readonly Npm = new PackageManagerNameVo("npm");

  protected validator(value: PackageManagerNameValue | ""): boolean {
    return (
      value === "" ||
      (PACKAGE_MANAGER_NAME_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return String(this.value);
  }
}

export const CLAUDE_CLI_INSTALL_ACTION_VALUES = [
  "skip",
  "use-cache",
  "install",
] as const;
export type ClaudeCliInstallActionValue =
  (typeof CLAUDE_CLI_INSTALL_ACTION_VALUES)[number];

/** Claude CLI のインストール計画区分 VO。 */
export class ClaudeCliInstallActionVo extends ValueObject<ClaudeCliInstallActionValue> {
  static readonly Skip = new ClaudeCliInstallActionVo("skip");
  static readonly UseCache = new ClaudeCliInstallActionVo("use-cache");
  static readonly Install = new ClaudeCliInstallActionVo("install");

  protected validator(value: ClaudeCliInstallActionValue): boolean {
    return (CLAUDE_CLI_INSTALL_ACTION_VALUES as readonly string[]).includes(
      value,
    );
  }

  override toString(): string {
    return String(this.value);
  }
}
