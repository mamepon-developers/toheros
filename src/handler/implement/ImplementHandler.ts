import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_JUDGE,
  CLAUDE_TOOLS_NONE,
  formatAgentExecutionFailureComment,
  formatUnmetAcceptanceComment,
  getMessages,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  emptyRevisionSummary,
  filterRevisionReplies,
  type ImplementPrepareDto,
  type ImplementResultDto,
  type ImplementStageContextDto,
  type ImplementThinkOutputDto,
  parseAcceptanceCheckOutput,
  parseRevisionSummary,
  type RevisionSummaryDto,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  extractProtectedPathFailureReason,
  formatQualityGateFailure,
  type IShellExecutor,
  resolveImplementArtifactPaths,
  shellQuote,
  withoutTestCommand,
} from "../../../core/entities/utility/index.ts";
import {
  BodyVo,
  type BranchName,
  FlagVo,
  GitAuthorVo,
  ImplementOutcomeVo,
  ImplementPrepareOutcomeVo,
  type KanbanStatus,
  PositiveIntVo,
  type PullRequestNumber,
  stringifyWithVo,
  TemplateVariablesVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IProjectLogic } from "../../logic/interfaces/IProjectLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
  IImplementThinkHandler,
  ImplementContextDto,
} from "../interfaces/IImplementHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";
import { ImplementThinkHandler } from "./ImplementThinkHandler.ts";
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

