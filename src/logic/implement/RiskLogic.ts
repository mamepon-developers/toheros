import { inject, injectable, optional } from "inversify";
import {
  DEFAULT_AI_LABEL,
  DISCOVERED_FROM_LINE_PATTERN,
  LABEL_HUMAN_DECISION_REQUIRED,
  LABEL_PREFIX_STATUS,
  SPEC_GENERATED_MARKER,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type { ReviewGateVerdictDto } from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import type {
  BodyVo,
  PositiveIntVo,
  RiskLevelValue,
} from "../../../core/entities/vo/index.ts";
import {
  DEFAULT_RISK_MATRIX_DTO,
  FlagVo,
  KANBAN_STATUS_VALUES,
  KanbanStatus,
  LabelName,
  RISK_LEVEL_VALUES,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  Gate1DecisionDto,
  ImplementDecisionEvaluationDto,
  IRiskLogic,
  RiskElevationResolution,
  RiskFloorInput,
  RiskMatrixInput,
  SpecDecisionEvaluationDto,
  SpecWriteEligibilityDto,
} from "../interfaces/IRiskLogic.ts";
import { DiffGuardrailLogic } from "./DiffGuardrailLogic.ts";

const DEFAULT_AI_LABEL_VO = new LabelName(DEFAULT_AI_LABEL);
const LABEL_HUMAN_DECISION_REQUIRED_VO = new LabelName(
  LABEL_HUMAN_DECISION_REQUIRED,
);

const normalizeTestDirNames = (
  testDirs?: readonly TextVo[],
): readonly string[] =>
  Array.isArray(testDirs)
    ? testDirs.map((d) => d.getValue().trim()).filter((d) => d !== "")
    : [];
const validLimitOrNull = (
  vo: PositiveIntVo | null | undefined,
): number | null => (vo?.isValid() ? vo.getValue() : null);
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

@injectable()
export class RiskLogic implements IRiskLogic {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    @optional()
    private readonly diffGuardrailLogic: IDiffGuardrailLogic = new DiffGuardrailLogic(),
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
    changedPaths,
    riskFloors,
  }: Parameters<IRiskLogic["deriveMinimumImpact"]>[0]): RiskImpact {
    const maxFiles = validLimitOrNull(maxChangedFiles),
      maxLines = validLimitOrNull(maxChangedLines),
      files = guardrailResult?.changedFilesCount?.getValue(),
      lines = guardrailResult?.totalLinesChanged?.getValue(),
      violated = guardrailResult?.passed?.getValue() === false,
      overFiles =
        maxFiles !== null && typeof files === "number" && files > maxFiles,
      overLines =
        maxLines !== null && typeof lines === "number" && lines > maxLines;
    const base = new RiskImpact(
      violated || overFiles || overLines ? "High" : "Low",
    );
    return this.maxImpact(
      base,
      new RiskImpact(this.floorLevel("impact", changedPaths, riskFloors)),
    );
  }
  deriveMinimumSeverity({
    changedPaths,
    riskFloors,
  }: Parameters<IRiskLogic["deriveMinimumSeverity"]>[0]): RiskSeverity {
    return new RiskSeverity(
      this.floorLevel("severity", changedPaths, riskFloors),
    );
  }
  /** 変更パスに一致する riskFloors の指定軸の最大値（一致なしは Low）。 */
  private floorLevel(
    axis: "impact" | "severity",
    changedPaths: readonly TextVo[] | undefined,
    riskFloors: readonly RiskFloorInput[] | undefined,
  ): RiskLevelValue {
    let level: RiskLevelValue = "Low";
    if (!riskFloors?.length || !changedPaths?.length) return level;
    const paths = changedPaths.map((p) => p.getValue());
    for (const floor of riskFloors) {
      const globs = floor.globs;
      const value = floor[axis];
      if (
        paths.some(
          (p) => this.diffGuardrailLogic.matchesAnyGlob(p, globs).length > 0,
        )
      ) {
        level = this.mergeRiskLevels(level, value);
      }
    }
    return level;
  }
  maxImpact(a: RiskImpact, b: RiskImpact): RiskImpact {
    return RISK_LEVEL_VALUES.indexOf(b.getValue()) >
      RISK_LEVEL_VALUES.indexOf(a.getValue())
      ? b
      : a;
  }
  maxSeverity(a: RiskSeverity, b: RiskSeverity): RiskSeverity {
    return RISK_LEVEL_VALUES.indexOf(b.getValue()) >
      RISK_LEVEL_VALUES.indexOf(a.getValue())
      ? b
      : a;
  }
  hasLabel(labels: readonly LabelName[], target: LabelName): boolean {
    const t = (target.getValue().trim() || DEFAULT_AI_LABEL).toLowerCase();
    return labels.some((l) => l.getValue().trim().toLowerCase() === t);
  }
  hasHumanDecisionRequiredLabel(labels: readonly LabelName[]): boolean {
    return this.hasLabel(labels, LABEL_HUMAN_DECISION_REQUIRED_VO);
  }
  isAllowedInMatrix(
    impact: RiskImpact | null,
    severity: RiskSeverity | null,
    matrix: RiskMatrixInput = DEFAULT_RISK_MATRIX_DTO,
  ): boolean {
    return Boolean(
      impact &&
        severity &&
        matrix.isAllowed(impact.getValue(), severity.getValue()),
    );
  }
  formatAllowedRiskCells(
    matrix: RiskMatrixInput = DEFAULT_RISK_MATRIX_DTO,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const msg = getMessages(locale),
      cells = RISK_LEVEL_VALUES.flatMap((i) =>
        RISK_LEVEL_VALUES.filter((s) => matrix.isAllowed(i, s)).map(
          (s) => `\`${i} × ${s}\``,
        ),
      );
    return cells.length > 0
      ? cells.join(msg.allowedRiskCellSeparator)
      : msg.noAllowedRiskCells;
  }
  formatGate1Limit(
    limit: PositiveIntVo | null | undefined,
    testDirs: readonly TextVo[] = [],
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const msg = getMessages(locale),
      n = validLimitOrNull(limit);
    if (n === null) return msg.unlimited;
    const dirs = normalizeTestDirNames(testDirs);
    if (dirs.length === 0) return String(n);
    const joined = dirs.join(", ");
    return locale === "ja"
      ? `${n}（testDirs: ${joined} 配下は除外）`
      : `${n} (excluding testDirs: ${joined})`;
  }
  formatTestDirs(
    testDirs: readonly TextVo[] = [],
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const dirs = normalizeTestDirNames(testDirs);
    return dirs.length > 0 ? dirs.join(", ") : getMessages(locale).none;
  }
  extractRiskFromLabels(labels: readonly LabelName[]): {
    readonly impact: RiskImpact | null;
    readonly severity: RiskSeverity | null;
  } {
    const set = new Set(labels.map((l) => l.getValue().trim().toLowerCase())),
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
  isIssueBodyEmptyOrCommentsOnly(body?: BodyVo | null): boolean {
    return (
      (body?.getValue() ?? "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<!--[\s\S]*$/, "")
        .replace(DISCOVERED_FROM_LINE_PATTERN, "")
        .trim() === ""
    );
  }
  shouldDeferBlankIssueSpec({
    needsHumanDecision,
    issueBody,
  }: {
    readonly needsHumanDecision: boolean;
    readonly issueBody?: BodyVo | null;
  }): boolean {
    return (
      needsHumanDecision === true &&
      this.isIssueBodyEmptyOrCommentsOnly(issueBody)
    );
  }
  mergeRiskLevels(a: RiskLevelValue, b: RiskLevelValue): RiskLevelValue {
    return RISK_LEVEL_VALUES.indexOf(a) >= RISK_LEVEL_VALUES.indexOf(b) ? a : b;
  }

  resolveRiskElevation({
    currentLabels,
    decidedImpact,
    decidedSeverity,
    reason,
    candidatePaths,
    locale = DEFAULT_LOCALE,
  }: Parameters<
    IRiskLogic["resolveRiskElevation"]
  >[0]): RiskElevationResolution {
    const msg = getMessages(locale),
      current = this.extractRiskFromLabels(currentLabels),
      nextImpact =
        decidedImpact &&
        (!current.impact ||
          this.mergeRiskLevels(
            current.impact.getValue(),
            decidedImpact.getValue(),
          ) !== current.impact.getValue())
          ? decidedImpact
          : null,
      nextSeverity =
        decidedSeverity &&
        (!current.severity ||
          this.mergeRiskLevels(
            current.severity.getValue(),
            decidedSeverity.getValue(),
          ) !== current.severity.getValue())
          ? decidedSeverity
          : null;
    if (!nextImpact && !nextSeverity) {
      return { elevated: false, impact: null, severity: null, comment: null };
    }
    const changeParts: string[] = [];
    if (nextImpact) {
      const from = current.impact?.getValue() ?? msg.none;
      changeParts.push(`Impact: \`${from}\` → \`${nextImpact.getValue()}\``);
    }
    if (nextSeverity) {
      const from = current.severity?.getValue() ?? msg.none;
      changeParts.push(
        `Severity: \`${from}\` → \`${nextSeverity.getValue()}\``,
      );
    }
    const reasonStr = (reason?.getValue() ?? "").trim(),
      paths = (candidatePaths ?? [])
        .map((p) => p.getValue().trim())
        .filter(Boolean),
      detailLines: string[] = [];
    if (reasonStr) detailLines.push(reasonStr);
    if (paths.length > 0)
      detailLines.push(paths.map((p) => `\`${p}\``).join(", "));
    return {
      elevated: true,
      impact: nextImpact,
      severity: nextSeverity,
      comment: msg.decisionRiskElevatedComment(
        changeParts.join(" / "),
        detailLines.join("\n"),
      ),
    };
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
      aiLabel = DEFAULT_AI_LABEL_VO,
      guardrails,
      estimatedFiles,
      locale: inputLocale,
    }: Parameters<IRiskLogic["evaluateGate1"]>[0],
    locale?: SupportedLocale,
  ): Gate1DecisionDto {
    const resolvedLocale = locale ?? inputLocale ?? DEFAULT_LOCALE,
      msg = getMessages(resolvedLocale),
      aiName = aiLabel.getValue().trim() || DEFAULT_AI_LABEL,
      aiLabelVo = new LabelName(aiName);
    if (!this.hasLabel(labels, aiLabelVo))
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
    if (g1?.enabled?.getValue() === false)
      return {
        eligible: true,
        skipWithoutEscalation: false,
        nextStatusOnReject: null,
        reason: "Gate 1 disabled.",
      };
    const { impact, severity } = this.extractRiskFromLabels(labels);
    if ((!impact || !severity) && g1?.requireRiskLabels?.getValue() !== false) {
      const matrix = g1?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO;
      return {
        eligible: false,
        skipWithoutEscalation: false,
        nextStatusOnReject: KanbanStatus.Wait,
        reason: msg.gate1RiskOutsideAllowedMatrixReason(
          this.formatAllowedRiskCells(matrix, resolvedLocale),
        ),
      };
    }
    if (impact && severity) {
      const matrix = g1?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO;
      if (!this.isAllowedInMatrix(impact, severity, matrix))
        return {
          eligible: false,
          skipWithoutEscalation: false,
          nextStatusOnReject: KanbanStatus.Wait,
          reason: msg.gate1RiskOutsideAllowedMatrixReason(
            this.formatAllowedRiskCells(matrix, resolvedLocale),
          ),
        };
    }
    if (Array.isArray(estimatedFiles)) {
      const testDirs = guardrails?.testDirs ?? [],
        counted = estimatedFiles.filter(
          (f) =>
            !(
              testDirs.length > 0 &&
              this.diffGuardrailLogic.isTestPath(
                f.filePath.getValue(),
                testDirs,
              )
            ),
        ),
        maxFiles = validLimitOrNull(g1?.maxChangedFiles),
        maxLines = validLimitOrNull(g1?.maxChangedLines);
      if (maxFiles !== null && counted.length > maxFiles)
        return {
          eligible: false,
          skipWithoutEscalation: false,
          nextStatusOnReject: KanbanStatus.Wait,
          reason: `Estimated changed files (${counted.length}) exceeds gate1.maxChangedFiles (${maxFiles}).`,
        };
      const totalLines = counted.reduce(
        (s, f) =>
          s + (f.changedLines?.isValid() ? f.changedLines.getValue() : 0),
        0,
      );
      if (maxLines !== null && totalLines > maxLines)
        return {
          eligible: false,
          skipWithoutEscalation: false,
          nextStatusOnReject: KanbanStatus.Wait,
          reason: `Estimated changed lines (${totalLines}) exceeds gate1.maxChangedLines (${maxLines}).`,
        };
    }
    return {
      eligible: true,
      skipWithoutEscalation: false,
      nextStatusOnReject: null,
      reason:
        (!impact || !severity) && g1?.requireRiskLabels?.getValue() === false
          ? "Missing risk labels allowed."
          : "AI-eligible risk.",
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
        changedPaths: guardrailResult?.changedFiles,
        riskFloors: guardrails?.riskFloors,
      }),
      floorSeverity = this.deriveMinimumSeverity({
        changedPaths: guardrailResult?.changedFiles,
        riskFloors: guardrails?.riskFloors,
      }),
      impact = this.maxImpact(aiImpact, floorImpact),
      severity = this.maxSeverity(
        this.normalizeSeverity(aiJudgeResult?.severity, "Medium"),
        floorSeverity,
      ),
      specAligned = aiJudgeResult?.spec_aligned === true,
      hardPassed = guardrailResult?.passed?.getValue() === true;
    const riskPassed =
      g2?.checkRiskMatrix?.getValue() === false
        ? true
        : this.isAllowedInMatrix(
            impact,
            severity,
            g2?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
          );
    const eligible =
      g2?.enabled?.getValue() === false
        ? true
        : hardPassed &&
          riskPassed &&
          (g2?.checkSpecAlignment?.getValue() === false ? true : specAligned);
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

  resolveGate2RiskFloorMetaPaths({
    guardrailResult,
    aiJudgeResult,
    guardrails,
  }: Parameters<IRiskLogic["evaluateGate2"]>[0]): readonly TextVo[] {
    const g2 = guardrails?.gate2,
      riskFloors = guardrails?.riskFloors ?? [],
      changedFiles = guardrailResult?.changedFiles ?? [];
    if (
      g2?.enabled?.getValue() === false ||
      g2?.checkRiskMatrix?.getValue() === false ||
      guardrailResult?.passed?.getValue() !== true ||
      (g2?.checkSpecAlignment?.getValue() !== false &&
        aiJudgeResult?.spec_aligned !== true) ||
      riskFloors.length === 0 ||
      changedFiles.length === 0
    ) {
      return [];
    }
    const matrix = g2?.riskMatrix ?? DEFAULT_RISK_MATRIX_DTO,
      aiImpact = this.normalizeImpact(aiJudgeResult?.impact, "Medium"),
      aiSeverity = this.normalizeSeverity(aiJudgeResult?.severity, "Medium"),
      maxChangedFiles =
        g2?.maxChangedFiles !== undefined
          ? g2.maxChangedFiles
          : guardrails?.maxChangedFiles,
      maxChangedLines =
        g2?.maxChangedLines !== undefined
          ? g2.maxChangedLines
          : guardrails?.maxChangedLines,
      impactWithoutFloors = this.maxImpact(
        aiImpact,
        this.deriveMinimumImpact({
          guardrailResult,
          maxChangedFiles,
          maxChangedLines,
          changedPaths: changedFiles,
          riskFloors: [],
        }),
      ),
      severityWithoutFloors = aiSeverity;
    if (
      !this.isAllowedInMatrix(
        impactWithoutFloors,
        severityWithoutFloors,
        matrix,
      )
    ) {
      return [];
    }
    const impactWithFloors = this.maxImpact(
        aiImpact,
        this.deriveMinimumImpact({
          guardrailResult,
          maxChangedFiles,
          maxChangedLines,
          changedPaths: changedFiles,
          riskFloors,
        }),
      ),
      severityWithFloors = this.maxSeverity(
        aiSeverity,
        this.deriveMinimumSeverity({
          changedPaths: changedFiles,
          riskFloors,
        }),
      );
    if (this.isAllowedInMatrix(impactWithFloors, severityWithFloors, matrix)) {
      return [];
    }
    const out: TextVo[] = [];
    for (const rawPath of changedFiles) {
      const filePath = rawPath.getValue(),
        matchedGlobs = new Set<string>();
      for (const floor of riskFloors) {
        const elevates =
          this.mergeRiskLevels(impactWithoutFloors.getValue(), floor.impact) !==
            impactWithoutFloors.getValue() ||
          this.mergeRiskLevels(
            severityWithoutFloors.getValue(),
            floor.severity,
          ) !== severityWithoutFloors.getValue();
        if (!elevates) continue;
        for (const g of this.diffGuardrailLogic.matchesAnyGlob(
          filePath,
          floor.globs,
        )) {
          matchedGlobs.add(g);
        }
      }
      if (matchedGlobs.size > 0) {
        out.push(
          new TextVo(
            `\`${filePath}\` (matched: ${[...matchedGlobs].join(", ")})`,
          ),
        );
      }
    }
    return out;
  }

  evaluateSpecWriteEligibility({
    eventAction,
    issueState,
    issueBody,
    currentLabels,
    issueEvents = [],
    aiLabel = DEFAULT_AI_LABEL_VO,
    hasParent = false,
    subIssueCount = 0,
    parentInDifferentRepository = false,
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
    const parentExcludes = hasParent && !parentInDifferentRepository,
      isProject =
        !parentExcludes &&
        (labelStatus?.isGroup() ||
          labelStatus?.equals(KanbanStatus.Done) ||
          subIssueCount > 0),
      hasMarker = (issueBody?.getValue() ?? "").includes(SPEC_GENERATED_MARKER),
      isUnsetOrBacklog =
        (effectiveStatus === null ||
          effectiveStatus.equals(KanbanStatus.Backlog)) &&
        this.kanbanLogic.pickLatestPrefixedValue(
          currentLabels,
          LABEL_PREFIX_STATUS,
          new Set<string>([...KANBAN_STATUS_VALUES, "sync"]),
          issueEvents,
        ) !== "sync";
    const ok =
      issueState.getValue().trim().toLowerCase() === "open" &&
      this.hasLabel(currentLabels, aiLabel) &&
      !isProject &&
      !parentExcludes &&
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
