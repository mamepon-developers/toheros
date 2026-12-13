import type {
  ClientIssueEventDto,
  GuardrailEvaluationDto,
  ReviewGateVerdictDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  CountVo,
  FlagVo,
  Gate1ConfigPlain,
  Gate1ConfigVo,
  Gate2ConfigPlain,
  Gate2ConfigVo,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  RiskImpact,
  RiskLevelValue,
  RiskMatrixPlain,
  RiskSeverity,
  TextVo,
} from "../../../core/entities/vo/index.ts";
export type RiskMatrixInput = RiskMatrixDto | RiskMatrixPlain;
export type Gate1EstimatedFileInput =
  | TextVo
  | string
  | {
      readonly filePath: TextVo | string;
      readonly changedLines?: CountVo | number;
    };
export type Gate1GuardrailInput =
  | Gate1ConfigVo
  | (Omit<
      Partial<Gate1ConfigPlain>,
      | "enabled"
      | "requireRiskLabels"
      | "riskMatrix"
      | "maxChangedFiles"
      | "maxChangedLines"
    > & {
      readonly enabled?: FlagVo | boolean;
      readonly requireRiskLabels?: FlagVo | boolean;
      readonly riskMatrix?: RiskMatrixInput;
      readonly maxChangedFiles?: PositiveIntVo | number | null;
      readonly maxChangedLines?: PositiveIntVo | number | null;
    });
export type Gate2GuardrailInput =
  | Gate2ConfigVo
  | (Omit<
      Partial<Gate2ConfigPlain>,
      | "enabled"
      | "checkRiskMatrix"
      | "checkSpecAlignment"
      | "riskMatrix"
      | "maxChangedFiles"
      | "maxChangedLines"
    > & {
      readonly enabled?: FlagVo | boolean;
      readonly checkRiskMatrix?: FlagVo | boolean;
      readonly checkSpecAlignment?: FlagVo | boolean;
      readonly riskMatrix?: RiskMatrixInput;
      readonly maxChangedFiles?: PositiveIntVo | number | null;
      readonly maxChangedLines?: PositiveIntVo | number | null;
    });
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
export interface IRiskLogic {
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
    readonly maxChangedFiles?: PositiveIntVo | number | null;
    readonly maxChangedLines?: PositiveIntVo | number | null;
  }): RiskImpact;
  maxImpact(a: RiskImpact, b: RiskImpact): RiskImpact;
  hasLabel(
    labels: readonly (LabelName | string)[],
    target: LabelName | string,
  ): boolean;
  hasHumanDecisionRequiredLabel(
    labels: readonly (LabelName | string)[],
  ): boolean;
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
    limit: PositiveIntVo | number | null | undefined,
    testDirs?: readonly (TextVo | string)[],
    locale?: SupportedLocale,
  ): string;
  formatTestDirs(
    testDirs?: readonly (TextVo | string)[],
    locale?: SupportedLocale,
  ): string;
  extractRiskFromLabels(labels: readonly (LabelName | string)[]): {
    readonly impact: RiskImpact | null;
    readonly severity: RiskSeverity | null;
  };
  isIssueBodyEmptyOrCommentsOnly(body?: string | null): boolean;
  shouldDeferBlankIssueSpec(input: {
    readonly needsHumanDecision: boolean;
    readonly issueBody?: string | null;
  }): boolean;
  evaluateSpecInitialStatus(): KanbanStatus;
  evaluateGate1(
    input: {
      readonly labels: readonly (LabelName | string)[];
      readonly aiLabel?: LabelName | string;
      readonly guardrails?: {
        readonly gate1?: Gate1GuardrailInput;
        readonly testDirs?: readonly (TextVo | string)[];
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
            "changedFilesCount" | "totalLinesChanged"
          >
        >;
      readonly aiJudgeResult: AiJudgeResultInputDto;
      readonly guardrails?: {
        readonly gate2?: Gate2GuardrailInput;
        readonly maxChangedFiles?: PositiveIntVo | number | null;
        readonly maxChangedLines?: PositiveIntVo | number | null;
      };
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): ReviewGateVerdictDto;
  evaluateSpecWriteEligibility(
    input: {
      readonly eventAction: string;
      readonly issueState: ItemStateVo | string;
      readonly issueBody?: string | null;
      readonly currentLabels: readonly (LabelName | string)[];
      readonly issueEvents?: readonly ClientIssueEventDto[];
      readonly aiLabel?: LabelName | string;
      readonly hasParent?: boolean;
      readonly subIssueCount?: number;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): SpecWriteEligibilityDto;
}