@injectable()
export class ImplementHandler implements IImplementHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.ProjectLogic) private readonly projectLogic: IProjectLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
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
    @inject(DI_TYPES.ImplementThinkHandler)
    // 任意: 隔離コンテナ側で解決されるデリゲートで、未指定時は自身で処理するため
    @optional()
    private readonly thinkDelegate: IImplementThinkHandler | undefined,
    @inject(DI_TYPES.ImplementApplyHandler)
    // 任意: 隔離コンテナ側で解決されるデリゲートで、未指定時は自身で処理するため
    @optional()
    private readonly applyDelegate: IImplementApplyHandler | undefined,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
  ) {}

  private targetStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveTargetStatus("implementer");
  }

  private failureStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveFailureStatus("implementer");
  }

  private inProgressStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveInProgressStatus("implementer");
  }

  /** 親 Project を持たない単体 Issue の base を feature/tag-<x.y.z> へ解決する。 */
  private async resolveStandaloneBase(
    ctx: ImplementContextDto,
    baseDec: { baseBranch: BranchName; isProjectBranch: boolean },
  ): Promise<BranchName> {
    if (baseDec.isProjectBranch) return baseDec.baseBranch;
    const tag = await resolveTagBaseBranch({
      versionLogic: this.versionLogic,
      prPresenter: this.prPresenter,
      repository: ctx.issue.repository,
      labels: ctx.issue.labels,
      defaultBranch: ctx.defaultBranch,
      tagPattern: ctx.config.branches.tag,
    });
    return tag?.baseBranch ?? baseDec.baseBranch;
  }

  async prepare(
    ctx: ImplementContextDto,
  ): Promise<LogicResult<ImplementPrepareDto>> {
    // prepare は外部書き込みを一切行わない（書き込みは apply が最新状態の再読込後に行う）。
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      repo = issue.repository,
      num = issue.issueNumber,
      lockKeyVo = this.stateTransition.resolveLockKey({
        stage: "implementer",
        repository: repo,
        issueNumber: num,
      }),
      lockKey = lockKeyVo.getValue();
    const emptyPrep = (
      outcome: ImplementPrepareOutcomeVo,
      escalation?: { reason: string; status: KanbanStatus },
    ): LogicResult<ImplementPrepareDto> =>
      ok(ErrorCode.Success, {
        outcome,
        workingBranch: null,
        baseBranch: null,
        isProjectBranch: new FlagVo(false),
        lockKey: lockKeyVo,
        baseSha: null,
        expectedRemote: null,
        resume: null,
        resumeDiff: new TextVo(""),
        currentIssueBody: issue.body,
        pullRequestNumber: null,
        contextJson: new TextVo("{}"),
        parentIssueNumber: ctx.parentIssueNumber ?? null,
        escalationReason: escalation ? new TextVo(escalation.reason) : null,
        escalationStatus: escalation?.status ?? null,
      });
    const gate1 = this.riskLogic.evaluateGate1({
      labels: issue.labels,
      aiLabel: config.aiLabel,
      guardrails: config.guardrails,
      locale,
    });
    if (!gate1.eligible && gate1.skipWithoutEscalation)
      return emptyPrep(ImplementPrepareOutcomeVo.Skipped);
    if (!gate1.eligible)
      return emptyPrep(ImplementPrepareOutcomeVo.EscalatedWait, {
        reason: gate1.reason,
        status: gate1.nextStatusOnReject ?? this.failureStatus(),
      });
    const baseDec = this.projectLogic.resolveImplementationBaseBranch({
        defaultBranch: ctx.defaultBranch,
        parentIssueNumber: ctx.parentIssueNumber,
        parentLabels: ctx.parentLabels,
        parentEvents: ctx.parentEvents,
        projectBranchExists: ctx.projectBranchExists,
        projectBranchPattern: config.branches.projectBase,
      }),
      workingBranch = this.projectLogic.buildIssueWorkingBranch({
        issueNumber: num,
        hasParentProject: baseDec.isProjectBranch,
        branches: config.branches,
      });
    let baseBranch = baseDec.baseBranch;
    try {
      baseBranch = await this.resolveStandaloneBase(ctx, baseDec);
      const baseVal = baseBranch.getValue(),
        workVal = workingBranch.getValue(),
        resume = ctx.detectReviewResume
          ? await ctx.detectReviewResume(workingBranch).catch(() => null)
          : null;
      let resumeDiff = "";
      if (resume) {
        this.git.checkoutBranch(baseBranch, workingBranch, "work", {
          cwd: ctx.cwd,
        });
        resumeDiff = this.git.diffAgainst(baseBranch, 35_000, { cwd: ctx.cwd });
      } else {
        this.git.checkoutBranch(baseBranch, workingBranch, "base", {
          cwd: ctx.cwd,
        });
      }
      const baseSha = this.git.headSha({ cwd: ctx.cwd }),
        expectedRemote = resume
          ? baseSha
          : (this.git.remoteBranchSha?.(workingBranch, { cwd: ctx.cwd }) ??
            null),
        currentIssueBody = ctx.reloadIssueBody
          ? await ctx.reloadIssueBody()
          : issue.body.getValue(),
        contextJson = stringifyWithVo({
          lockKey,
          repository: repo.getValue(),
          issueNumber: num.getValue(),
          baseBranch: baseVal,
          workingBranch: workVal,
          isProjectBranch: baseDec.isProjectBranch,
          baseSha: baseSha.getValue(),
          expectedRemote: expectedRemote?.getValue() ?? null,
          pullRequestNumber: resume?.pullRequestNumber.getValue() ?? null,
          currentIssueBody,
          resumeDiff,
          resume: resume
            ? {
                pullRequestNumber: resume.pullRequestNumber.getValue(),
                targetReview: resume.targetReview,
                inlineComments: resume.inlineComments,
                reviewFeedbackMarkdown:
                  resume.reviewFeedbackMarkdown.getValue(),
                iteration: resume.iteration.getValue(),
              }
            : null,
          issue: {
            state: issue.state.getValue(),
            title: issue.title.getValue(),
            body: issue.body.getValue(),
            labels: issue.labels.map((l) => l.getValue()),
          },
          config,
          defaultBranch: ctx.defaultBranch.getValue(),
          parentIssueNumber: ctx.parentIssueNumber?.getValue() ?? null,
          issueComments: ctx.issueComments ?? [],
          commitAuthor: ctx.commitAuthor ?? null,
          runUrl: ctx.runUrl ?? null,
        });
      if (ctx.artifactDir) {
        mkdirSync(ctx.artifactDir, { recursive: true });
        writeFileSync(
          resolveImplementArtifactPaths(ctx.artifactDir).contextPath,
          contextJson,
          "utf8",
        );
      }
      return ok(ErrorCode.Success, {
        outcome: ImplementPrepareOutcomeVo.Ready,
        workingBranch,
        baseBranch,
        isProjectBranch: new FlagVo(baseDec.isProjectBranch),
        lockKey: lockKeyVo,
        baseSha,
        expectedRemote,
        resume,
        resumeDiff: new TextVo(resumeDiff),
        currentIssueBody: new BodyVo(currentIssueBody),
        pullRequestNumber: resume?.pullRequestNumber ?? null,
        contextJson: new TextVo(contextJson),
        parentIssueNumber: ctx.parentIssueNumber ?? null,
        escalationReason: null,
        escalationStatus: null,
      });
    } catch (err) {
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  /** prepare 失敗時の Wait 退避（prepare 自体は外部書き込みを行わないため handle 側で実施）。 */
  private async retreatPrepareFailure(
    ctx: ImplementContextDto,
    prep: { readonly code: ErrorCode; readonly message?: string },
  ): Promise<LogicResult<ImplementResultDto>> {
    const loc = ctx.config.locale.getValue(),
      m = getMessages(loc);
    await this.kanbanPresenter
      .syncIssueLabels({
        repository: ctx.issue.repository,
        issueNumber: ctx.issue.issueNumber,
        ...configuredBoardOption(ctx.config.board),
        status: this.failureStatus(),
      })
      .catch(() => {});
    await this.issuePresenter
      .postWaitComment(
        ctx.issue.repository,
        ctx.issue.issueNumber,
        m.implementErrorWaitReason(m.runLogSuffix(ctx.runUrl)),
        loc,
        WaitReasonCategory.ExecutionError,
        ctx.config.aiLabel,
      )
      .catch(() => {});
    return fail(prep.code, prep.message ?? "Prepare stage failed.");
  }

  async think(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>> {
    const delegate =
      this.thinkDelegate ??
      new ImplementThinkHandler(
        this.configLogic,
        this.kanbanLogic,
        this.prMergeLogic,
        this.claudeRepo,
        this.issuePresenter,
        this.shell,
        this.git,
      );
    return delegate.think(ctx, prepared);
  }

  async apply(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (!this.applyDelegate)
      return fail(
        ErrorCode.InternalError,
        "IImplementApplyHandler is not bound in this container.",
      );
    return this.applyDelegate.apply(ctx, prepared, thought);
  }

  async failThink(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (!this.applyDelegate?.failThink)
      return fail(
        ErrorCode.InternalError,
        "IImplementApplyHandler is not bound in this container.",
      );
    return this.applyDelegate.failThink(ctx, prepared, reason);
  }

  async handle(
    ctx: ImplementContextDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (this.applyDelegate) {
      const probe = this.git.headSha({ cwd: ctx.cwd });
      if (probe.isValid()) {
        const prep = await this.prepare(ctx);
        if (!prep.success) return this.retreatPrepareFailure(ctx, prep);
        if (!prep.data)
          return fail(ErrorCode.InternalError, "Prepare stage returned empty.");
        if (
          prep.data.outcome.equals(ImplementPrepareOutcomeVo.EscalatedWait) &&
          this.applyDelegate.escalateWait
        )
          return this.applyDelegate.escalateWait(ctx, prep.data);
        if (!prep.data.outcome.equals(ImplementPrepareOutcomeVo.Ready))
          return ok(ErrorCode.Success, {
            outcome: prep.data.outcome.equals(
              ImplementPrepareOutcomeVo.EscalatedWait,
            )
              ? ImplementOutcomeVo.EscalatedWait
              : ImplementOutcomeVo.Skipped,
            pullRequestNumber: null,
            workingBranch: null,
            baseBranch: null,
          });
        const thought = await this.think(ctx, prep.data);
        if (!thought.success || !thought.data) {
          const loc = ctx.config.locale.getValue(),
            m = getMessages(loc);
          await this.kanbanPresenter
            .syncIssueLabels({
              repository: ctx.issue.repository,
              issueNumber: ctx.issue.issueNumber,
              ...configuredBoardOption(ctx.config.board),
              status: this.failureStatus(),
            })
            .catch(() => {});
          await this.issuePresenter
            .postWaitComment(
              ctx.issue.repository,
              ctx.issue.issueNumber,
              m.implementErrorWaitReason(m.runLogSuffix(ctx.runUrl)),
              loc,
              WaitReasonCategory.ExecutionError,
              ctx.config.aiLabel,
            )
            .catch(() => {});
          return !thought.success
            ? thought
            : fail(ErrorCode.InternalError, "Think stage returned empty.");
        }
        this.shell.run("git reset --hard HEAD && git clean -fd", {
          cwd: ctx.cwd,
        });
        return this.apply(ctx, prep.data, thought.data);
      }
    }
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = issue.repository,
      num = issue.issueNumber;
    const gate1 = this.riskLogic.evaluateGate1({
      labels: issue.labels,
      aiLabel: config.aiLabel,
      guardrails: config.guardrails,
      locale,
    });
    if (!gate1.eligible && gate1.skipWithoutEscalation)
      return ok(ErrorCode.Success, {
        outcome: ImplementOutcomeVo.Skipped,
        pullRequestNumber: null,
        workingBranch: null,
        baseBranch: null,
      });
    if (!gate1.eligible) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
        ...configuredBoardOption(config.board),
        status: gate1.nextStatusOnReject ?? this.failureStatus(),
      });
      await this.issuePresenter.postWaitComment(
        repo,
        num,
        gate1.reason,
        locale,
        WaitReasonCategory.GateRejected,
        config.aiLabel,
      );
      return ok(ErrorCode.Success, {
        outcome: ImplementOutcomeVo.EscalatedWait,
        pullRequestNumber: null,
        workingBranch: null,
        baseBranch: null,
      });
    }
    const baseDec = this.projectLogic.resolveImplementationBaseBranch({
      defaultBranch: ctx.defaultBranch,
      parentIssueNumber: ctx.parentIssueNumber,
      parentLabels: ctx.parentLabels,
      parentEvents: ctx.parentEvents,
      projectBranchExists: ctx.projectBranchExists,
      projectBranchPattern: config.branches.projectBase,
    });
    const workingBranch = this.projectLogic.buildIssueWorkingBranch({
      issueNumber: num,
      hasParentProject: baseDec.isProjectBranch,
      branches: config.branches,
    });
    await this.kanbanPresenter.syncIssueLabels({
      repository: repo,
      issueNumber: num,
      ...configuredBoardOption(config.board),
      status: this.inProgressStatus(),
    });
    let createdPrNumber: number | null = null;
    let baseBranch = baseDec.baseBranch;
    let resumePrNumber: PullRequestNumber | null = null;
    let failureNotice: string | null = null;
    try {
      baseBranch = await this.resolveStandaloneBase(ctx, baseDec);
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd: ctx.cwd },
      );
      const resume = ctx.detectReviewResume
        ? await ctx.detectReviewResume(workingBranch).catch(() => null)
        : null;
      let resumeDiff = "";
      if (resume) {
        resumePrNumber = resume.pullRequestNumber;
        await this.prPresenter
          .clearAutoReleaseGateLabels(repo, resume.pullRequestNumber)
          .catch(() => {});
        this.git.checkoutBranch(baseBranch, workingBranch, "work", {
          cwd: ctx.cwd,
        });
        resumeDiff = this.git.diffAgainst(baseBranch, 35_000, { cwd: ctx.cwd });
      } else
        this.git.checkoutBranch(baseBranch, workingBranch, "base", {
          cwd: ctx.cwd,
        });
      const humanComments = this.kanbanLogic.formatHumanIssueComments(
        ctx.issueComments ?? [],
        undefined,
        locale,
      );
      const reviewSection = resume
        ? m.implementResumeReviewSection(
            resume.pullRequestNumber.getValue(),
            resume.reviewFeedbackMarkdown.getValue() || m.noFeedbackBody,
            resumeDiff || m.noDiff,
          )
        : "";
      let agentError: unknown = null;
      try {
        await this.claudeRepo.runAgent({
          promptFileName: new TextVo("implementer.md"),
          allowedTools: new TextVo(CLAUDE_TOOLS_AGENT_WRITE),
          maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.IMPLEMENTER),
          model: new TextVo(
            config.anthropic?.models?.implementer?.getValue() ??
              CLAUDE_DEFAULT_MODELS.implementer,
          ),
          effort: config.anthropic?.efforts?.implementer,
          maxBudgetUsd: config.anthropic?.maxBudgetUsd?.implementer,
          oidcConfig: config.anthropic?.oidc,
          cwd: ctx.cwd !== undefined ? new TextVo(ctx.cwd) : undefined,
          variables: TemplateVariablesVo.fromPlain({
            ISSUE_NUMBER: num.getValue(),
            ISSUE_TITLE: issue.title.getValue(),
            ISSUE_BODY: issue.body.getValue(),
            HUMAN_COMMENTS: humanComments,
            REVIEW_FEEDBACK_SECTION: reviewSection,
            REPO_CONFIG_JSON:
              this.configLogic.buildPromptRepoConfigJson(config),
            CMD_LINT: config.commands.lint.getValue(),
            CMD_TYPECHECK: config.commands.typecheck.getValue(),
            CMD_BUILD: config.commands.build.getValue(),
            CMD_TEST: config.commands.test.getValue(),
            OUTPUT_LANGUAGE: config.language.getValue(),
          }),
        });
      } catch (agentErr) {
        agentError = agentErr;
      }
      // エージェント途中終了・品質ゲート失敗・受け入れ条件未達でも、変更があれば PR を作成・更新したうえで Wait にする。
      let qualityGateError: unknown = null;
      try {
        this.shell.runQualityGates(withoutTestCommand(config.commands), {
          restoreFormatterChanges: true,
          cwd: ctx.cwd,
        });
      } catch (gateErr) {
        qualityGateError = gateErr;
      }
      if (!this.git.hasUncommittedChanges({ cwd: ctx.cwd })) {
        if (agentError !== null) {
          throw agentError;
        }
        if (qualityGateError !== null) {
          const detail = formatQualityGateFailure(qualityGateError);
          failureNotice = m.qualityGateFailureDetail(
            detail.block,
            detail.truncated,
          );
          throw qualityGateError;
        }
        throw new Error("No code changes were produced by Claude Code.");
      }
      const author = ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT,
        msg = resume
          ? `fix: address review feedback on #${resume.pullRequestNumber.getValue()} (resumed from Wait)`
          : `feat: implement #${num.getValue()} (${issue.title.getValue()})`;
      this.shell.run(
        `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())} && git add -A && git commit -m ${shellQuote(msg)}`,
        { cwd: ctx.cwd },
      );
      const currentBody = ctx.reloadIssueBody
        ? await ctx.reloadIssueBody()
        : issue.body.getValue();
      let workingBody = currentBody;
      let unmetIndices: number[] = [];
      const unchecked =
        this.issuePresenter.extractUncheckedChecklist(workingBody);
      if (
        unchecked.length > 0 &&
        qualityGateError === null &&
        agentError === null
      ) {
        // レイヤー 3（Decision）有効時はツール無し・1 ターンで検収する。
        const decisionEnabled = config.guardrails.decision.enabled.getValue(),
          checkerTools = decisionEnabled
            ? CLAUDE_TOOLS_NONE
            : CLAUDE_TOOLS_JUDGE,
          checkerMaxTurns = decisionEnabled
            ? CLAUDE_MAX_TURNS_TOOLLESS
            : CLAUDE_MAX_TURNS.ACCEPTANCE_CHECKER;
        try {
          const checkRaw = await this.claudeRepo.runJson<unknown>({
            promptFileName: new TextVo("acceptance-checker.md"),
            tools: new TextVo(checkerTools),
            allowedTools: new TextVo(checkerTools),
            maxTurns: new PositiveIntVo(checkerMaxTurns),
            model: new TextVo(
              config.anthropic?.models?.acceptanceChecker?.getValue() ??
                CLAUDE_DEFAULT_MODELS.acceptanceChecker,
            ),
            effort: config.anthropic?.efforts?.acceptanceChecker,
            maxBudgetUsd: config.anthropic?.maxBudgetUsd?.acceptanceChecker,
            oidcConfig: config.anthropic?.oidc,
            cwd: ctx.cwd !== undefined ? new TextVo(ctx.cwd) : undefined,
            variables: TemplateVariablesVo.fromPlain({
              ISSUE_NUMBER: num.getValue(),
              ISSUE_TITLE: issue.title.getValue(),
              ISSUE_BODY: workingBody,
              HUMAN_COMMENTS: humanComments,
              CHECKLIST_ITEMS_JSON: stringifyWithVo(unchecked),
              QUALITY_GATES_STATUS: m.allQualityGatesPassed,
              IMPLEMENTED_DIFF: this.git.diffAgainst(baseBranch, 35_000, {
                cwd: ctx.cwd,
              }),
              OUTPUT_LANGUAGE: config.language.getValue(),
            }),
          });
          const check = unwrapParsed(parseAcceptanceCheckOutput(checkRaw));
          workingBody = this.issuePresenter.applyVerifiedChecklist(
            workingBody,
            check.verifiedIndices.map((n) => n.getValue()),
          );
          unmetIndices = check.unmetRequiredIndices.map((n) => n.getValue());
        } catch (e) {
          agentError = e;
        }
      }
      // 保護領域（.github/** 等）への変更は push 前に拒否する。push 後に検出しても、
      // 改ざんされたワークフロー定義が pull_request イベントでシークレット付きで実行されてしまうため。
      const protectedChanges = this.prMergeLogic.findProtectedPathChanges(
        this.git.changedFiles(baseBranch, { cwd: ctx.cwd }).join("\n"),
        config.guardrails.protectedGlobs,
      );
      if (protectedChanges.length > 0)
        throw new Error(
          `Refusing to push changes to protected paths: ${protectedChanges.join(", ")}`,
        );
      this.prPresenter.pushBranch(workingBranch, {
        forceWithLease: true,
        cwd: ctx.cwd,
      });
      const hasFailure =
        agentError !== null ||
        qualityGateError !== null ||
        unmetIndices.length > 0;
      if (resume && !hasFailure) {
        const prVal = resume.pullRequestNumber.getValue(),
          headCommitSha = this.git.headSha({ cwd: ctx.cwd }),
          changedFiles = this.git.changedFilesInLastCommit({ cwd: ctx.cwd });
        const replyTargets =
          this.prMergeLogic.selectRevisionReplyTargetComments(
            resume.inlineComments,
            resume.targetReview.id,
          );
        const sumOut = await this.claudeRepo
          .runJson<unknown>({
            promptFileName: new TextVo("revision-summarizer.md"),
            tools: new TextVo(CLAUDE_TOOLS_NONE),
            maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS_TOOLLESS),
            model: new TextVo(
              config.anthropic?.models?.revisionSummarizer?.getValue() ??
                CLAUDE_DEFAULT_MODELS.revisionSummarizer,
            ),
            effort: config.anthropic?.efforts?.revisionSummarizer,
            maxBudgetUsd: config.anthropic?.maxBudgetUsd?.revisionSummarizer,
            oidcConfig: config.anthropic?.oidc,
            cwd: ctx.cwd !== undefined ? new TextVo(ctx.cwd) : undefined,
            variables: TemplateVariablesVo.fromPlain({
              PR_NUMBER: prVal,
              ITERATION: resume.iteration.getValue(),
              MAX_ITERATIONS: config.guardrails.maxReviewIterations.getValue(),
              REVIEW_FEEDBACK_MARKDOWN:
                resume.reviewFeedbackMarkdown.getValue() || m.noFeedbackBody,
              REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
                replyTargets.map((c) => ({
                  id: c.id.getValue(),
                  path: c.path.getValue(),
                  line:
                    c.line?.getValue() ?? c.originalLine?.getValue() ?? null,
                  body: c.body.getValue(),
                })),
              ),
              REVISION_DIFF: this.git.diffLastCommit(35_000, { cwd: ctx.cwd }),
              OUTPUT_LANGUAGE: config.language.getValue(),
            }),
          })
          .then((raw) =>
            filterRevisionReplies(
              unwrapParsed(parseRevisionSummary(raw)),
              replyTargets.map((c) => c.id.getValue()),
            ),
          )
          .catch((): RevisionSummaryDto => emptyRevisionSummary());
        await this.prPresenter
          .postComment(
            repo,
            resume.pullRequestNumber,
            this.prMergeLogic.buildRevisionSummaryComment({
              reviewerLogin: resume.targetReview.user?.login?.getValue(),
              reviewUrl: resume.targetReview.htmlUrl?.getValue(),
              iteration: resume.iteration.getValue(),
              maxIterations: config.guardrails.maxReviewIterations.getValue(),
              commitSha: headCommitSha,
              summary: sumOut.summary.getValue(),
              changedFiles,
              resumedFromWait: true,
              locale,
            }),
          )
          .catch(() => {});
        await Promise.resolve(
          this.prPresenter.recordRevisionCheckRun?.(
            repo,
            headCommitSha,
            resume.targetReview.id,
          ),
        ).catch(() => {});
        for (const { commentId, reply } of sumOut.replies) {
          const id = commentId.getValue();
          await this.prPresenter
            .replyToReviewComment(
              repo,
              resume.pullRequestNumber,
              replyTargets
                .find((c) => c.id.getValue() === id)
                ?.inReplyToId?.getValue() ?? id,
              reply.getValue(),
            )
            .catch(() => {});
        }
      }
      const rendered = this.prPresenter.renderIssuePr({
        issueNumber: num,
        issueTitle: issue.title,
        headBranch: workingBranch,
        baseBranch,
        parentProjectIssueNumber: baseDec.isProjectBranch
          ? ctx.parentIssueNumber
          : null,
        template: config.pullRequest.issue,
        ...(ctx.repoRoot ? { repoRoot: new TextVo(ctx.repoRoot) } : {}),
        locale: config.locale,
        issueKeyPrefix: config.issueKeyPrefix,
      });
      const prRes = await this.prPresenter.createOrUpdatePullRequest(repo, {
          headBranch: workingBranch,
          baseBranch,
          title: rendered.title,
          body: rendered.body,
        }),
        pr = prRes.pullRequest;
      if (!pr) throw new Error("Pull request was not returned.");
      const prUrl = pr.htmlUrl.getValue();
      createdPrNumber = pr.pullRequestNumber.getValue();
      await this.prPresenter.addLabels(repo, pr.pullRequestNumber, [
        config.aiLabel,
      ]);
      // PR 作成後に失敗内容を PR コメントへ残し、例外を投げて catch 側で Wait 同期 + Wait コメント + fail を行う（InReview へは同期しない）。
      if (hasFailure) {
        if (workingBody !== currentBody) {
          await this.issuePresenter
            .updateIssueBody(repo, num, workingBody)
            .catch(() => {});
        }
        const notices: string[] = [];
        if (agentError !== null) {
          const detail = formatQualityGateFailure(agentError);
          notices.push(
            formatAgentExecutionFailureComment(
              detail.block,
              detail.truncated,
              locale,
            ),
          );
        }
        if (qualityGateError !== null) {
          const detail = formatQualityGateFailure(qualityGateError);
          notices.push(
            m.qualityGateFailureDetail(detail.block, detail.truncated),
          );
        }
        if (unmetIndices.length > 0) {
          const uSet = new Set(unmetIndices);
          const unmetItems = unchecked
            .filter((i) => uSet.has(i.index.getValue()))
            .map((i) => i.text.getValue());
          notices.push(
            formatUnmetAcceptanceComment(unmetIndices, unmetItems, locale),
          );
        }
        failureNotice = notices.join("\n\n");
        await this.prPresenter
          .postComment(repo, pr.pullRequestNumber, failureNotice)
          .catch(() => {});
        if (agentError !== null) throw agentError;
        if (qualityGateError !== null) throw qualityGateError;
        throw new Error(
          `Unmet required acceptance criteria indices: [${unmetIndices.join(", ")}]`,
        );
      }
      const resumeLogin = resume?.targetReview.user?.login?.getValue();
      const reviewers = [
        ...(resumeLogin ? [resumeLogin] : []),
        ...config.reviewers.map((r) => r.getValue()),
      ].filter(Boolean);
      if (reviewers.length > 0)
        await this.prPresenter.requestReviewers(
          repo,
          pr.pullRequestNumber,
          reviewers,
        );
      const nextBody = this.issuePresenter.upsertPullRequestSection(
        workingBody,
        prUrl,
        rendered.title.getValue(),
        pr.pullRequestNumber.getValue(),
      );
      if (nextBody !== currentBody)
        await this.issuePresenter.updateIssueBody(repo, num, nextBody);
      if (baseDec.isProjectBranch && ctx.parentIssueNumber)
        await this.issuePresenter
          .linkChildPullRequestToParent(
            repo,
            ctx.parentIssueNumber,
            num,
            prUrl,
            rendered.title.getValue(),
            pr.pullRequestNumber.getValue(),
          )
          .catch(() => {});
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: num,
        ...configuredBoardOption(config.board),
        status: this.targetStatus(),
      });
      return ok(ErrorCode.Success, {
        outcome: ImplementOutcomeVo.Implemented,
        pullRequestNumber: pr.pullRequestNumber,
        workingBranch,
        baseBranch,
        resumedFromWait: new FlagVo(Boolean(resume)),
      });
    } catch (err) {
      const protectedReason = extractProtectedPathFailureReason(err);
      if (protectedReason !== null && resumePrNumber !== null) {
        await this.prPresenter
          .setAutoReleaseGateLabel?.(repo, resumePrNumber, false)
          .catch(() => {});
        await this.prPresenter
          .postComment(repo, resumePrNumber, protectedReason)
          .catch(() => {});
      }
      const detailSuffix =
        createdPrNumber !== null && failureNotice !== null
          ? `\n\nPR: #${createdPrNumber}\n\n${failureNotice}`
          : failureNotice !== null
            ? `\n\n${failureNotice}`
            : protectedReason !== null
              ? `\n\n${protectedReason}`
              : "";
      await this.kanbanPresenter
        .syncIssueLabels({
          repository: repo,
          issueNumber: num,
          ...configuredBoardOption(config.board),
          status: this.failureStatus(),
        })
        .catch(() => {});
      await this.issuePresenter
        .postWaitComment(
          repo,
          num,
          m.implementErrorWaitReason(m.runLogSuffix(ctx.runUrl)) + detailSuffix,
          locale,
          WaitReasonCategory.ExecutionError,
          config.aiLabel,
        )
        .catch(() => {});
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
