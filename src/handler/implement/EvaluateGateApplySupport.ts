import {
  GATE2_CHECK_RUN_NAME,
  type getMessages,
  LABEL_DISCUSSION,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  DecisionItemDto,
  EvaluateGateAuditSummaryDto,
  EvaluateGateContextDto,
  ReviewGateCommentInputDto,
  ReviewGateVerdictDto,
} from "../../../core/entities/dto/index.ts";
import {
  buildMetaPathWaitMarker,
  formatMetaPathDraftWaitReason,
  formatMetaPathNoticeBlock,
  hasActiveDuplicateWaitMarker,
  renderUnifiedHumanDecisionComment,
} from "../../../core/entities/i18n/index.ts";
import {
  FlagVo,
  type KanbanStatus,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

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

export async function applyRiskFloorMetaPathDraftTransition(input: {
  readonly ctx: EvaluateGateContextDto;
  readonly audit: EvaluateGateAuditSummaryDto;
  readonly auditComment: string | null;
  readonly waitStatus: KanbanStatus;
  readonly prPresenter: IPullRequestPresenter;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly m: ReturnType<typeof getMessages>;
}): Promise<void> {
  const {
      ctx,
      audit,
      auditComment,
      waitStatus,
      prPresenter,
      kanbanPresenter,
      issuePresenter,
      m,
    } = input,
    { pullRequest: pr, linkedIssue, config } = ctx,
    repo = pr.repository,
    prNum = pr.pullRequestNumber,
    prNumVal = prNum.getValue(),
    locale = config.locale.getValue(),
    entries = (audit.metaPathViolations ?? []).map((v) => v.getValue()),
    noticeBlock = formatMetaPathNoticeBlock({
      source: "riskFloors",
      entries,
      aiLabel: config.aiLabel.getValue(),
      locale,
    });
  await Promise.resolve(prPresenter.convertToDraft?.(repo, prNum)).catch(
    () => {},
  );
  if (typeof prPresenter.upsertBodyNotice === "function") {
    await prPresenter
      .upsertBodyNotice(repo, prNum, noticeBlock)
      .catch(() => {});
  } else {
    await prPresenter.postComment(repo, prNum, noticeBlock).catch(() => {});
  }
  await prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
  await Promise.resolve(
    prPresenter.addLabels?.(repo, prNum, [LABEL_DISCUSSION]),
  ).catch(() => {});
  await Promise.resolve(
    prPresenter.removeAiLabel?.(repo, prNum, config.aiLabel),
  ).catch(() => {});
  if (!linkedIssue) return;
  await kanbanPresenter.syncIssueLabels({
    repository: repo,
    issueNumber: linkedIssue.issueNumber,
    ...configuredBoardOption(config.board),
    status: waitStatus,
    impact: audit.keepRiskLabels.getValue() ? null : audit.impact,
    severity: audit.keepRiskLabels.getValue() ? null : audit.severity,
  });
  await Promise.resolve(
    issuePresenter.addLabels?.(repo, linkedIssue.issueNumber, [
      LABEL_DISCUSSION,
    ]),
  ).catch(() => {});
  const marker = buildMetaPathWaitMarker(
      `riskFloors:${prNumVal}:${entries.join(",")}`,
    ),
    reason = formatMetaPathDraftWaitReason({
      source: "riskFloors",
      entries,
      pullRequestNumber: prNumVal,
      marker,
      ...(auditComment ? { detail: auditComment } : {}),
      locale,
    });
  if (hasActiveDuplicateWaitMarker(ctx.linkedIssueComments, marker)) {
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
    return;
  }
  await postEvaluateGateWaitComment({
    ctx,
    issuePresenter,
    m,
    reason,
    category: WaitReasonCategory.GateRejected,
    decisionItems: audit.decisionItems,
  });
}

export async function applyEvaluateGateVerdict(input: {
  readonly ctx: EvaluateGateContextDto;
  readonly audit: EvaluateGateAuditSummaryDto | null;
  readonly approved: boolean;
  readonly targetStatus: KanbanStatus;
  readonly waitStatus: KanbanStatus;
  readonly riskLogic: IRiskLogic;
  readonly prPresenter: IPullRequestPresenter;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly m: ReturnType<typeof getMessages>;
}): Promise<void> {
  const {
      ctx,
      audit,
      approved,
      targetStatus,
      waitStatus,
      riskLogic,
      prPresenter,
      kanbanPresenter,
      issuePresenter,
      m,
    } = input,
    { pullRequest: pr, linkedIssue, config } = ctx,
    repo = pr.repository,
    prNum = pr.pullRequestNumber;
  if (audit && pr.headSha) {
    await Promise.resolve(
      prPresenter.recordCheckRun?.(repo, {
        name: new TextVo(GATE2_CHECK_RUN_NAME),
        headSha: pr.headSha,
        externalId: new TextVo(String(prNum.getValue())),
        conclusion: new TextVo(approved ? "success" : "neutral"),
        title: new TextVo(approved ? "Gate 2 passed" : "Gate 2 held"),
        summary: new TextVo(audit.aiReason.getValue() || "-"),
      }),
    ).catch(() => {});
  }
  const auditComment = buildEvaluateGateAuditComment({
    ctx,
    audit,
    verdictApproved: approved,
    targetStatus,
    failureStatus: waitStatus,
    riskLogic,
    issuePresenter,
    m,
  });
  if (
    !approved &&
    audit?.metaPathViolations &&
    audit.metaPathViolations.length > 0
  ) {
    await applyRiskFloorMetaPathDraftTransition({
      ctx,
      audit,
      auditComment,
      waitStatus,
      prPresenter,
      kanbanPresenter,
      issuePresenter,
      m,
    });
    return;
  }
  if (linkedIssue) {
    await kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber: linkedIssue.issueNumber,
      ...configuredBoardOption(config.board),
      status: approved ? targetStatus : waitStatus,
      ...(audit
        ? {
            impact: audit.keepRiskLabels.getValue() ? null : audit.impact,
            severity: audit.keepRiskLabels.getValue() ? null : audit.severity,
          }
        : {}),
    });
    if (!approved) {
      await postEvaluateGateWaitComment({
        ctx,
        issuePresenter,
        m,
        reason: auditComment ?? "",
        category: WaitReasonCategory.GateRejected,
        decisionItems: audit?.decisionItems,
      });
    } else {
      if (!riskLogic.hasLabel(linkedIssue.labels, config.aiLabel)) {
        await Promise.resolve(
          issuePresenter.addLabels?.(repo, linkedIssue.issueNumber, [
            config.aiLabel,
          ]),
        ).catch(() => {});
      }
      if (config.guardrails.gate2.enabled.getValue() === false) {
        await issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          m.gate2DisabledEligibleComment(prNum.getValue()),
        );
      } else if (auditComment) {
        await issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          auditComment,
        );
      }
    }
  }
  await prPresenter.setAutoReleaseGateLabel(repo, prNum, approved);
}
