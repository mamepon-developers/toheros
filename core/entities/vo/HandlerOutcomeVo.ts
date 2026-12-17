import { ValueObject } from "./ValueObject.ts";

/** 許容値を列挙で検証する Handler 結果・モード区分値 VO の共通基底。 */
abstract class HandlerEnumVo<T extends string> extends ValueObject<T> {
  protected abstract allowedValues(): readonly string[];

  protected validator(value: T): boolean {
    return typeof value === "string" && this.allowedValues().includes(value);
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export const ADVANCE_PARENT_PROJECT_ACTION_VALUES = [
  "no_parent",
  "not_ready",
  "skip_no_integration_branch",
  "already_open",
  "opened_integration_pr",
  "completed_without_integration_pr",
] as const;
export type AdvanceParentProjectActionValue =
  (typeof ADVANCE_PARENT_PROJECT_ACTION_VALUES)[number];

/** AdvanceParentProjectHandler の実行結果アクション区分 VO。 */
export class AdvanceParentProjectActionVo extends HandlerEnumVo<AdvanceParentProjectActionValue> {
  static readonly NoParent = new AdvanceParentProjectActionVo("no_parent");
  static readonly NotReady = new AdvanceParentProjectActionVo("not_ready");
  static readonly SkipNoIntegrationBranch = new AdvanceParentProjectActionVo(
    "skip_no_integration_branch",
  );
  static readonly AlreadyOpen = new AdvanceParentProjectActionVo(
    "already_open",
  );
  static readonly OpenedIntegrationPr = new AdvanceParentProjectActionVo(
    "opened_integration_pr",
  );
  /** 統合ブランチ無し（または空）で統合 PR を作らず、親の進捗リンクと完了更新を行った。 */
  static readonly CompletedWithoutIntegrationPr =
    new AdvanceParentProjectActionVo("completed_without_integration_pr");

  protected allowedValues(): readonly string[] {
    return ADVANCE_PARENT_PROJECT_ACTION_VALUES;
  }
}

export const AUTO_MERGE_GATE3_OUTCOME_VALUES = [
  "skipped",
  "held",
  "merged",
  "escalated_wait",
] as const;
export type AutoMergeGate3OutcomeValue =
  (typeof AUTO_MERGE_GATE3_OUTCOME_VALUES)[number];

/** AutoMergeGate3Handler の結果区分 VO。 */
export class AutoMergeGate3OutcomeVo extends HandlerEnumVo<AutoMergeGate3OutcomeValue> {
  static readonly Skipped = new AutoMergeGate3OutcomeVo("skipped");
  static readonly Held = new AutoMergeGate3OutcomeVo("held");
  static readonly Merged = new AutoMergeGate3OutcomeVo("merged");
  static readonly EscalatedWait = new AutoMergeGate3OutcomeVo("escalated_wait");

  protected allowedValues(): readonly string[] {
    return AUTO_MERGE_GATE3_OUTCOME_VALUES;
  }
}

export const DECOMPOSE_PROJECT_OUTCOME_VALUES = [
  "skipped",
  "escalated_wait",
  "decomposed",
  "skipped_stale_state",
] as const;
export type DecomposeProjectOutcomeValue =
  (typeof DECOMPOSE_PROJECT_OUTCOME_VALUES)[number];

/** DecomposeProjectHandler の結果区分 VO。 */
export class DecomposeProjectOutcomeVo extends HandlerEnumVo<DecomposeProjectOutcomeValue> {
  static readonly Skipped = new DecomposeProjectOutcomeVo("skipped");
  static readonly EscalatedWait = new DecomposeProjectOutcomeVo(
    "escalated_wait",
  );
  static readonly Decomposed = new DecomposeProjectOutcomeVo("decomposed");
  /** 書き込み直前の再読込で前提(Open・AI ラベル・子 Issue 未起票)が崩れていたため非破壊終了した。 */
  static readonly SkippedStaleState = new DecomposeProjectOutcomeVo(
    "skipped_stale_state",
  );

  protected allowedValues(): readonly string[] {
    return DECOMPOSE_PROJECT_OUTCOME_VALUES;
  }
}

export const EVALUATE_GATE_OUTCOME_VALUES = [
  "skipped",
  "ci_failed",
  "gate2_disabled_eligible",
  "evaluated",
  "skipped_stale_state",
] as const;
export type EvaluateGateOutcomeValue =
  (typeof EVALUATE_GATE_OUTCOME_VALUES)[number];

/** EvaluateGateHandler の結果区分 VO。 */
export class EvaluateGateOutcomeVo extends HandlerEnumVo<EvaluateGateOutcomeValue> {
  static readonly Skipped = new EvaluateGateOutcomeVo("skipped");
  static readonly CiFailed = new EvaluateGateOutcomeVo("ci_failed");
  static readonly Gate2DisabledEligible = new EvaluateGateOutcomeVo(
    "gate2_disabled_eligible",
  );
  static readonly Evaluated = new EvaluateGateOutcomeVo("evaluated");
  /** 書き込み直前の再読込で前提(PR/Issue Open・AI ラベル・InReview)が崩れていたため非破壊終了した。 */
  static readonly SkippedStaleState = new EvaluateGateOutcomeVo(
    "skipped_stale_state",
  );

  protected allowedValues(): readonly string[] {
    return EVALUATE_GATE_OUTCOME_VALUES;
  }
}

export const IMPLEMENT_PREPARE_OUTCOME_VALUES = [
  "skipped",
  "escalated_wait",
  "ready",
] as const;
export type ImplementPrepareOutcomeValue =
  (typeof IMPLEMENT_PREPARE_OUTCOME_VALUES)[number];

/** ImplementHandler.prepare の結果区分 VO。 */
export class ImplementPrepareOutcomeVo extends HandlerEnumVo<ImplementPrepareOutcomeValue> {
  static readonly Skipped = new ImplementPrepareOutcomeVo("skipped");
  static readonly EscalatedWait = new ImplementPrepareOutcomeVo(
    "escalated_wait",
  );
  static readonly Ready = new ImplementPrepareOutcomeVo("ready");

  protected allowedValues(): readonly string[] {
    return IMPLEMENT_PREPARE_OUTCOME_VALUES;
  }
}

export const IMPLEMENT_OUTCOME_VALUES = [
  "skipped",
  "escalated_wait",
  "implemented",
  "skipped_stale_state",
] as const;
export type ImplementOutcomeValue = (typeof IMPLEMENT_OUTCOME_VALUES)[number];

/** ImplementHandler の終端結果区分 VO。 */
export class ImplementOutcomeVo extends HandlerEnumVo<ImplementOutcomeValue> {
  static readonly Skipped = new ImplementOutcomeVo("skipped");
  static readonly EscalatedWait = new ImplementOutcomeVo("escalated_wait");
  static readonly Implemented = new ImplementOutcomeVo("implemented");
  /** apply 時点で前提(Ready・Open・AI ラベル・lease)が崩れていたため非破壊終了した。 */
  static readonly SkippedStaleState = new ImplementOutcomeVo(
    "skipped_stale_state",
  );

  protected allowedValues(): readonly string[] {
    return IMPLEMENT_OUTCOME_VALUES;
  }
}

export const PROMOTE_RELEASE_PREPARE_OUTCOME_VALUES = [
  "skipped",
  "escalated_wait",
  "merged",
  "ready",
  "ready_direct",
] as const;
export type PromoteReleasePrepareOutcomeValue =
  (typeof PROMOTE_RELEASE_PREPARE_OUTCOME_VALUES)[number];

/** PromoteReleaseHandler.prepare の結果区分 VO。 */
export class PromoteReleasePrepareOutcomeVo extends HandlerEnumVo<PromoteReleasePrepareOutcomeValue> {
  static readonly Skipped = new PromoteReleasePrepareOutcomeVo("skipped");
  static readonly EscalatedWait = new PromoteReleasePrepareOutcomeVo(
    "escalated_wait",
  );
  static readonly Merged = new PromoteReleasePrepareOutcomeVo("merged");
  static readonly Ready = new PromoteReleasePrepareOutcomeVo("ready");
  /** 競合なし: apply が再読込・承認 SHA 検証後に直接 squashMerge する。 */
  static readonly ReadyDirect = new PromoteReleasePrepareOutcomeVo(
    "ready_direct",
  );

  protected allowedValues(): readonly string[] {
    return PROMOTE_RELEASE_PREPARE_OUTCOME_VALUES;
  }
}

export const PROMOTE_RELEASE_OUTCOME_VALUES = [
  "skipped",
  "escalated_wait",
  "merged",
  "skipped_stale_state",
] as const;
export type PromoteReleaseOutcomeValue =
  (typeof PROMOTE_RELEASE_OUTCOME_VALUES)[number];

/** PromoteReleaseHandler の終端結果区分 VO。 */
export class PromoteReleaseOutcomeVo extends HandlerEnumVo<PromoteReleaseOutcomeValue> {
  static readonly Skipped = new PromoteReleaseOutcomeVo("skipped");
  static readonly EscalatedWait = new PromoteReleaseOutcomeVo("escalated_wait");
  static readonly Merged = new PromoteReleaseOutcomeVo("merged");
  /** apply 時点で前提（PR Open・承認 SHA = head SHA・lease）が崩れていたため現在状態を維持して終了した。 */
  static readonly SkippedStaleState = new PromoteReleaseOutcomeVo(
    "skipped_stale_state",
  );

  protected allowedValues(): readonly string[] {
    return PROMOTE_RELEASE_OUTCOME_VALUES;
  }
}

export const REVISE_PR_PREPARE_OUTCOME_VALUES = [
  "skipped",
  "escalated_wait",
  "ready",
] as const;
export type RevisePrPrepareOutcomeValue =
  (typeof REVISE_PR_PREPARE_OUTCOME_VALUES)[number];

/** RevisePrHandler.prepare の結果区分 VO。 */
export class RevisePrPrepareOutcomeVo extends HandlerEnumVo<RevisePrPrepareOutcomeValue> {
  static readonly Skipped = new RevisePrPrepareOutcomeVo("skipped");
  static readonly EscalatedWait = new RevisePrPrepareOutcomeVo(
    "escalated_wait",
  );
  static readonly Ready = new RevisePrPrepareOutcomeVo("ready");

  protected allowedValues(): readonly string[] {
    return REVISE_PR_PREPARE_OUTCOME_VALUES;
  }
}

export const REVISE_PR_OUTCOME_VALUES = [
  "skipped",
  "escalated_wait",
  "revised",
  "skipped_stale_state",
] as const;
export type RevisePrOutcomeValue = (typeof REVISE_PR_OUTCOME_VALUES)[number];

/** RevisePrHandler の終端結果区分 VO。 */
export class RevisePrOutcomeVo extends HandlerEnumVo<RevisePrOutcomeValue> {
  static readonly Skipped = new RevisePrOutcomeVo("skipped");
  static readonly EscalatedWait = new RevisePrOutcomeVo("escalated_wait");
  static readonly Revised = new RevisePrOutcomeVo("revised");
  /** apply 時点で前提(InReview/InProgress・PR Open・head SHA・lease)が崩れていたため非破壊終了した。 */
  static readonly SkippedStaleState = new RevisePrOutcomeVo(
    "skipped_stale_state",
  );

  protected allowedValues(): readonly string[] {
    return REVISE_PR_OUTCOME_VALUES;
  }
}

export const TRANSLATE_README_OUTCOME_VALUES = [
  "translated",
  "unchanged",
] as const;
export type TranslateReadmeOutcomeValue =
  (typeof TRANSLATE_README_OUTCOME_VALUES)[number];

/** TranslateReadmeHandler の結果区分 VO。 */
export class TranslateReadmeOutcomeVo extends HandlerEnumVo<TranslateReadmeOutcomeValue> {
  static readonly Translated = new TranslateReadmeOutcomeVo("translated");
  static readonly Unchanged = new TranslateReadmeOutcomeVo("unchanged");

  protected allowedValues(): readonly string[] {
    return TRANSLATE_README_OUTCOME_VALUES;
  }
}

export const WRITE_SPEC_OUTCOME_VALUES = [
  "skipped",
  "deferred_blank_human_decision",
  "written",
  "skipped_stale_state",
] as const;
export type WriteSpecOutcomeValue = (typeof WRITE_SPEC_OUTCOME_VALUES)[number];

/** WriteSpecHandler の結果区分 VO。 */
export class WriteSpecOutcomeVo extends HandlerEnumVo<WriteSpecOutcomeValue> {
  static readonly Skipped = new WriteSpecOutcomeVo("skipped");
  static readonly DeferredBlankHumanDecision = new WriteSpecOutcomeVo(
    "deferred_blank_human_decision",
  );
  static readonly Written = new WriteSpecOutcomeVo("written");
  /** 書き込み直前の再読込で前提(Open・AI ラベル・Backlog)が崩れていたため非破壊終了した。 */
  static readonly SkippedStaleState = new WriteSpecOutcomeVo(
    "skipped_stale_state",
  );

  protected allowedValues(): readonly string[] {
    return WRITE_SPEC_OUTCOME_VALUES;
  }
}

export const ANTHROPIC_AUTH_MODE_VALUES = ["oidc", "api-key"] as const;
export type AnthropicAuthModeValue =
  (typeof ANTHROPIC_AUTH_MODE_VALUES)[number];

/** Anthropic 認証方式区分 VO（`oidc` / `api-key`）。 */
export class AnthropicAuthModeVo extends HandlerEnumVo<AnthropicAuthModeValue> {
  static readonly Oidc = new AnthropicAuthModeVo("oidc");
  static readonly ApiKey = new AnthropicAuthModeVo("api-key");

  protected allowedValues(): readonly string[] {
    return ANTHROPIC_AUTH_MODE_VALUES;
  }
}
