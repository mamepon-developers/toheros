import { buildLinkedIssueReferencePattern } from "../constants/WorkflowDefaultsConst.ts";
import { AppError, ErrorCode } from "../errors/index.ts";
import { RepositorySlug } from "./GitHubTargetVo.ts";
import { ValueObject } from "./ValueObject.ts";

/** チケット管理基盤の種別。 */
export const TRACKER_PROVIDER_VALUES = ["github", "jira"] as const;
export type TrackerProvider = (typeof TRACKER_PROVIDER_VALUES)[number];

/** チケット管理基盤の種別 VO（`tracker.provider` の正規化結果）。 */
export class TrackerProviderVo extends ValueObject<TrackerProvider> {
  protected validator(value: TrackerProvider): boolean {
    return (TRACKER_PROVIDER_VALUES as readonly string[]).includes(value);
  }
}

/** Jira プロジェクトキー（大文字英字始まり、大文字英数字とアンダースコア）。 */
const JIRA_PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]*$/;
const SAME_REPO_ISSUE_PATTERN = /^#(\d+)$/;
const CROSS_REPO_ISSUE_PATTERN = /^([^#\s]+)#(\d+)$/;
const JIRA_ISSUE_PATTERN = /^([A-Z][A-Z0-9_]*)-(\d+)$/;

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function isJiraProjectKey(value: unknown): value is string {
  return typeof value === "string" && JIRA_PROJECT_KEY_PATTERN.test(value);
}

function validationError(message: string): AppError {
  return new AppError(ErrorCode.ValidationError, message);
}

/**
 * チケット管理空間。GitHub は `owner/repo`、Jira はプロジェクトキー（例 `PROJ`）を保持する。
 */
export class TrackerScopeVo extends ValueObject<string> {
  readonly provider: TrackerProvider;

  constructor(provider: TrackerProvider, value: string) {
    super(value);
    this.provider = provider;
  }

  static github(slug: string): TrackerScopeVo {
    return new TrackerScopeVo("github", slug);
  }

  /** コードリポジトリ指定からチケット管理空間（GitHub）を導出する。 */
  static fromRepository(repository: RepositorySlug): TrackerScopeVo {
    return TrackerScopeVo.github(repository.getValue());
  }

  static jira(projectKey: string): TrackerScopeVo {
    return new TrackerScopeVo("jira", projectKey);
  }

  /** GitHub スコープを `RepositorySlug` へ解決する。Jira スコープや不正値は `AppError`。 */
  toRepositorySlug(): RepositorySlug {
    if (this.provider !== "github") {
      throw validationError(
        `${this.provider} スコープは RepositorySlug に解決できません: ${this.value}`,
      );
    }
    const slug = new RepositorySlug(this.value);
    if (!slug.isValid()) {
      throw validationError(`不正な GitHub リポジトリ指定です: ${this.value}`);
    }
    return slug;
  }

  override equals(other: ValueObject<string> | null | undefined): boolean {
    return (
      other instanceof TrackerScopeVo &&
      other.provider === this.provider &&
      other.value === this.value
    );
  }

  protected validator(value: string): boolean {
    if (typeof value !== "string") return false;
    if (this.provider === "github") return new RepositorySlug(value).isValid();
    if (this.provider === "jira") return isJiraProjectKey(value);
    return false;
  }
}

/**
 * チケット識別子。`#123`（同一リポジトリ）/ `owner/repo#123`（別リポジトリ）/ `PROJ-123`（Jira）。
 * 値は正規化された書式文字列。
 */
export class IssueKeyVo extends ValueObject<string> {
  /** 書式文字列を解析する。不正な場合は `AppError`（VALIDATION_ERROR）。 */
  static parse(text: string): IssueKeyVo {
    const key = new IssueKeyVo(text);
    if (!key.isValid()) {
      throw validationError(`不正なチケット識別子です: ${String(text)}`);
    }
    return key;
  }

  /**
   * `issueKeyPrefix` ブリッジ用の整形ヘルパ。
   * prefix あり → `<PREFIX>-<番号>`、なし＆repository あり → `<owner/repo>#<番号>`、なし → `#<番号>`。
   */
  static formatNumber(
    issueNumber: number,
    options: { issueKeyPrefix?: string; repository?: string } = {},
  ): string {
    if (!isPositiveInteger(issueNumber)) {
      throw validationError(`不正なチケット番号です: ${String(issueNumber)}`);
    }
    const { issueKeyPrefix, repository } = options;
    if (issueKeyPrefix) {
      if (!isJiraProjectKey(issueKeyPrefix)) {
        throw validationError(`不正な issueKeyPrefix です: ${issueKeyPrefix}`);
      }
      return `${issueKeyPrefix}-${issueNumber}`;
    }
    if (repository) {
      if (!new RepositorySlug(repository).isValid()) {
        throw validationError(`不正なリポジトリ指定です: ${repository}`);
      }
      return `${repository}#${issueNumber}`;
    }
    return `#${issueNumber}`;
  }

  /**
   * `issueKeyPrefix` を trim のみで受け付ける互換整形（Presenter / Logic 用）。
   * prefix あり → `<PREFIX>-<番号>`、未指定 → `#<番号>`。prefix の書式検証は行わない。
   */
  static formatWithPrefix(
    issueNumber: number,
    issueKeyPrefix?: string | null,
  ): string {
    const prefix = String(issueKeyPrefix ?? "").trim();
    return prefix
      ? `${prefix}-${issueNumber}`
      : IssueKeyVo.formatNumber(issueNumber);
  }

  /** `Refs` / `Closes` 等のキーワード付き参照を抽出する正規表現（prefix 未指定時は `#N`）。 */
  static linkedReferencePattern(issueKeyPrefix?: string | null): RegExp {
    return buildLinkedIssueReferencePattern(issueKeyPrefix);
  }

  get provider(): TrackerProvider {
    return JIRA_ISSUE_PATTERN.test(this.value) ? "jira" : "github";
  }

  /** 別リポジトリ参照の `owner/repo`。それ以外は `undefined`。 */
  get repository(): string | undefined {
    return CROSS_REPO_ISSUE_PATTERN.exec(this.value)?.[1];
  }

  /** Jira プロジェクトキー。Jira 書式以外は `undefined`。 */
  get projectKey(): string | undefined {
    return JIRA_ISSUE_PATTERN.exec(this.value)?.[1];
  }

  /** チケット番号。不正値は `AppError`。 */
  get number(): number {
    const match =
      SAME_REPO_ISSUE_PATTERN.exec(this.value) ??
      CROSS_REPO_ISSUE_PATTERN.exec(this.value) ??
      JIRA_ISSUE_PATTERN.exec(this.value);
    const num = Number(match?.[match.length - 1]);
    if (!isPositiveInteger(num)) {
      throw validationError(`不正なチケット識別子です: ${String(this.value)}`);
    }
    return num;
  }

  /** 同一リポジトリ参照（`#123`）か。 */
  isSameRepository(): boolean {
    return SAME_REPO_ISSUE_PATTERN.test(this.value);
  }

  format(): string {
    return this.value;
  }

  protected validator(value: string): boolean {
    if (typeof value !== "string") return false;
    const same = SAME_REPO_ISSUE_PATTERN.exec(value);
    if (same) return isPositiveInteger(Number(same[1]));
    const jira = JIRA_ISSUE_PATTERN.exec(value);
    if (jira) return isPositiveInteger(Number(jira[2]));
    const cross = CROSS_REPO_ISSUE_PATTERN.exec(value);
    if (cross) {
      return (
        new RepositorySlug(cross[1] as string).isValid() &&
        isPositiveInteger(Number(cross[2]))
      );
    }
    return false;
  }
}
