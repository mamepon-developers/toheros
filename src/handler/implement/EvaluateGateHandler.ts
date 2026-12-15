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
  type EvaluateGateAuditSummaryDto,
  type EvaluateGateContextDto,
  type EvaluateGateResultDto,
  type EvaluateGateThinkResultDto,
  parseReviewJudgeOutput,
  type ReviewGateCommentInputDto,
  type ReviewGateVerdictDto,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, fail, ok } from "../../../core/entities/errors/index.ts";
import {
  formatQualityGateFailure,
  type IShellExecutor,
  withoutTestCommand,
} from "../../../core/entities/utility/index.ts";
import {
  EvaluateGateOutcomeVo,
  EvaluateGateVerdictVo,
  FlagVo,
  ItemStateVo,
  type LabelName,
  PositiveIntVo,
  TemplateVariablesVo,
  TextVo,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IEvaluateGateThinkResultLogic } from "../../logic/interfaces/IEvaluateGateThinkResultLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type {
  AiJudgeResultInputDto,
  IRiskLogic,
} from "../../logic/interfaces/IRiskLogic.ts";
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
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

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
   * 実差分に基づく version_bump が現在の version:* より上位の場合のみ、Issue / PR のラベル更新と
   * PR base の feature/tag-<x.y.z> への切替を行う（降格はしない）。競合・失敗時は失敗理由を返す。
   */
  private async promoteVersion(
    ctx: EvaluateGateContextDto,
    rawBump: unknown,
  ): Promise<{
    readonly promoted?: VersionBumpVo;
    readonly failure?: string;
  }> {
    const v = this.versionLogic;
    if (!v || typeof rawBump !== "string") return {};
    const normalized = rawBump.trim().toLowerCase();
    if (!["patch", "minor", "major"].includes(normalized)) return {};
    const { pullRequest: pr, linkedIssue, config } = ctx,
      required = VersionBumpVo.fromValue(normalized),
      labels: LabelName[] = [...pr.labels, ...(linkedIssue?.labels ?? [])],
      current = v.resolveVersionBumpFromLabels(labels);
    if (required.compareTo(current) <= 0) return {};
    try {
      await this.prPresenter.syncVersionLabel(
        pr.repository,
        pr.pullRequestNumber,
        required,
      );
      if (linkedIssue)
        await this.kanbanPresenter.syncVersionLabel(
          pr.repository,
          linkedIssue.issueNumber,
          required,
          { target: "issue" },
        );
      const base = pr.baseBranch.getValue(),
        tagPattern = config.branches.tag,
        baseIsSwitchable =
          tagPattern.extractVersion(base) !== null ||
          (ctx.defaultBranch !== undefined &&
            base === ctx.defaultBranch.getValue());
      if (baseIsSwitchable && ctx.defaultBranch) {
        const tag = await resolveTagBaseBranch({
          versionLogic: v,
          prPresenter: this.prPresenter,
          repository: pr.repository,
          labels: [required.toLabel()],
          defaultBranch: ctx.defaultBranch,
          tagPattern,
        });
        if (tag && tag.baseBranch.getValue() !== base)
          await this.prPresenter.updatePullRequestBase(
            pr.repository,
            pr.pullRequestNumber,
            tag.baseBranch,
          );
      }
      return { promoted: required };
    } catch (err) {
      return { failure: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * 書き込み直前に PR / 紐付き Issue を再読込し、前提（PR・Issue が Open、AI ラベル保持、
   * Issue が InReview/InProgress）が崩れていれば true（stale）。再読込手段が無い場合は検証しない。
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
        await Promise.resolve(
          this.issuePresenter.removeAiLabel?.(
            repo,
            linkedIssue.issueNumber,
            config.aiLabel,
          ),
        ).catch(() => {});
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          `${m.gate2CiFailedWaitComment(prNum.getValue())}\n\n${m.qualityGateFailureDetail(
            detailText,
            false,
          )}`,
        );
      }
      await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
      return fail(ErrorCode.ExternalServiceError, detailText);
    }

    const locale = config.locale.getValue(),
      waitStatus = this.failureStatus(),
      audit = think.audit ?? null,
      promotion = audit?.versionBump
        ? await this.promoteVersion(ctx, audit.versionBump.getValue())
        : {},
      promoteFailed = promotion.failure !== undefined,
      verdictApproved = think.verdict.getValue() === "approve",
      approved = verdictApproved && !promoteFailed;
    if (audit && pr.headSha) {
      await Promise.resolve(
        this.prPresenter.recordCheckRun?.(repo, {
          name: new TextVo(GATE2_CHECK_RUN_NAME),
          headSha: pr.headSha,
          externalId: new TextVo(String(prNum.getValue())),
          conclusion: new TextVo(approved ? "success" : "neutral"),
          title: new TextVo(verdictApproved ? "Gate 2 passed" : "Gate 2 held"),
          summary: new TextVo(audit.aiReason.getValue() || "-"),
        }),
      ).catch(() => {});
    }
    const auditComment = this.buildApplyAuditComment(
      ctx,
      audit,
      verdictApproved,
      m,
    );
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(config.board),
        status: approved ? this.targetStatus() : waitStatus,
        ...(audit
          ? {
              impact: audit.keepRiskLabels.getValue() ? null : audit.impact,
              severity: audit.keepRiskLabels.getValue() ? null : audit.severity,
            }
          : {}),
      });
      if (!approved) {
        await Promise.resolve(
          this.issuePresenter.removeAiLabel?.(
            repo,
            linkedIssue.issueNumber,
            config.aiLabel,
          ),
        ).catch(() => {});
      } else if (!this.riskLogic.hasLabel(linkedIssue.labels, config.aiLabel)) {
        await Promise.resolve(
          this.issuePresenter.addLabels?.(repo, linkedIssue.issueNumber, [
            config.aiLabel,
          ]),
        ).catch(() => {});
      }
      if (approved && config.guardrails.gate2.enabled.getValue() === false) {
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
      if (promoteFailed) {
        await this.issuePresenter.postWaitComment?.(
          repo,
          linkedIssue.issueNumber,
          m.promoteHoldWaitReason(
            prNum.getValue(),
            promotion.failure ?? "",
            m.runLogSuffix(ctx.runUrl?.getValue()),
          ),
          locale,
          WaitReasonCategory.ReleaseHold,
          config.aiLabel,
        );
      }
    } else if (!approved && auditComment) {
      await this.prPresenter.postComment?.(repo, prNum, auditComment);
    }
    await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, approved);
    return ok(ErrorCode.Success, {
      outcome: EvaluateGateOutcomeVo.Evaluated,
      verdict: null,
      promotedVersionBump: promotion.promoted,
    });
  }

  private buildApplyAuditComment(
    ctx: EvaluateGateContextDto,
    audit: EvaluateGateAuditSummaryDto | null,
    verdictApproved: boolean,
    m: ReturnType<typeof getMessages>,
  ): string | null {
    const { pullRequest: pr, config } = ctx,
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
        !this.riskLogic.isAllowedInMatrix(
          audit.impact,
          audit.severity,
          g2.riskMatrix,
        ),
      specDisallowed =
        !verdictApproved &&
        g2.checkSpecAlignment.getValue() !== false &&
        !audit.specAligned.getValue(),
      reasonParts: string[] = [];
    if (audit.aiReason.getValue().trim())
      reasonParts.push(audit.aiReason.getValue().trim());
    if (riskDisallowed) {
      const allowedCells = this.riskLogic.formatAllowedRiskCells(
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
        nextStatus: verdictApproved
          ? this.targetStatus()
          : this.failureStatus(),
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
    if (typeof this.issuePresenter.renderReviewGateComment === "function") {
      return this.issuePresenter.renderReviewGateComment({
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

  async handle(
    ctx: EvaluateGateReloadableContext,
  ): Promise<LogicResult<EvaluateGateResultDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    const cwd = ctx.cwd?.getValue();
    if (
      !this.riskLogic.hasLabel(pr.labels, config.aiLabel) &&
      !(
        linkedIssue &&
        this.riskLogic.hasLabel(linkedIssue.labels, config.aiLabel)
      )
    ) {
      return ok(ErrorCode.Success, {
        outcome: EvaluateGateOutcomeVo.Skipped,
        verdict: null,
      });
    }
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
      if (await this.isStaleState(ctx)) return this.staleResult();
      const detail = formatQualityGateFailure(ciErr);
      if (linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          ...configuredBoardOption(config.board),
          status: this.failureStatus(),
        });
        await Promise.resolve(
          this.issuePresenter.removeAiLabel?.(
            repo,
            linkedIssue.issueNumber,
            config.aiLabel,
          ),
        ).catch(() => {});
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          `${m.gate2CiFailedWaitComment(prNum.getValue())}\n\n${m.qualityGateFailureDetail(
            detail.block,
            detail.truncated,
          )}`,
        );
      }
      await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, false);
      return fail(
        ErrorCode.ExternalServiceError,
        ciErr instanceof Error ? ciErr.message : String(ciErr),
      );
    }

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
    if (config.guardrails.gate2.enabled.getValue() === false) {
      if (await this.isStaleState(ctx)) return this.staleResult();
      if (linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          ...configuredBoardOption(config.board),
          status: this.targetStatus(),
        });
        await this.issuePresenter.postComment(
          repo,
          linkedIssue.issueNumber,
          m.gate2DisabledEligibleComment(prNum.getValue()),
        );
      }
      await this.prPresenter.setAutoReleaseGateLabel(repo, prNum, true);
      return ok(ErrorCode.Success, {
        outcome: EvaluateGateOutcomeVo.Gate2DisabledEligible,
        verdict: null,
      });
    }

    const guardrailResult = this.diffGuardrailLogic.evaluate({
      numstatOutput: numstat,
      rawDiffOutput: rawDiff,
      guardrails: config.guardrails,
    });
    // 決定論的に判定が確定する場合（ハード違反で Wait 確定 / AI 判定項目がすべて無効）は Claude 呼び出しを省略する
    const hardViolation = guardrailResult.passed.getValue() === false,
      aiChecksDisabled =
        config.guardrails.gate2.checkRiskMatrix.getValue() === false &&
        config.guardrails.gate2.checkSpecAlignment.getValue() === false,
      skipAiJudge = hardViolation || aiChecksDisabled;
    // レイヤー 3（Decision）有効時はツール無し・1 ターンで判定する。
    const decisionEnabled = config.guardrails.decision.enabled.getValue(),
      judgeTools = decisionEnabled ? CLAUDE_TOOLS_NONE : CLAUDE_TOOLS_JUDGE,
      judgeMaxTurns = decisionEnabled
        ? CLAUDE_MAX_TURNS_TOOLLESS
        : CLAUDE_MAX_TURNS.REVIEW_JUDGE;
    const aiJudgeRaw = skipAiJudge
      ? null
      : await this.claudeRepo.runJson<unknown>({
          promptFileName: new TextVo("review-judge.md"),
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
                changedFiles: guardrailResult.changedFiles.map((f) =>
                  f.getValue(),
                ),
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
    if (await this.isStaleState(ctx)) return this.staleResult();
    const aiJudge =
        aiJudgeRaw === null
          ? null
          : unwrapParsed(parseReviewJudgeOutput(aiJudgeRaw)),
      aiJudgeResult: AiJudgeResultInputDto = aiJudge
        ? {
            impact: aiJudge.impact?.getValue(),
            severity: aiJudge.severity?.getValue(),
            spec_aligned: aiJudge.specAligned?.getValue(),
          }
        : {},
      promotion = await this.promoteVersion(
        ctx,
        aiJudge?.versionBump?.getValue(),
      );
    const verdict = this.riskLogic.evaluateGate2({
      guardrailResult,
      // 省略時は空の判定結果を渡し、Impact / Severity を Medium へフォールバックさせる
      aiJudgeResult,
      guardrails: config.guardrails,
      locale,
    });
    // AI 判定項目がすべて無効（かつハード違反なし）の場合は、フォールバック値で impact / severity ラベルを上書きしない
    const keepRiskLabels = aiChecksDisabled && !hardViolation;
    const aiReason = skipAiJudge
      ? hardViolation
        ? m.gate2SkipAiHardViolationReason
        : m.gate2SkipAiChecksDisabledReason
      : (aiJudge?.reason?.getValue() ?? "");
    const promoteFailed = promotion.failure !== undefined;
    const waitStatus = this.failureStatus();
    const resolvedStatus = promoteFailed
      ? waitStatus
      : verdict.eligible.getValue()
        ? this.targetStatus()
        : waitStatus;
    if (pr.headSha)
      await Promise.resolve(
        this.prPresenter.recordCheckRun?.(repo, {
          name: new TextVo(GATE2_CHECK_RUN_NAME),
          headSha: pr.headSha,
          externalId: new TextVo(String(prNum.getValue())),
          conclusion: new TextVo(
            verdict.eligible.getValue() && !promoteFailed
              ? "success"
              : "neutral",
          ),
          title: new TextVo(
            verdict.eligible.getValue() ? "Gate 2 passed" : "Gate 2 held",
          ),
          summary: new TextVo(aiReason || "-"),
        }),
      ).catch(() => {});
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(config.board),
        status: resolvedStatus,
        impact: keepRiskLabels ? null : verdict.impact,
        severity: keepRiskLabels ? null : verdict.severity,
      });
      if (promoteFailed || resolvedStatus.equals(waitStatus))
        await Promise.resolve(
          this.issuePresenter.removeAiLabel?.(
            repo,
            linkedIssue.issueNumber,
            config.aiLabel,
          ),
        ).catch(() => {});
      await this.issuePresenter.postComment(
        repo,
        linkedIssue.issueNumber,
        this.issuePresenter.renderReviewGateComment({
          pullRequestNumber: prNum,
          guardrail: guardrailResult,
          verdict,
          aiReason: new TextVo(aiReason),
          locale: config.locale,
        }),
      );
    }
    if (promoteFailed && linkedIssue)
      await this.issuePresenter.postWaitComment(
        repo,
        linkedIssue.issueNumber,
        m.promoteHoldWaitReason(
          prNum.getValue(),
          promotion.failure ?? "",
          m.runLogSuffix(ctx.runUrl?.getValue()),
        ),
        locale,
        WaitReasonCategory.ReleaseHold,
        config.aiLabel,
      );
    // Issue 側のリスク・ステータス・コメント書き込み完了後に PR ラベルを付与し、auto-merge-gate3 起動時の未反映競合を防ぐ。
    await this.prPresenter.setAutoReleaseGateLabel(
      repo,
      prNum,
      verdict.eligible.getValue() && !promoteFailed,
    );
    return ok(ErrorCode.Success, {
      outcome: EvaluateGateOutcomeVo.Evaluated,
      verdict,
      promotedVersionBump: promotion.promoted,
    });
  }
}
