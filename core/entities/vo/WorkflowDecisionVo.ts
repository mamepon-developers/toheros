import {
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
} from "../constants/LabelsConst.ts";
import { StructVo } from "./StructVo.ts";
import { TextVo } from "./TextVo.ts";
import { ValueObject } from "./ValueObject.ts";
import type { RiskImpact, RiskSeverity } from "./WorkflowDomainVo.ts";

/** 許容値を列挙で検証する文字列区分値 VO の共通基底。 */
abstract class WorkflowEnumVo<T extends string> extends ValueObject<T> {
  protected abstract allowedValues(): readonly string[];

  protected validator(value: T): boolean {
    return typeof value === "string" && this.allowedValues().includes(value);
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const GATE3_REASON_CODE_VALUES = [
  "ok",
  "disabled",
  "missing_ai_label",
  "missing_eligible_label",
  "blocked_label",
  "wait_label",
  "missing_risk_labels",
  "risk_not_allowed",
  "too_many_files",
  "too_many_lines",
  "protected_path_changed",
  "ci_not_success",
  "not_mergeable",
  "dirty",
  "unresolved_review_comments",
  "parent_project_pr",
  "project_child_pr",
  "release_candidate_pr",
] as const;
export type Gate3ReasonCodeValue = (typeof GATE3_REASON_CODE_VALUES)[number];

/** Gate 3（自動マージ）判定理由コード VO（全 17 種）。 */
export class Gate3ReasonCodeVo extends WorkflowEnumVo<Gate3ReasonCodeValue> {
  static readonly Ok = new Gate3ReasonCodeVo("ok");
  static readonly Disabled = new Gate3ReasonCodeVo("disabled");
  static readonly MissingAiLabel = new Gate3ReasonCodeVo("missing_ai_label");
  static readonly MissingEligibleLabel = new Gate3ReasonCodeVo(
    "missing_eligible_label",
  );
  static readonly BlockedLabel = new Gate3ReasonCodeVo("blocked_label");
  static readonly WaitLabel = new Gate3ReasonCodeVo("wait_label");
  static readonly MissingRiskLabels = new Gate3ReasonCodeVo(
    "missing_risk_labels",
  );
  static readonly RiskNotAllowed = new Gate3ReasonCodeVo("risk_not_allowed");
  static readonly TooManyFiles = new Gate3ReasonCodeVo("too_many_files");
  static readonly TooManyLines = new Gate3ReasonCodeVo("too_many_lines");
  static readonly ProtectedPathChanged = new Gate3ReasonCodeVo(
    "protected_path_changed",
  );
  static readonly CiNotSuccess = new Gate3ReasonCodeVo("ci_not_success");
  static readonly NotMergeable = new Gate3ReasonCodeVo("not_mergeable");
  static readonly Dirty = new Gate3ReasonCodeVo("dirty");
  static readonly UnresolvedReviewComments = new Gate3ReasonCodeVo(
    "unresolved_review_comments",
  );
  static readonly ParentProjectPr = new Gate3ReasonCodeVo("parent_project_pr");
  static readonly ProjectChildPr = new Gate3ReasonCodeVo("project_child_pr");
  static readonly ReleaseCandidatePr = new Gate3ReasonCodeVo(
    "release_candidate_pr",
  );

  protected allowedValues(): readonly string[] {
    return GATE3_REASON_CODE_VALUES;
  }
}

export const MERGE_CONFLICT_ACTION_VALUES = [
  "merge_direct",
  "rebase_and_merge",
  "escalate_wait",
] as const;
export type MergeConflictActionValue =
  (typeof MERGE_CONFLICT_ACTION_VALUES)[number];

/** PR マージ時のコンフリクト対応区分 VO。 */
export class MergeConflictActionVo extends WorkflowEnumVo<MergeConflictActionValue> {
  static readonly MergeDirect = new MergeConflictActionVo("merge_direct");
  static readonly RebaseAndMerge = new MergeConflictActionVo(
    "rebase_and_merge",
  );
  static readonly EscalateWait = new MergeConflictActionVo("escalate_wait");

  protected allowedValues(): readonly string[] {
    return MERGE_CONFLICT_ACTION_VALUES;
  }
}

export const PROJECT_INTEGRATION_ACTION_VALUES = [
  "skip_no_integration_branch",
  "already_open",
  "open_integration_pr",
  "complete_without_integration_branch",
] as const;
export type ProjectIntegrationActionValue =
  (typeof PROJECT_INTEGRATION_ACTION_VALUES)[number];

/** 親 Project 統合 PR 進行区分 VO。 */
export class ProjectIntegrationActionVo extends WorkflowEnumVo<ProjectIntegrationActionValue> {
  static readonly SkipNoIntegrationBranch = new ProjectIntegrationActionVo(
    "skip_no_integration_branch",
  );
  static readonly AlreadyOpen = new ProjectIntegrationActionVo("already_open");
  static readonly OpenIntegrationPr = new ProjectIntegrationActionVo(
    "open_integration_pr",
  );
  static readonly CompleteWithoutIntegrationBranch =
    new ProjectIntegrationActionVo("complete_without_integration_branch");

  protected allowedValues(): readonly string[] {
    return PROJECT_INTEGRATION_ACTION_VALUES;
  }
}

export const LABEL_PREFIX_VALUES = [
  LABEL_PREFIX_STATUS,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
] as const;
export type LabelPrefixValue = (typeof LABEL_PREFIX_VALUES)[number];

/** カンバン同期で扱うラベルプレフィックス VO（`status:` / `impact:` / `severity:`）。 */
export class LabelPrefixVo extends WorkflowEnumVo<LabelPrefixValue> {
  static readonly Status = new LabelPrefixVo(LABEL_PREFIX_STATUS);
  static readonly Impact = new LabelPrefixVo(LABEL_PREFIX_IMPACT);
  static readonly Severity = new LabelPrefixVo(LABEL_PREFIX_SEVERITY);

  protected allowedValues(): readonly string[] {
    return LABEL_PREFIX_VALUES;
  }
}

export interface GitAuthorPlain {
  readonly name: string;
  readonly email: string;
}

export interface GitAuthorMembers {
  readonly name: TextVo;
  readonly email: TextVo;
  readonly [key: string]: ValueObject<unknown>;
}

/** Git コミット作成者 VO（名前とメールアドレスがともに非空のときのみ有効）。 */
export class GitAuthorVo extends StructVo<GitAuthorMembers> {
  static readonly DEFAULT_BOT = GitAuthorVo.of(
    "toheros-bot",
    "toheros-bot@users.noreply.github.com",
  );

  static of(name: string, email: string): GitAuthorVo {
    return new GitAuthorVo({
      name: new TextVo(name),
      email: new TextVo(email),
    });
  }

  static fromPlain(
    raw?: { readonly name?: unknown; readonly email?: unknown } | null,
  ): GitAuthorVo | null {
    if (!raw || typeof raw.name !== "string" || typeof raw.email !== "string")
      return null;
    const author = GitAuthorVo.of(raw.name, raw.email);
    return author.isValid() ? author : null;
  }

  protected override validator(members: GitAuthorMembers): boolean {
    return (
      super.validator(members) &&
      members.name.getValue().trim().length > 0 &&
      members.email.getValue().trim().length > 0
    );
  }

  get name(): TextVo {
    return this.value.name;
  }

  get email(): TextVo {
    return this.value.email;
  }

  toPlain(): GitAuthorPlain {
    return {
      name: this.name.getValue(),
      email: this.email.getValue(),
    };
  }
}

export interface RiskPairMembers {
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly [key: string]: ValueObject<unknown>;
}

/** Impact × Severity の組 VO。 */
export class RiskPairVo extends StructVo<RiskPairMembers> {
  static of(impact: RiskImpact, severity: RiskSeverity): RiskPairVo {
    return new RiskPairVo({ impact, severity });
  }

  get impact(): RiskImpact {
    return this.value.impact;
  }

  get severity(): RiskSeverity {
    return this.value.severity;
  }
}

export const CHILD_DISCOVERY_REJECTION_VALUES = [
  "unregistered",
  "unreadable",
] as const;
export type ChildDiscoveryRejectionValue =
  (typeof CHILD_DISCOVERY_REJECTION_VALUES)[number];

/** 子リポジトリからの起票を拒否する理由 VO。 */
export class ChildDiscoveryRejectionVo extends WorkflowEnumVo<ChildDiscoveryRejectionValue> {
  static readonly Unregistered = new ChildDiscoveryRejectionVo("unregistered");
  static readonly Unreadable = new ChildDiscoveryRejectionVo("unreadable");

  protected allowedValues(): readonly string[] {
    return CHILD_DISCOVERY_REJECTION_VALUES;
  }
}

export const DISCOVERY_LIMIT_KEY_VALUES = [
  "loop.maxOpenAiBacklogIssues",
  "loop.discoveredFromChildren.maxOpenPerChild",
  "loop.discoveredFromChildren.maxOpenTotal",
] as const;
export type DiscoveryLimitKeyValue =
  (typeof DISCOVERY_LIMIT_KEY_VALUES)[number];

/** 子から親への起票上限の設定キー名 VO。 */
export class DiscoveryLimitKeyVo extends WorkflowEnumVo<DiscoveryLimitKeyValue> {
  static readonly ChildMaxOpenAiBacklogIssues = new DiscoveryLimitKeyVo(
    "loop.maxOpenAiBacklogIssues",
  );
  static readonly ParentMaxOpenPerChild = new DiscoveryLimitKeyVo(
    "loop.discoveredFromChildren.maxOpenPerChild",
  );
  static readonly ParentMaxOpenTotal = new DiscoveryLimitKeyVo(
    "loop.discoveredFromChildren.maxOpenTotal",
  );

  protected allowedValues(): readonly string[] {
    return DISCOVERY_LIMIT_KEY_VALUES;
  }
}
