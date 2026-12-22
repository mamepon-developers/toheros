import {
  type getMessages,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../../../core/entities/constants/index.ts";
import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  DecisionItemDto,
  EvaluateGateAuditSummaryDto,
  EvaluateGateContextDto,
  ReviewGateCommentInputDto,
  ReviewGateVerdictDto,
} from "../../../core/entities/dto/index.ts";
import { renderUnifiedHumanDecisionComment } from "../../../core/entities/i18n/index.ts";
import {
  FlagVo,
  type KanbanStatus,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";

export async function postEvaluateGateWaitComment(input: {
  readonly ctx: EvaluateGateContextDto;
  readonly issuePresenter: IIssuePresenter;
  readonly m: ReturnType<typeof getMessages>;
  readonly reason: string;
  readonly category: WaitReasonCategory;
  readonly decisionItems?: readonly DecisionItemDto[];
}): Promise<void> {
  const { ctx, issuePresenter, m, reason, category, decisionItems } = input,
    { pullRequest: pr, linkedIssue, config } = ctx;
  if (!linkedIssue) return;
  const repo = pr.repository,
    prNum = pr.pullRequestNumber,
    locale = config.locale.getValue();
  if (typeof issuePresenter.postWaitComment === "function") {
    await issuePresenter.postWaitComment(
      repo,
      linkedIssue.issueNumber,
      reason,
      locale,
      category,
      config.aiLabel,
      undefined,
      {
        pullRequestNumber: prNum.getValue(),
        ...(decisionItems && decisionItems.length > 0 ? { decisionItems } : {}),
      },
    );
    return;
  }
  await Promise.resolve(
    issuePresenter.addLabels?.(repo, linkedIssue.issueNumber, [
      LABEL_HUMAN_DECISION_REQUIRED,
    ]),
  ).catch(() => {});
  await Promise.resolve(
    issuePresenter.removeAiLabel?.(
      repo,
      linkedIssue.issueNumber,
      config.aiLabel,
    ),
  ).catch(() => {});
  await issuePresenter.postComment(
    repo,
    linkedIssue.issueNumber,
    renderUnifiedHumanDecisionComment({
      locale,
      reason,
      categoryLabel: m.waitReasonLabels[category],
      pullRequestNumber: prNum.getValue(),
      decisionItems,
      humanDecisionLabel: LABEL_HUMAN_DECISION_REQUIRED,
      aiLabel: config.aiLabel.getValue(),
    }),
  );
}

export function buildEvaluateGateAuditComment(input: {
  readonly ctx: EvaluateGateContextDto;
  readonly audit: EvaluateGateAuditSummaryDto | null;
  readonly verdictApproved: boolean;
  readonly targetStatus: KanbanStatus;
  readonly failureStatus: KanbanStatus;
  readonly riskLogic: IRiskLogic;
  readonly issuePresenter: IIssuePresenter;
  readonly m: ReturnType<typeof getMessages>;
}): string | null {
  const {
      ctx,
      audit,
      verdictApproved,
      targetStatus,
      failureStatus,
      riskLogic,
      issuePresenter,
      m,
    } = input,
    { pullRequest: pr, config } = ctx,
    locale = config.locale.getValue(),
    prNum = pr.pullRequestNumber;
  if (!audit) {
    if (verdictApproved) return null;
    return `${m.gate2VerdictWaitHeader("Medium", "Medium")}\n\n${m.gate2NextStepWait}`;
  }
  const g2 = config.guardrails.gate2,
    riskDisallowed =
      !verdictApproved &&
      g2.checkRiskMatrix.getValue() !== false &&
      !riskLogic.isAllowedInMatrix(audit.impact, audit.severity, g2.riskMatrix),
    specDisallowed =
      !verdictApproved &&
      g2.checkSpecAlignment.getValue() !== false &&
      !audit.specAligned.getValue(),
    reasonParts: string[] = [];
  if (audit.aiReason.getValue().trim())
    reasonParts.push(audit.aiReason.getValue().trim());
  if (riskDisallowed) {
    const allowedCells = riskLogic.formatAllowedRiskCells(
      g2.riskMatrix,
      locale,
    );
    reasonParts.push(
      m.gate2RiskMatrixDisallowedReason(
        audit.impact.getValue(),
        audit.severity.getValue(),
        allowedCells,
      ),
    );
  }
  if (specDisallowed) {
    reasonParts.push(m.gate2SpecAlignmentDisallowedReason);
  }
  const effectiveAiReason = new TextVo(reasonParts.join("\n") || "-"),
    guardrail: ReviewGateCommentInputDto["guardrail"] = {
      passed: audit.hardPassed,
      changedFilesCount: audit.changedFilesCount,
      totalLinesChanged: audit.totalLinesChanged,
      changedFiles: audit.changedFiles,
      violations: audit.violations,
    },
    verdictDto: ReviewGateVerdictDto = {
      eligible: new FlagVo(verdictApproved),
      nextStatus: verdictApproved ? targetStatus : failureStatus,
      impact: audit.impact,
      severity: audit.severity,
      specAligned: audit.specAligned,
      hardPassed: audit.hardPassed,
      verdictHeader: new TextVo(
        verdictApproved
          ? m.gate2VerdictEligibleHeader(
              audit.impact.getValue(),
              audit.severity.getValue(),
            )
          : m.gate2VerdictWaitHeader(
              audit.impact.getValue(),
              audit.severity.getValue(),
            ),
      ),
      nextStepGuide: new TextVo(
        verdictApproved ? m.gate2NextStepEligible : m.gate2NextStepWait,
      ),
    };
  if (typeof issuePresenter.renderReviewGateComment === "function") {
    return issuePresenter.renderReviewGateComment({
      pullRequestNumber: prNum,
      guardrail,
      verdict: verdictDto,
      aiReason: effectiveAiReason,
      locale: config.locale,
    });
  }
  const violationsBlock =
    audit.violations.length > 0
      ? `\n${m.detectedHardViolationsHeader}\n${audit.violations.map((v) => `- ${v.getValue()}`).join("\n")}`
      : "";
  return [
    verdictDto.verdictHeader.getValue(),
    `PR #${prNum.getValue()} | Impact: ${audit.impact.getValue()} / Severity: ${audit.severity.getValue()} | spec_aligned: ${String(audit.specAligned.getValue())}`,
    effectiveAiReason.getValue(),
    violationsBlock,
    verdictDto.nextStepGuide.getValue(),
  ]
    .filter(Boolean)
    .join("\n\n");
}
