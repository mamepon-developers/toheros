import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_JUDGE,
  CLAUDE_TOOLS_NONE,
  GATE2_CHECK_RUN_NAME,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type EvaluateGateContextDto,
  type EvaluateGateResultDto,
  type EvaluateGateThinkResultDto,
  parseReviewJudgeOutput,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import {
  buildPrClaudeUsageContext,
  formatQualityGateFailure,
  type IShellExecutor,
  withoutTestCommand,
} from "../../../core/entities/utility/index.ts";
import {
  EvaluateGateOutcomeVo,
  EvaluateGateVerdictVo,
  FlagVo,
  ItemStateVo,
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IEvaluateGateThinkResultLogic } from "../../logic/interfaces/IEvaluateGateThinkResultLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  EvaluateGateReloadableContext,
  IEvaluateGateHandler,
} from "../interfaces/IEvaluateGateHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";
import {
  buildEvaluateGateAuditComment,
  postEvaluateGateWaitComment,
} from "./EvaluateGateApplySupport.ts";

@injectable()
export class EvaluateGateHandler implements IEvaluateGateHandler {
  constructor(
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.EvaluateGateThinkResultLogic)
    private readonly thinkResultLogic: IEvaluateGateThinkResultLogic,
  ) {}

  private targetStatus(): ReturnType<
    IStateTransitionLogic["resolveTargetStatus"]
  > {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveTargetStatus("review-gate");
  }

  private failureStatus(): ReturnType<
    IStateTransitionLogic["resolveFailureStatus"]
  > {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveFailureStatus("review-gate");
  }

  /**
   * 書き込み直前に PR / 紐付き Issue を再読込し、前提（PR・Issue が Open、AI ラベル保持、
   * Issue が許可遷移元ステータス）が崩れていれば true（stale）。再読込手段が無い場合は検証しない。
   */
  private async isStaleState(
    ctx: EvaluateGateReloadableContext,
  ): Promise<boolean> {
    if (!ctx.reloadLatestState) return false;
    const latest = await ctx.reloadLatestState(),
      ai = ctx.config.aiLabel;
    if (!latest.pullRequestState.equals(ItemStateVo.Open)) return true;
    const issue = latest.linkedIssue;
    if (
      !this.riskLogic.hasLabel(latest.pullRequestLabels, ai) &&
      !(issue && this.riskLogic.hasLabel(issue.labels, ai))
    )
      return true;
    if (issue) {
      if (!issue.state.equals(ItemStateVo.Open)) return true;
      if (!this.stateTransition) {
        throw new Error("IStateTransitionLogic is required.");
      }
      if (
        !this.stateTransition.isAllowedFromStatus("review-gate", issue.status, {
          allowInProgress: true,
        })
      )
        return true;
      if (issue.status?.equals(this.failureStatus())) {
        const startedInWait =
          ctx.linkedIssue?.status?.equals(this.failureStatus()) === true;
        if (
          !startedInWait ||
          this.riskLogic.hasHumanDecisionRequiredLabel(issue.labels)
        )
          return true;
      }
    }
    return false;
  }

  private staleResult(): LogicResult<EvaluateGateResultDto> {
    return ok(ErrorCode.Success, {
      outcome: EvaluateGateOutcomeVo.SkippedStaleState,
      verdict: null,
    });
  }

  private hasAiLabel(ctx: EvaluateGateContextDto): boolean {
    const { pullRequest: pr, linkedIssue, config } = ctx;
    return (
      this.riskLogic.hasLabel(pr.labels, config.aiLabel) ||
      !!(
        linkedIssue &&
        this.riskLogic.hasLabel(linkedIssue.labels, config.aiLabel)
      )
    );
  }

  /**
   * Think: 品質ゲートと Claude 評価のみを行い、Think 結果 DTO を返す。外部への書き込みは一切行わない。
   * AI ラベルなし・head SHA 不明の場合は評価対象外として data=null を返す。
   */
  async think(
    ctx: EvaluateGateReloadableContext,
  ): Promise<LogicResult<EvaluateGateThinkResultDto | null>> {
    const { pullRequest: pr, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      cwd = ctx.cwd?.getValue();
    if (!this.hasAiLabel(ctx) || !pr.headSha)
      return ok(ErrorCode.Success, null);
    const base = { prNumber: pr.pullRequestNumber, headSha: pr.headSha };
    try {
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd },
      );
      this.shell.runQualityGates(withoutTestCommand(config.commands), { cwd });
    } catch (ciErr) {
      const detail = formatQualityGateFailure(ciErr).block;
      return ok(ErrorCode.Success, {
        ...base,
        qualityGate: {
          passed: new FlagVo(false),
          failureDetail: new TextVo(
            detail ||
              (ciErr instanceof Error ? ciErr.message : String(ciErr)) ||
              "quality gate failed",
          ),
        },
        verdict: new EvaluateGateVerdictVo("reject"),
      });
    }
    const passedGate = {
      passed: new FlagVo(true),
      failureDetail: new TextVo(""),
    };
    if (config.guardrails.gate2.enabled.getValue() === false)
      return ok(ErrorCode.Success, {
        ...base,
        qualityGate: passedGate,
        verdict: new EvaluateGateVerdictVo("approve"),
      });
    let numstat = ctx.numstatOutput?.getValue(),
      rawDiff = ctx.rawDiffOutput?.getValue();
    if (numstat === undefined || rawDiff === undefined) {
      this.git.fetchBase(pr.baseBranch, { cwd });
      numstat = numstat ?? this.git.numstatAgainst(pr.baseBranch, { cwd });
      rawDiff =
        rawDiff ??
        this.git.diffAgainst(pr.baseBranch, Number.POSITIVE_INFINITY, {
          cwd,
        });
    }
    const guardrailResult = this.diffGuardrailLogic.evaluate({
        numstatOutput: numstat,
        rawDiffOutput: rawDiff,
        guardrails: config.guardrails,
      }),
      hardViolation = guardrailResult.passed.getValue() === false,
      aiChecksDisabled =
        config.guardrails.gate2.checkRiskMatrix.getValue() === false &&
        config.guardrails.gate2.checkSpecAlignment.getValue() === false;
    const aiJudgeRaw =
      hardViolation || aiChecksDisabled
        ? null
        : await this.runJudge(ctx, guardrailResult, rawDiff, m);
    const aiJudge =
      aiJudgeRaw === null
        ? null
        : unwrapParsed(parseReviewJudgeOutput(aiJudgeRaw));
    const verdict = this.riskLogic.evaluateGate2({
      guardrailResult,
      aiJudgeResult: aiJudge
        ? {
            impact: aiJudge.impact?.getValue(),
            severity: aiJudge.severity?.getValue(),
            spec_aligned: aiJudge.specAligned?.getValue(),
          }
        : {},
      guardrails: config.guardrails,
      locale,
    });
    const skipAiJudge = hardViolation || aiChecksDisabled,
      keepRiskLabels = aiChecksDisabled && !hardViolation,
      aiReason = skipAiJudge
        ? hardViolation
          ? m.gate2SkipAiHardViolationReason
          : m.gate2SkipAiChecksDisabledReason
        : (aiJudge?.reason?.getValue() ?? ""),
      rawVersionBump = aiJudge?.versionBump?.getValue()?.trim().toLowerCase(),
      versionBump =
        rawVersionBump && ["patch", "minor", "major"].includes(rawVersionBump)
          ? VersionBumpVo.fromValue(rawVersionBump)
          : null;
    return ok(ErrorCode.Success, {
      ...base,
      qualityGate: passedGate,
      verdict: new EvaluateGateVerdictVo(
        verdict.eligible.getValue() ? "approve" : "wait",
      ),
      audit: {
        impact: verdict.impact,
        severity: verdict.severity,
        specAligned: verdict.specAligned,
        hardPassed: verdict.hardPassed,
        changedFilesCount: guardrailResult.changedFilesCount,
        totalLinesChanged: guardrailResult.totalLinesChanged,
        changedFiles: guardrailResult.changedFiles,
        violations: guardrailResult.violations,
        aiReason: new TextVo(aiReason),
        keepRiskLabels: new FlagVo(keepRiskLabels),
        versionBump,
        ...(aiJudge && aiJudge.decisionItems.length > 0
          ? { decisionItems: aiJudge.decisionItems }
          : {}),
      },
    });
  }

  /**
   * Apply: Think 結果 artifact を検証したうえで書き込みのみを行う。リポジトリコードは実行しない。
   * 欠落・PR 番号 / head SHA 不一致・スキーマ不正は書き込まず SkippedStaleState で非破壊終了する。
   */
  async apply(
    ctx: EvaluateGateReloadableContext,
    artifact: unknown,
  ): Promise<LogicResult<EvaluateGateResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      m = getMessages(config.locale.getValue()),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    if (!this.hasAiLabel(ctx))
      return ok(ErrorCode.Success, {
        outcome: EvaluateGateOutcomeVo.Skipped,
        verdict: null,
      });
    if (!this.thinkResultLogic || !pr.headSha) return this.staleResult();
    const verified = this.thinkResultLogic.verify(artifact, {
      prNumber: prNum,
      headSha: pr.headSha,
    });
    if (!verified.success || !verified.data) return this.staleResult();
    const think = verified.data.result;
    if (verified.data.stale.getValue() || !think) return this.staleResult();
    if (await this.isStaleState(ctx)) return this.staleResult();

    if (!think.qualityGate.passed.getValue()) {
      const detailText = think.qualityGate.failureDetail.getValue();
      if (linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          ...configuredBoardOption(config.board),
          status: this.failureStatus(),
        });
        await postEvaluateGateWaitComment({
          ctx,
          issuePresenter: this.issuePresenter,
          m,
          reason: `${m.gate2CiFailedWaitComment(prNum.getValue())}\n\n${m.qualityGateFailureDetail(
            detailText,
            false,
          )}`,
          category: WaitReasonCategory.ExecutionError,
        });
      }
      await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
      return fail(ErrorCode.ExternalServiceError, detailText);
    }

    const waitStatus = this.failureStatus(),
      targetStatus = this.targetStatus(),
      audit = think.audit ?? null,
      approved = think.verdict.getValue() === "approve";
    if (audit && pr.headSha) {
      await Promise.resolve(
        this.prPresenter.recordCheckRun?.(repo, {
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
      riskLogic: this.riskLogic,
      issuePresenter: this.issuePresenter,
      m,
    });
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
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
          issuePresenter: this.issuePresenter,
          m,
          reason: auditComment ?? "",
          category: WaitReasonCategory.GateRejected,
          decisionItems: audit?.decisionItems,
        });
      } else {
        if (!this.riskLogic.hasLabel(linkedIssue.labels, config.aiLabel)) {
          await Promise.resolve(
            this.issuePresenter.addLabels?.(repo, linkedIssue.issueNumber, [
              config.aiLabel,
            ]),
          ).catch(() => {});
        }
        if (config.guardrails.gate2.enabled.getValue() === false) {
          await this.issuePresenter.postComment(
            repo,
            linkedIssue.issueNumber,
            m.gate2DisabledEligibleComment(prNum.getValue()),
          );
        } else if (auditComment) {
          await this.issuePresenter.postComment(
            repo,
            linkedIssue.issueNumber,
            auditComment,
          );
        }
      }
    }
    await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, approved);
    return ok(ErrorCode.Success, {
      outcome: EvaluateGateOutcomeVo.Evaluated,
      verdict: null,
    });
  }

  private async runJudge(
    ctx: EvaluateGateContextDto,
    guardrailResult: ReturnType<IDiffGuardrailLogic["evaluate"]>,
    rawDiff: string,
    m: ReturnType<typeof getMessages>,
  ): Promise<unknown> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      cwd = ctx.cwd?.getValue(),
      decisionEnabled = config.guardrails.decision.enabled.getValue(),
      judgeTools = decisionEnabled ? CLAUDE_TOOLS_NONE : CLAUDE_TOOLS_JUDGE,
      judgeMaxTurns = decisionEnabled
        ? CLAUDE_MAX_TURNS_TOOLLESS
        : CLAUDE_MAX_TURNS.REVIEW_JUDGE;
    return this.claudeRepo.runJson<unknown>({
      promptFileName: new TextVo("review-judge.md"),
      usageContext: buildPrClaudeUsageContext({
        stage: "Review",
        pullRequestNumber: ctx.pullRequest.pullRequestNumber,
        headBranch: ctx.pullRequest.headBranch.getValue(),
        projectBasePattern: ctx.config.branches?.projectBase?.getValue(),
        linkedIssueNumber:
          ctx.linkedIssue?.issueNumber ?? ctx.pullRequest.linkedIssueNumber,
      }),
      tools: new TextVo(judgeTools),
      allowedTools: new TextVo(judgeTools),
      maxTurns: new PositiveIntVo(judgeMaxTurns),
      model: new TextVo(
        config.anthropic?.models?.reviewJudge?.getValue() ??
          CLAUDE_DEFAULT_MODELS.reviewJudge,
      ),
      effort: config.anthropic?.efforts?.reviewJudge,
      maxBudgetUsd: config.anthropic?.maxBudgetUsd?.reviewJudge,
      oidcConfig: config.anthropic?.oidc,
      cwd: cwd !== undefined ? new TextVo(cwd) : undefined,
      variables: TemplateVariablesVo.fromPlain({
        ISSUE_TITLE: linkedIssue?.title.getValue() || m.noLinkedIssue,
        ISSUE_BODY: linkedIssue?.body.getValue() || "",
        HUMAN_COMMENTS: this.kanbanLogic.formatHumanIssueComments(
          ctx.linkedIssueComments ?? [],
          undefined,
          locale,
        ),
        GUARDRAIL_REPORT_JSON: JSON.stringify(
          {
            passed: guardrailResult.passed.getValue(),
            changedFilesCount: guardrailResult.changedFilesCount.getValue(),
            totalLinesChanged: guardrailResult.totalLinesChanged.getValue(),
            changedFiles: guardrailResult.changedFiles.map((f) => f.getValue()),
            violations: guardrailResult.violations.map((v) => v.getValue()),
          },
          null,
          2,
        ),
        PR_DIFF: rawDiff.slice(0, 35_000),
        OUTPUT_LANGUAGE: config.language.getValue(),
        CURRENT_VERSION_LABEL: (
          this.versionLogic?.resolveVersionBumpFromLabels([
            ...pr.labels,
            ...(linkedIssue?.labels ?? []),
          ]) ?? VersionBumpVo.fromValue(undefined)
        ).toLabel(),
      }),
    });
  }
}
