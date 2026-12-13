import { inject, injectable } from "inversify";
import {
  DEFAULT_AI_LABEL,
  LABEL_HUMAN_DECISION_REQUIRED,
  SPEC_GENERATED_MARKER,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type { ReviewGateVerdictDto } from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import type { RiskLevelValue } from "../../../core/entities/vo/index.ts";
import {
  DEFAULT_RISK_MATRIX_DTO,
  FlagVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  RISK_LEVEL_VALUES,
  RiskImpact,
  RiskMatrixVo,
  RiskSeverity,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  Gate1DecisionDto,
  ImplementDecisionEvaluationDto,
  IRiskLogic,
  RiskMatrixInput,
  SpecDecisionEvaluationDto,
  SpecWriteEligibilityDto,
} from "../interfaces/IRiskLogic.ts";

const strOf = (l: LabelName | string): string =>
  l instanceof LabelName ? l.getValue() : String(l);
const unwrapBool = (v: FlagVo | boolean | undefined): boolean | undefined =>
  v instanceof FlagVo ? v.getValue() : v;
const cellAllowed = (
  matrix: RiskMatrixInput,
  impact: RiskLevelValue,
  severity: RiskLevelValue,
): boolean =>
  matrix instanceof RiskMatrixVo
    ? matrix.isAllowed(impact, severity)
    : Boolean(matrix[impact]?.[severity]);
const parseLevel = (
  raw: string | null | undefined,
  fb: RiskLevelValue,
): RiskLevelValue => {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  return v === "low"
    ? "Low"
    : v === "medium"
      ? "Medium"
      : v === "high"
        ? "High"
        : fb;
};

const toLimit = (
  v: PositiveIntVo | number | null | undefined,
): number | null => {
  const n = v instanceof PositiveIntVo ? v.getValue() : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 1 ? n : null;
};

@injectable()
export class RiskLogic implements IRiskLogic {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
  ) {}
  normalizeImpact(
    raw?: string | null,
    fallback: RiskLevelValue = "Medium",
  ): RiskImpact {
    return new RiskImpact(parseLevel(raw, fallback));
  }
  normalizeSeverity(
    raw?: string | null,
    fallback: RiskLevelValue = "Medium",
  ): RiskSeverity {
    return new RiskSeverity(parseLevel(raw, fallback));
  }
  deriveMinimumImpact({
    guardrailResult,
    maxChangedFiles,
    maxChangedLines,
  }: Parameters<IRiskLogic["deriveMinimumImpact"]>[0]): RiskImpact {
    const maxFiles = toLimit(maxChangedFiles),
      maxLines = toLimit(maxChangedLines),
      files = guardrailResult?.changedFilesCount?.getValue(),
      lines = guardrailResult?.totalLinesChanged?.getValue(),
      violated = guardrailResult?.passed?.getValue() === false,
      overFiles =
        maxFiles !== null && typeof files === "number" && files > maxFiles,
      overLines =
        maxLines !== null && typeof lines === "number" && lines > maxLines;
    return new RiskImpact(violated || overFiles || overLines ? "High" : "Low");
  }
  maxImpact(a: RiskImpact, b: RiskImpact): RiskImpact {
    return RISK_LEVEL_VALUES.indexOf(b.getValue()) >
      RISK_LEVEL_VALUES.indexOf(a.getValue())
      ? b
      : a;
  }
  hasLabel(
    labels: readonly (LabelName | string)[],
    target: LabelName | string,
  ): boolean {
    const t = (strOf(target).trim() || DEFAULT_AI_LABEL).toLowerCase();
    return labels.some((l) => strOf(l).trim().toLowerCase() === t);
  }
  hasHumanDecisionRequiredLabel(
    labels: readonly (LabelName | string)[],
  ): boolean {
    return this.hasLabel(labels, LABEL_HUMAN_DECISION_REQUIRED);
  }
  isAllowedInMatrix(
    impact: RiskImpact | null,
    severity: RiskSeverity | null,
    matrix: RiskMatrixInput = DEFAULT_RISK_MATRIX_DTO,
  ): boolean {
    return Boolean(
      impact &&
        severity &&
        cellAllowed(matrix, impact.getValue(), severity.getValue()),
    );
  }
  formatAllowedRiskCells(
    matrix: RiskMatrixInput = DEFAULT_RISK_MATRIX_DTO,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const msg = getMessages(locale),
      cells = RISK_LEVEL_VALUES.flatMap((i) =>
        RISK_LEVEL_VALUES.filter((s) => cellAllowed(matrix, i, s)).map(
          (s) => `\`${i} × ${s}\``,
        ),
      );
    return cells.length > 0
      ? cells.join(msg.allowedRiskCellSeparator)
      : msg.noAllowedRiskCells;
  }
  extractRiskFromLabels(labels: readonly (LabelName | string)[]): {
    readonly impact: RiskImpact | null;
    readonly severity: RiskSeverity | null;
  } {
    const set = new Set(labels.map((l) => strOf(l).trim().toLowerCase())),
      pick = (p: "impact" | "severity"): RiskLevelValue | null =>
        set.has(`${p}:high`)
          ? "High"
          : set.has(`${p}:medium`)
            ? "Medium"
            : set.has(`${p}:low`)
              ? "Low"
              : null;
    const i = pick("impact"),
      s = pick("severity");
    return {
      impact: i ? new RiskImpact(i) : null,
      severity: s ? new RiskSeverity(s) : null,
    };
  }
  isIssueBodyEmptyOrCommentsOnly(body?: string | null): boolean {
    return (
      String(body ?? "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<!--[\s\S]*$/, "")
        .trim() === ""
    );
  }
  shouldDeferBlankIssueSpec({
    needsHumanDecision,
    issueBody,
  }: {
    readonly needsHumanDecision: boolean;
    readonly issueBody?: string | null;
  }): boolean {
    return (
      needsHumanDecision === true &&
      this.isIssueBodyEmptyOrCommentsOnly(issueBody)
    );
  }
  mergeRiskLevels(a: RiskLevelValue, b: RiskLevelValue): RiskLevelValue {
    return RISK_LEVEL_VALUES.indexOf(a) >= RISK_LEVEL_VALUES.indexOf(b) ? a : b;
  }

  evaluateSpecDecision(
    output: Parameters<IRiskLogic["evaluateSpecDecision"]>[0],
  ): SpecDecisionEvaluationDto {
    const needs = output?.needs_human_decision === true;
    return {
      decision: {
        impact: this.normalizeImpact(output?.impact, "High"),
        severity: this.normalizeSeverity(output?.severity, "High"),
        needsHumanDecision: new FlagVo(needs),
        reason: new TextVo(String(output?.reason ?? "")),
      },
      canDraft: !needs,
    };
  }

  evaluateImplementDecision({
    gate1,
    labels,
    decision,
    guardrails,
  }: Parameters<
    IRiskLogic["evaluateImplementDecision"]
  >[0]): ImplementDecisionEvaluationDto {
    const label = this.extractRiskFromLabels(labels),
      hasDecisionRisk = Boolean(decision?.impact || decision?.severity),
      pick = (
        l: RiskImpact | RiskSeverity | null,
        raw: string | null | undefined,
      ): RiskLevelValue | null => {
        const d = hasDecisionRisk ? parseLevel(raw, "High") : null,
          lv = l ? (l.getValue() as RiskLevelValue) : null;
        return d && lv ? this.mergeRiskLevels(lv, d) : (d ?? lv);
      },
      impactLv = pick(label.impact, decision?.impact),
      severityLv = pick(label.severity, decision?.severity),
      impact = impactLv ? new RiskImpact(impactLv) : null,
      severity = severityLv ? new RiskSeverity(severityLv) : null,
      wait = (
        waitReason: WaitReasonCategory,
        reason: string,
      ): ImplementDecisionEvaluationDto => ({
        action: "wait",
        waitReason,
        impact,
        severity,
        reason,
      });
    if (!gate1.eligible)
      return wait(WaitReasonCategory.GateRejected, gate1.reason);
    if (
      impact &&
      severity &&
      !this.isAllowedInMatrix(
        impact,
        severity,
        guardrails?.gate1?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
      )
    )
      return wait(
        WaitReasonCategory.GateRejected,
        "Merged risk is outside the allowed risk matrix.",
      );
    if (decision?.touches_protected_paths === true)
      return wait(
        WaitReasonCategory.HumanDecisionRequired,
        "Decision model reported protected paths would be touched.",
      );
    if (decision?.should_wait === true || decision?.can_implement === false)
      return wait(
        WaitReasonCategory.HumanDecisionRequired,
        String(decision?.reason ?? "") || "Decision model requested Wait.",
      );
    return {
      action: "proceed",
      waitReason: null,
      impact,
      severity,
      reason: gate1.reason,
    };
  }

  evaluateSpecInitialStatus(): KanbanStatus {
    return KanbanStatus.Backlog;
  }

  evaluateGate1(
    {
      labels,
      aiLabel = DEFAULT_AI_LABEL,
      guardrails,
      locale: inputLocale,
    }: Parameters<IRiskLogic["evaluateGate1"]>[0],
    locale?: SupportedLocale,
  ): Gate1DecisionDto {
    const resolvedLocale = locale ?? inputLocale ?? DEFAULT_LOCALE,
      msg = getMessages(resolvedLocale),
      aiName = strOf(aiLabel).trim() || DEFAULT_AI_LABEL;
    if (!this.hasLabel(labels, aiName))
      return {
        eligible: false,
        skipWithoutEscalation: true,
        nextStatusOnReject: null,
        reason: `Missing "${aiName}" label.`,
      };
    if (this.hasHumanDecisionRequiredLabel(labels))
      return {
        eligible: false,
        skipWithoutEscalation: false,
        nextStatusOnReject: KanbanStatus.Wait,
        reason: msg.gate1HumanDecisionLabelReason(
          LABEL_HUMAN_DECISION_REQUIRED,
        ),
      };
    const g1 = guardrails?.gate1;
    if (unwrapBool(g1?.enabled) === false)
      return {
        eligible: true,
        skipWithoutEscalation: false,
        nextStatusOnReject: null,
        reason: "Gate 1 disabled.",
      };
    const { impact, severity } = this.extractRiskFromLabels(labels);
    if ((!impact || !severity) && unwrapBool(g1?.requireRiskLabels) === false)
      return {
        eligible: true,
        skipWithoutEscalation: false,
        nextStatusOnReject: null,
        reason: "Missing risk labels allowed.",
      };
    const matrix = g1?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
      eligible = this.isAllowedInMatrix(impact, severity, matrix);
    return {
      eligible,
      skipWithoutEscalation: false,
      nextStatusOnReject: eligible ? null : KanbanStatus.Wait,
      reason: eligible
        ? "AI-eligible risk."
        : msg.gate1RiskOutsideAllowedMatrixReason(
            this.formatAllowedRiskCells(matrix, resolvedLocale),
          ),
    };
  }

  evaluateGate2(
    {
      guardrailResult,
      aiJudgeResult,
      guardrails,
      locale: inputLocale,
    }: Parameters<IRiskLogic["evaluateGate2"]>[0],
    locale?: SupportedLocale,
  ): ReviewGateVerdictDto {
    const msg = getMessages(locale ?? inputLocale ?? DEFAULT_LOCALE),
      g2 = guardrails?.gate2,
      aiImpact = this.normalizeImpact(aiJudgeResult?.impact, "Medium"),
      floorImpact = this.deriveMinimumImpact({
        guardrailResult,
        maxChangedFiles:
          g2?.maxChangedFiles !== undefined
            ? g2.maxChangedFiles
            : guardrails?.maxChangedFiles,
        maxChangedLines:
          g2?.maxChangedLines !== undefined
            ? g2.maxChangedLines
            : guardrails?.maxChangedLines,
      }),
      impact = this.maxImpact(aiImpact, floorImpact),
      severity = this.normalizeSeverity(aiJudgeResult?.severity, "Medium"),
      specAligned = aiJudgeResult?.spec_aligned === true,
      hardPassed = guardrailResult?.passed?.getValue() === true;
    const riskPassed =
      unwrapBool(g2?.checkRiskMatrix) === false
        ? true
        : this.isAllowedInMatrix(
            impact,
            severity,
            g2?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
          );
    const eligible =
      unwrapBool(g2?.enabled) === false
        ? true
        : hardPassed &&
          riskPassed &&
          (unwrapBool(g2?.checkSpecAlignment) === false ? true : specAligned);
    return {
      eligible: new FlagVo(eligible),
      nextStatus: eligible ? KanbanStatus.InReview : KanbanStatus.Wait,
      impact,
      severity,
      specAligned: new FlagVo(specAligned),
      hardPassed: new FlagVo(hardPassed),
      verdictHeader: new TextVo(
        eligible
          ? msg.gate2VerdictEligibleHeader(
              impact.getValue(),
              severity.getValue(),
            )
          : msg.gate2VerdictWaitHeader(impact.getValue(), severity.getValue()),
      ),
      nextStepGuide: new TextVo(
        eligible ? msg.gate2NextStepEligible : msg.gate2NextStepWait,
      ),
    };
  }

  evaluateSpecWriteEligibility({
    eventAction,
    issueState,
    issueBody = "",
    currentLabels,
    issueEvents = [],
    aiLabel = DEFAULT_AI_LABEL,
    hasParent = false,
    subIssueCount = 0,
  }: Parameters<
    IRiskLogic["evaluateSpecWriteEligibility"]
  >[0]): SpecWriteEligibilityDto {
    const labelStatus = this.kanbanLogic.resolveLatestStatus(
        currentLabels,
        issueEvents,
      ),
      effectiveStatus = labelStatus;
    if (
      String(eventAction ?? "")
        .trim()
        .toLowerCase() !== "labeled"
    ) {
      return {
        eligible: false,
        effectiveStatus,
        syncProjectBoard: false,
        reason: "Spec generation runs only on labeled events.",
      };
    }
    if (this.hasHumanDecisionRequiredLabel(currentLabels))
      return {
        eligible: false,
        effectiveStatus,
        syncProjectBoard: false,
        reason: `Carries "${LABEL_HUMAN_DECISION_REQUIRED}"; skipping labeled spec generation.`,
      };
    const isProject =
        !hasParent &&
        (labelStatus?.equals(KanbanStatus.Project) ||
          labelStatus?.equals(KanbanStatus.Done) ||
          subIssueCount > 0),
      hasMarker = String(issueBody ?? "").includes(SPEC_GENERATED_MARKER),
      isUnsetOrBacklog =
        effectiveStatus === null ||
        effectiveStatus.equals(KanbanStatus.Backlog);
    const ok =
      String(issueState ?? "")
        .trim()
        .toLowerCase() === "open" &&
      this.hasLabel(currentLabels, aiLabel) &&
      !isProject &&
      !hasParent &&
      !hasMarker &&
      isUnsetOrBacklog &&
      this.isIssueBodyEmptyOrCommentsOnly(issueBody);
    return {
      eligible: ok,
      effectiveStatus,
      syncProjectBoard: false,
      reason: ok
        ? "Eligible labeled Backlog Issue."
        : "Ineligible for labeled spec generation.",
    };
  }
}
