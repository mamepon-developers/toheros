import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type { SpecDecisionDto } from "../../../core/entities/dto/DecisionDto.ts";
import type {
  ClientIssueEventDto,
  GuardrailEvaluationDto,
  ReviewGateVerdictDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BodyVo,
  CountVo,
  FlagVo,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  RiskFloorVo,
  RiskImpact,
  RiskLevelValue,
  RiskSeverity,
  TextVo,
} from "../../../core/entities/vo/index.ts";
/** パス下限ルール入力（VO）。 */
export type RiskFloorInput = RiskFloorVo;
export type RiskMatrixInput = RiskMatrixDto;
export type Gate1EstimatedFileInput = {
  readonly filePath: TextVo;
  readonly changedLines?: CountVo | null;
};
export type Gate1GuardrailInput = {
  readonly enabled?: FlagVo;
  readonly requireRiskLabels?: FlagVo;
  readonly riskMatrix?: RiskMatrixInput;
  readonly maxChangedFiles?: PositiveIntVo | null;
  readonly maxChangedLines?: PositiveIntVo | null;
};
export type Gate2GuardrailInput = {
  readonly enabled?: FlagVo;
  readonly checkRiskMatrix?: FlagVo;
  readonly checkSpecAlignment?: FlagVo;
  readonly riskMatrix?: RiskMatrixInput;
  readonly maxChangedFiles?: PositiveIntVo | null;
  readonly maxChangedLines?: PositiveIntVo | null;
};
export type Gate1DecisionDto = {
  readonly eligible: boolean;
  readonly skipWithoutEscalation: boolean;
  readonly nextStatusOnReject: KanbanStatus | null;
  readonly reason: string;
};
export type AiJudgeResultInputDto = {
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly spec_aligned?: boolean | null;
};
export type SpecWriteEligibilityDto = {
  readonly eligible: boolean;
  readonly effectiveStatus: KanbanStatus | null;
  readonly syncProjectBoard: boolean;
  readonly reason: string;
};
/** `spec-decider` の生出力（未検証）。 */
export type SpecDeciderOutputInputDto = {
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly needs_human_decision?: boolean | null;
  readonly reason?: string | null;
};
export type SpecDecisionEvaluationDto = {
  readonly decision: SpecDecisionDto;
  /** `needs_human_decision: true` の場合は false（起草不可）。 */
  readonly canDraft: boolean;
};
/** 実装判定ディシジョンモデル（レイヤー 3）の生出力（未検証）。 */
export type ImplementDeciderOutputInputDto = {
  readonly impact?: string | null;
  readonly severity?: string | null;
  readonly can_implement?: boolean | null;
  readonly should_wait?: boolean | null;
  readonly touches_protected_paths?: boolean | null;
  readonly reason?: string | null;
};
export type ImplementDecisionEvaluationDto = {
  readonly action: "proceed" | "wait";
  readonly waitReason: WaitReasonCategory | null;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
  readonly reason: string;
};
export type RiskElevationResolution = {
  readonly elevated: boolean;
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
  readonly comment: string | null;
};
export interface IRiskLogic {
  /** `Low < Medium < High` の順で厳しい（高い）方を返す。 */
  mergeRiskLevels(a: RiskLevelValue, b: RiskLevelValue): RiskLevelValue;
  /** 現在のラベルと Decide の推定リスクを比較し、引き上げが必要な項目と根拠コメントを返す（引き下げはしない）。 */
  resolveRiskElevation(input: {
    readonly currentLabels: readonly LabelName[];
    readonly decidedImpact?: RiskImpact | null;
    readonly decidedSeverity?: RiskSeverity | null;
    readonly reason?: TextVo | null;
    readonly candidatePaths?: readonly TextVo[];
    readonly locale?: SupportedLocale;
  }): RiskElevationResolution;
  evaluateSpecDecision(
    output: SpecDeciderOutputInputDto,
  ): SpecDecisionEvaluationDto;
  /** レイヤー 2（Gate 1）とレイヤー 3 を安全側（厳しい方）優先で統合する。 */
  evaluateImplementDecision(input: {
    readonly gate1: Pick<Gate1DecisionDto, "eligible" | "reason">;
    readonly labels: readonly LabelName[];
    readonly decision?: ImplementDeciderOutputInputDto | null;
    readonly guardrails?: { readonly gate1?: Gate1GuardrailInput };
  }): ImplementDecisionEvaluationDto;
  normalizeImpact(raw?: string | null, fallback?: RiskLevelValue): RiskImpact;
  normalizeSeverity(
    raw?: string | null,
    fallback?: RiskLevelValue,
  ): RiskSeverity;
  deriveMinimumImpact(input: {
    readonly guardrailResult: Pick<GuardrailEvaluationDto, "passed"> &
      Partial<
        Pick<GuardrailEvaluationDto, "changedFilesCount" | "totalLinesChanged">
      >;
    readonly maxChangedFiles?: PositiveIntVo | null;
    readonly maxChangedLines?: PositiveIntVo | null;
    readonly changedPaths?: readonly TextVo[];
    readonly riskFloors?: readonly RiskFloorInput[];
  }): RiskImpact;
  /** 変更パスに一致する riskFloors の最大 Severity（一致なしは Low）。 */
  deriveMinimumSeverity(input: {
    readonly changedPaths?: readonly TextVo[];
    readonly riskFloors?: readonly RiskFloorInput[];
  }): RiskSeverity;
  maxImpact(a: RiskImpact, b: RiskImpact): RiskImpact;
  maxSeverity(a: RiskSeverity, b: RiskSeverity): RiskSeverity;
  hasLabel(labels: readonly LabelName[], target: LabelName): boolean;
  hasHumanDecisionRequiredLabel(labels: readonly LabelName[]): boolean;
  isAllowedInMatrix(
    impact: RiskImpact | null,
    severity: RiskSeverity | null,
    matrix?: RiskMatrixInput,
  ): boolean;
  formatAllowedRiskCells(
    matrix?: RiskMatrixInput,
    locale?: SupportedLocale,
  ): string;
  formatGate1Limit(
    limit: PositiveIntVo | null | undefined,
    testDirs?: readonly TextVo[],
    locale?: SupportedLocale,
  ): string;
  formatTestDirs(
    testDirs?: readonly TextVo[],
    locale?: SupportedLocale,
  ): string;
  extractRiskFromLabels(labels: readonly LabelName[]): {
    readonly impact: RiskImpact | null;
    readonly severity: RiskSeverity | null;
  };
  isIssueBodyEmptyOrCommentsOnly(body?: BodyVo | null): boolean;
  shouldDeferBlankIssueSpec(input: {
    readonly needsHumanDecision: boolean;
    readonly issueBody?: BodyVo | null;
  }): boolean;
  evaluateSpecInitialStatus(): KanbanStatus;
  evaluateGate1(
    input: {
      readonly labels: readonly LabelName[];
      readonly aiLabel?: LabelName;
      readonly guardrails?: {
        readonly gate1?: Gate1GuardrailInput;
        readonly testDirs?: readonly TextVo[];
      };
      readonly estimatedFiles?: readonly Gate1EstimatedFileInput[];
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): Gate1DecisionDto;
  evaluateGate2(
    input: {
      readonly guardrailResult: Pick<GuardrailEvaluationDto, "passed"> &
        Partial<
          Pick<
            GuardrailEvaluationDto,
            "changedFilesCount" | "totalLinesChanged" | "changedFiles"
          >
        >;
      readonly aiJudgeResult: AiJudgeResultInputDto;
      readonly guardrails?: {
        readonly gate2?: Gate2GuardrailInput;
        readonly maxChangedFiles?: PositiveIntVo | null;
        readonly maxChangedLines?: PositiveIntVo | null;
        readonly riskFloors?: readonly RiskFloorInput[];
      };
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): ReviewGateVerdictDto;
  /**
   * Gate 2 において、他の違反（ハード違反・仕様不整合・素のリスク違反）が併存せず、
   * `riskFloors` によるリスク引き上げのみが原因で `gate2.riskMatrix` 違反となる場合に該当パス一覧を返す。
   */
  resolveGate2RiskFloorMetaPaths(
    input: Parameters<IRiskLogic["evaluateGate2"]>[0],
  ): readonly TextVo[];
  evaluateSpecWriteEligibility(
    input: {
      readonly eventAction: string;
      readonly issueState: ItemStateVo;
      readonly issueBody?: BodyVo | null;
      readonly currentLabels: readonly LabelName[];
      readonly issueEvents?: readonly ClientIssueEventDto[];
      readonly aiLabel?: LabelName;
      readonly hasParent?: boolean;
      readonly subIssueCount?: number;
      readonly parentInDifferentRepository?: boolean;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): SpecWriteEligibilityDto;
}
