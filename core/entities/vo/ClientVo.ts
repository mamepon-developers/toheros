import {
  TRUSTED_AUTHOR_ASSOCIATIONS,
  TRUSTED_COLLABORATOR_PERMISSIONS,
} from "../constants/WorkflowDefaultsConst.ts";
import type { Nullable } from "./NullableVo.ts";
import { TextVo } from "./TextVo.ts";
import { ValueObject } from "./ValueObject.ts";

export const ITEM_STATE_VALUES = ["open", "closed"] as const;
export type ItemStateValue = (typeof ITEM_STATE_VALUES)[number];

/** トラッカー非依存の Issue / Pull Request 開閉状態 VO（`open` / `closed`）。 */
export class ItemStateVo extends ValueObject<ItemStateValue> {
  static readonly Open = new ItemStateVo("open");
  static readonly Closed = new ItemStateVo("closed");

  static from(raw?: unknown): ItemStateVo {
    if (raw instanceof ItemStateVo) return raw;
    return String(raw ?? "open")
      .trim()
      .toLowerCase() === "closed"
      ? ItemStateVo.Closed
      : ItemStateVo.Open;
  }

  protected validator(value: ItemStateValue): boolean {
    return (
      typeof value === "string" &&
      (ITEM_STATE_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const ISSUE_STATE_FILTER_VALUES = ["open", "closed", "all"] as const;
export type IssueStateFilterValue = (typeof ISSUE_STATE_FILTER_VALUES)[number];

/** Issue 一覧取得時の状態フィルタ VO（`open` / `closed` / `all`）。 */
export class IssueStateFilterVo extends ValueObject<IssueStateFilterValue> {
  static readonly Open = new IssueStateFilterVo("open");
  static readonly Closed = new IssueStateFilterVo("closed");
  static readonly All = new IssueStateFilterVo("all");

  protected validator(value: IssueStateFilterValue): boolean {
    return (
      typeof value === "string" &&
      (ISSUE_STATE_FILTER_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const BRANCH_CREATE_RESULT_VALUES = ["created", "exists"] as const;
export type BranchCreateResultValue =
  (typeof BRANCH_CREATE_RESULT_VALUES)[number];

/** リモートブランチ作成結果 VO（`created` / `exists`）。 */
export class BranchCreateResultVo extends ValueObject<BranchCreateResultValue> {
  static readonly Created = new BranchCreateResultVo("created");
  static readonly Exists = new BranchCreateResultVo("exists");

  protected validator(value: BranchCreateResultValue): boolean {
    return (
      typeof value === "string" &&
      (BRANCH_CREATE_RESULT_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const LABEL_TARGET_VALUES = ["issue", "pull_request"] as const;
export type LabelTargetValue = (typeof LABEL_TARGET_VALUES)[number];

/** ラベル付与対象種別 VO（`issue` / `pull_request`）。 */
export class LabelTargetVo extends ValueObject<LabelTargetValue> {
  static readonly Issue = new LabelTargetVo("issue");
  static readonly PullRequest = new LabelTargetVo("pull_request");

  protected validator(value: LabelTargetValue): boolean {
    return (
      typeof value === "string" &&
      (LABEL_TARGET_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

const HEX_COLOR_PATTERN = /^[0-9a-fA-F]{6}$/;

/** ラベル定義用の 6 桁 16 進カラーコード VO（`#` なし、例: `5319e7`）。 */
export class LabelColorVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    return typeof value === "string" && HEX_COLOR_PATTERN.test(value);
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

abstract class StringEnumVo<T extends string> extends ValueObject<T> {
  protected abstract allowedValues(): readonly string[];

  protected validator(value: T): boolean {
    return typeof value === "string" && this.allowedValues().includes(value);
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

function matchEnum<T extends string>(
  raw: unknown,
  values: readonly T[],
  fallback: T,
  mode: "upper" | "lower" | "ci",
): T {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return fallback;
  if (mode === "ci") {
    const lower = s.toLowerCase();
    return values.find((v) => v.toLowerCase() === lower) ?? fallback;
  }
  const norm = mode === "upper" ? s.toUpperCase() : s.toLowerCase();
  return (values as readonly string[]).includes(norm) ? (norm as T) : fallback;
}

function enumFrom<T extends string, V extends StringEnumVo<T>>(
  Ctor: new (value: T) => V,
  values: readonly T[],
  fallback: T,
  mode: "upper" | "lower" | "ci",
): (raw?: unknown) => V {
  return (raw?: unknown): V =>
    raw instanceof Ctor
      ? raw
      : new Ctor(matchEnum(raw, values, fallback, mode));
}

function enumFromNullable<V>(
  Ctor: abstract new (v: never) => V,
  parse: (raw?: unknown) => V,
  blankAsNull = false,
): (raw?: unknown) => Nullable<V> {
  return (raw?: unknown): Nullable<V> => {
    if (raw === null || raw === undefined) return null;
    if (raw instanceof Ctor) return raw;
    if (typeof raw !== "string") return null;
    if (blankAsNull && !raw.trim()) return null;
    return parse(raw);
  };
}

export const AUTHOR_ASSOCIATION_VALUES = [
  "OWNER",
  "MEMBER",
  "COLLABORATOR",
  "CONTRIBUTOR",
  "FIRST_TIME_CONTRIBUTOR",
  "FIRST_TIMER",
  "MANNEQUIN",
  "NONE",
  "UNKNOWN",
] as const;
export type AuthorAssociationValue = (typeof AUTHOR_ASSOCIATION_VALUES)[number];

/** トラッカーの作成者関連区分 VO（`OWNER` / `MEMBER` / `COLLABORATOR` 等、未知値は `UNKNOWN`）。 */
export class AuthorAssociationVo extends StringEnumVo<AuthorAssociationValue> {
  static readonly Owner = new AuthorAssociationVo("OWNER");
  static readonly Member = new AuthorAssociationVo("MEMBER");
  static readonly Collaborator = new AuthorAssociationVo("COLLABORATOR");
  static readonly Contributor = new AuthorAssociationVo("CONTRIBUTOR");
  static readonly None = new AuthorAssociationVo("NONE");
  static readonly Unknown = new AuthorAssociationVo("UNKNOWN");
  static readonly from = enumFrom(
    AuthorAssociationVo,
    AUTHOR_ASSOCIATION_VALUES,
    "UNKNOWN",
    "upper",
  );
  static readonly fromNullable = enumFromNullable(
    AuthorAssociationVo,
    AuthorAssociationVo.from,
  );
  isTrusted(trusted: readonly string[] = TRUSTED_AUTHOR_ASSOCIATIONS): boolean {
    return trusted.some((t) => t.trim().toUpperCase() === this.value);
  }
  protected allowedValues(): readonly string[] {
    return AUTHOR_ASSOCIATION_VALUES;
  }
}

export const COLLABORATOR_PERMISSION_VALUES = [
  "admin",
  "maintain",
  "write",
  "triage",
  "read",
  "none",
  "unknown",
] as const;
export type CollaboratorPermissionValue =
  (typeof COLLABORATOR_PERMISSION_VALUES)[number];

/** リポジトリコラボレータ権限区分 VO（`admin` / `maintain` / `write` / `triage` / `read` / `none`、未知値は `unknown`）。 */
export class CollaboratorPermissionVo extends StringEnumVo<CollaboratorPermissionValue> {
  static readonly Admin = new CollaboratorPermissionVo("admin");
  static readonly Maintain = new CollaboratorPermissionVo("maintain");
  static readonly Write = new CollaboratorPermissionVo("write");
  static readonly None = new CollaboratorPermissionVo("none");
  static readonly Unknown = new CollaboratorPermissionVo("unknown");
  static readonly from = enumFrom(
    CollaboratorPermissionVo,
    COLLABORATOR_PERMISSION_VALUES,
    "unknown",
    "lower",
  );
  static readonly fromNullable = enumFromNullable(
    CollaboratorPermissionVo,
    CollaboratorPermissionVo.from,
  );
  isTrusted(
    trusted: readonly string[] = TRUSTED_COLLABORATOR_PERMISSIONS,
  ): boolean {
    return trusted.some((t) => t.trim().toLowerCase() === this.value);
  }
  protected allowedValues(): readonly string[] {
    return COLLABORATOR_PERMISSION_VALUES;
  }
}

export const PULL_REQUEST_MERGEABLE_STATE_VALUES = [
  "clean",
  "dirty",
  "behind",
  "blocked",
  "unstable",
  "draft",
  "has_hooks",
  "unknown",
] as const;
export type PullRequestMergeableStateValue =
  (typeof PULL_REQUEST_MERGEABLE_STATE_VALUES)[number];

/** Pull Request のマージ可否詳細状態 VO（`clean` / `dirty` / `behind` 等、未知値は `unknown`）。 */
export class PullRequestMergeableStateVo extends StringEnumVo<PullRequestMergeableStateValue> {
  static readonly Clean = new PullRequestMergeableStateVo("clean");
  static readonly Dirty = new PullRequestMergeableStateVo("dirty");
  static readonly Behind = new PullRequestMergeableStateVo("behind");
  static readonly Unknown = new PullRequestMergeableStateVo("unknown");
  static readonly from = enumFrom(
    PullRequestMergeableStateVo,
    PULL_REQUEST_MERGEABLE_STATE_VALUES,
    "unknown",
    "lower",
  );
  static readonly fromNullable = enumFromNullable(
    PullRequestMergeableStateVo,
    PullRequestMergeableStateVo.from,
  );
  isDirty(): boolean {
    return this.value === "dirty";
  }
  requiresRebase(): boolean {
    return this.value === "dirty" || this.value === "behind";
  }
  protected allowedValues(): readonly string[] {
    return PULL_REQUEST_MERGEABLE_STATE_VALUES;
  }
}

export const PULL_REQUEST_REVIEW_STATE_VALUES = [
  "APPROVED",
  "CHANGES_REQUESTED",
  "COMMENTED",
  "DISMISSED",
  "PENDING",
  "UNKNOWN",
] as const;
export type PullRequestReviewStateValue =
  (typeof PULL_REQUEST_REVIEW_STATE_VALUES)[number];

/** Pull Request レビュー状態 VO（`APPROVED` / `CHANGES_REQUESTED` 等、未知値は `UNKNOWN`）。 */
export class PullRequestReviewStateVo extends StringEnumVo<PullRequestReviewStateValue> {
  static readonly Approved = new PullRequestReviewStateVo("APPROVED");
  static readonly ChangesRequested = new PullRequestReviewStateVo(
    "CHANGES_REQUESTED",
  );
  static readonly Commented = new PullRequestReviewStateVo("COMMENTED");
  static readonly Dismissed = new PullRequestReviewStateVo("DISMISSED");
  static readonly Pending = new PullRequestReviewStateVo("PENDING");
  static readonly Unknown = new PullRequestReviewStateVo("UNKNOWN");
  static readonly from = enumFrom(
    PullRequestReviewStateVo,
    PULL_REQUEST_REVIEW_STATE_VALUES,
    "UNKNOWN",
    "upper",
  );
  static readonly fromNullable = enumFromNullable(
    PullRequestReviewStateVo,
    PullRequestReviewStateVo.from,
  );
  protected allowedValues(): readonly string[] {
    return PULL_REQUEST_REVIEW_STATE_VALUES;
  }
}

export const CLIENT_ACTOR_TYPE_VALUES = [
  "User",
  "Bot",
  "Organization",
  "Mannequin",
  "Unknown",
] as const;
export type ClientActorTypeValue = (typeof CLIENT_ACTOR_TYPE_VALUES)[number];

/** トラッカー上のアクター種別 VO（`User` / `Bot` / `Organization` / `Mannequin`、未知値は `Unknown`）。 */
export class ClientActorTypeVo extends StringEnumVo<ClientActorTypeValue> {
  static readonly User = new ClientActorTypeVo("User");
  static readonly Bot = new ClientActorTypeVo("Bot");
  static readonly Organization = new ClientActorTypeVo("Organization");
  static readonly Mannequin = new ClientActorTypeVo("Mannequin");
  static readonly Unknown = new ClientActorTypeVo("Unknown");
  static readonly from = enumFrom(
    ClientActorTypeVo,
    CLIENT_ACTOR_TYPE_VALUES,
    "Unknown",
    "ci",
  );
  static readonly fromNullable = enumFromNullable(
    ClientActorTypeVo,
    ClientActorTypeVo.from,
  );
  isBot(): boolean {
    return this.value === "Bot";
  }
  protected allowedValues(): readonly string[] {
    return CLIENT_ACTOR_TYPE_VALUES;
  }
}

export const EVENT_ACTION_VALUES = [
  "opened",
  "edited",
  "closed",
  "reopened",
  "labeled",
  "unlabeled",
  "submitted",
  "dismissed",
  "synchronize",
  "ready_for_review",
  "converted_to_draft",
  "created",
  "deleted",
  "completed",
  "unknown",
] as const;
export type EventActionValue = (typeof EVENT_ACTION_VALUES)[number];

/** Webhook イベントの `action` 区分 VO（`opened` / `labeled` / `submitted` 等、未知値は `unknown`）。 */
export class EventActionVo extends StringEnumVo<EventActionValue> {
  static readonly Opened = new EventActionVo("opened");
  static readonly Closed = new EventActionVo("closed");
  static readonly Labeled = new EventActionVo("labeled");
  static readonly Unlabeled = new EventActionVo("unlabeled");
  static readonly Submitted = new EventActionVo("submitted");
  static readonly Synchronize = new EventActionVo("synchronize");
  static readonly Completed = new EventActionVo("completed");
  static readonly Unknown = new EventActionVo("unknown");
  static readonly from = enumFrom(
    EventActionVo,
    EVENT_ACTION_VALUES,
    "unknown",
    "lower",
  );
  static readonly fromNullable = enumFromNullable(
    EventActionVo,
    EventActionVo.from,
    true,
  );
  protected allowedValues(): readonly string[] {
    return EVENT_ACTION_VALUES;
  }
}

export const HEAD_CI_STATE_VALUES = ["succeeded", "pending", "failed"] as const;
export type HeadCiStateValue = (typeof HEAD_CI_STATE_VALUES)[number];

/** PR ヘッドコミットの CI 集約状態 VO（`succeeded` / `pending` / `failed`）。 */
export class HeadCiStateVo extends StringEnumVo<HeadCiStateValue> {
  static readonly Succeeded = new HeadCiStateVo("succeeded");
  static readonly Pending = new HeadCiStateVo("pending");
  static readonly Failed = new HeadCiStateVo("failed");
  static readonly from = enumFrom(
    HeadCiStateVo,
    HEAD_CI_STATE_VALUES,
    "failed",
    "lower",
  );
  static readonly fromNullable = enumFromNullable(
    HeadCiStateVo,
    HeadCiStateVo.from,
    true,
  );
  protected allowedValues(): readonly string[] {
    return HEAD_CI_STATE_VALUES;
  }
}

export const ISSUE_EVENT_TYPE_VALUES = [
  "labeled",
  "unlabeled",
  "closed",
  "reopened",
  "assigned",
  "unassigned",
  "milestoned",
  "demilestoned",
  "renamed",
  "locked",
  "unlocked",
  "transferred",
  "referenced",
  "cross-referenced",
  "connected",
  "disconnected",
  "unknown",
] as const;
export type IssueEventTypeValue = (typeof ISSUE_EVENT_TYPE_VALUES)[number];

/** Issue タイムラインのイベント種別 VO（`labeled` / `unlabeled` / `closed` 等、未知値は `unknown`）。 */
export class IssueEventTypeVo extends StringEnumVo<IssueEventTypeValue> {
  static readonly Labeled = new IssueEventTypeVo("labeled");
  static readonly Unlabeled = new IssueEventTypeVo("unlabeled");
  static readonly Closed = new IssueEventTypeVo("closed");
  static readonly Reopened = new IssueEventTypeVo("reopened");
  static readonly Unknown = new IssueEventTypeVo("unknown");
  static readonly from = enumFrom(
    IssueEventTypeVo,
    ISSUE_EVENT_TYPE_VALUES,
    "unknown",
    "lower",
  );
  static readonly fromNullable = enumFromNullable(
    IssueEventTypeVo,
    IssueEventTypeVo.from,
    true,
  );
  protected allowedValues(): readonly string[] {
    return ISSUE_EVENT_TYPE_VALUES;
  }
}

export type ClientActorPlain = {
  readonly login: string | null;
  readonly type: string | null;
};

export type ClientActorMembers = {
  readonly login: Nullable<TextVo>;
  readonly type: Nullable<ClientActorTypeVo>;
};

/** トラッカー上のアクター（作成者・投稿者）を表す不変構造体 VO。 */
export class ClientActorVo extends ValueObject<ClientActorMembers> {
  constructor(members: ClientActorMembers) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({ ...members })
        : members) as ClientActorMembers,
    );
  }

  static fromPlain(
    raw?: {
      readonly login?: string | null;
      readonly type?: string | null;
    } | null,
  ): ClientActorVo | null {
    if (raw === null || raw === undefined || typeof raw !== "object")
      return null;
    return new ClientActorVo({
      login:
        raw.login === null || raw.login === undefined
          ? null
          : new TextVo(String(raw.login)),
      type: ClientActorTypeVo.fromNullable(raw.type),
    });
  }

  protected validator(members: ClientActorMembers): boolean {
    if (
      typeof members !== "object" ||
      members === null ||
      Array.isArray(members)
    )
      return false;
    const keys = Object.keys(members);
    if (keys.length !== 2 || !("login" in members) || !("type" in members))
      return false;
    const okLogin = (v: Nullable<TextVo>): boolean =>
      v === null || (v instanceof TextVo && v.isValid());
    const okType = (v: Nullable<ClientActorTypeVo>): boolean =>
      v === null || (v instanceof ClientActorTypeVo && v.isValid());
    return okLogin(members.login) && okType(members.type);
  }

  override equals(
    other: ValueObject<ClientActorMembers> | null | undefined,
  ): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const a = this.value,
      b = other.getValue();
    if (
      typeof a !== "object" ||
      a === null ||
      typeof b !== "object" ||
      b === null
    )
      return false;
    const eqLogin = (x: Nullable<TextVo>, y: Nullable<TextVo>): boolean =>
      x === null || y === null ? x === y : x.equals(y);
    const eqType = (
      x: Nullable<ClientActorTypeVo>,
      y: Nullable<ClientActorTypeVo>,
    ): boolean => (x === null || y === null ? x === y : x.equals(y));
    return eqLogin(a.login, b.login) && eqType(a.type, b.type);
  }

  get login(): Nullable<TextVo> {
    return this.value.login;
  }

  get type(): Nullable<ClientActorTypeVo> {
    return this.value.type;
  }

  toPlain(): ClientActorPlain {
    return {
      login: this.login?.getValue() ?? null,
      type: this.type?.getValue() ?? null,
    };
  }
}
