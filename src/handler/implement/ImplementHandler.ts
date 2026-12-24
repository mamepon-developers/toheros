import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import type {
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementStageContextDto,
  ImplementThinkOutputDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  resolveImplementArtifactPaths,
  toLabelNameList,
  toOptionalTextVo,
  toTextVo,
  toTrimmedTextVoList,
} from "../../../core/entities/utility/index.ts";
import {
  BodyVo,
  type BranchName,
  FlagVo,
  ImplementPrepareOutcomeVo,
  type KanbanStatus,
  stringifyWithVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchNamingLogic } from "../../logic/interfaces/IBranchNamingLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IExecutionProfileLogic } from "../../logic/interfaces/IExecutionProfileLogic.ts";
import type { IFileBundleLogic } from "../../logic/interfaces/IFileBundleLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRevisionLogic } from "../../logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IWorkspaceFileReader } from "../../workspace/interfaces/IWorkspaceFileReader.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
  IImplementThinkHandler,
  ImplementContextDto,
} from "../interfaces/IImplementHandler.ts";
import { ImplementThinkHandler } from "./ImplementThinkHandler.ts";
import { resolveTagBaseBranch } from "./TagBaseBranchResolver.ts";

@injectable()
export class ImplementHandler implements IImplementHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.BranchNamingLogic)
    private readonly branchNamingLogic: IBranchNamingLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RevisionLogic)
    private readonly revisionLogic: IRevisionLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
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
    @inject(DI_TYPES.FileBundleLogic)
    private readonly fileBundleLogic: IFileBundleLogic,
    @inject(DI_TYPES.WorkspaceFileReader)
    private readonly fileReader: IWorkspaceFileReader,
    @inject(DI_TYPES.ExecutionProfileLogic)
    private readonly executionProfileLogic?: IExecutionProfileLogic,
  ) {}

  private collectFileBundle(
    issueBody: string,
    config: ImplementContextDto["config"],
    cwd?: TextVo | string,
  ): TextVo {
    if (!this.fileBundleLogic || !this.fileReader) return new TextVo("");
    try {
      const extracted = this.fileBundleLogic.extractCandidatePaths(
        toTextVo(issueBody),
      );
      if (extracted.length === 0) return new TextVo("");
      const editable = this.fileBundleLogic.filterEditablePaths(
        toTrimmedTextVoList(extracted),
        config.guardrails.protectedGlobs,
      );
      if (editable.length === 0) return new TextVo("");
      const loaded = this.fileReader.readSafeTextFiles(
        toTrimmedTextVoList(editable),
        { cwd: toOptionalTextVo(cwd) },
      );
      if (loaded.length === 0) return new TextVo("");
      return this.fileBundleLogic.buildBundle({
        candidates: loaded,
        protectedGlobs: config.guardrails.protectedGlobs,
      }).formatted;
    } catch {
      return new TextVo("");
    }
  }

  private failureStatus(): KanbanStatus {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveFailureStatus("implementer");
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
        fileBundle: new TextVo(""),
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
    // 親が別リポジトリなら統合ブランチ・childIssue パターンは使わず、通常 PR とする。
    const crossRepoParent =
        ctx.issue.parentInDifferentRepository?.getValue() ?? false,
      parentLabelsVo = ctx.parentLabels
        ? toLabelNameList(ctx.parentLabels)
        : undefined;
    let baseDec = this.branchNamingLogic.resolveImplementationBaseBranch({
      defaultBranch: ctx.defaultBranch,
      parentIssueNumber: ctx.parentIssueNumber,
      parentLabels: parentLabelsVo,
      parentEvents: ctx.parentEvents,
      projectBranchExists: ctx.projectBranchExists,
      projectBranchPattern: config.branches.projectBase,
      parentInDifferentRepository: crossRepoParent,
    });
    try {
      // Policy 1: 同一リポジトリの親グループが存在するのに統合ブランチが未作成なら自動作成する。
      if (
        !baseDec.isProjectBranch &&
        !crossRepoParent &&
        ctx.projectBranchExists !== true
      ) {
        const potentialProjectDec =
          this.branchNamingLogic.resolveImplementationBaseBranch({
            defaultBranch: ctx.defaultBranch,
            parentIssueNumber: ctx.parentIssueNumber,
            parentLabels: parentLabelsVo,
            parentEvents: ctx.parentEvents,
            projectBranchExists: true,
            projectBranchPattern: config.branches.projectBase,
            parentInDifferentRepository: false,
          });
        if (potentialProjectDec.isProjectBranch) {
          await this.prPresenter.createRemoteBranchFromBase(
            repo,
            potentialProjectDec.baseBranch,
            ctx.defaultBranch,
          );
          baseDec = potentialProjectDec;
        }
      }
      // Policy 2: 子 Issue 着手時も対応する tag ブランチが未作成なら作成しておく。
      if (baseDec.isProjectBranch) {
        await resolveTagBaseBranch({
          versionLogic: this.versionLogic,
          prPresenter: this.prPresenter,
          repository: repo,
          labels: [...(ctx.parentLabels ?? []), ...issue.labels],
          defaultBranch: ctx.defaultBranch,
          tagPattern: config.branches.tag,
        }).catch(() => {});
      }
      const workingBranch = this.branchNamingLogic.buildIssueWorkingBranch({
        issueNumber: num,
        hasParentProject: baseDec.isProjectBranch && !crossRepoParent,
        branches: config.branches,
      });
      const baseBranch = await this.resolveStandaloneBase(ctx, baseDec);
      const baseVal = baseBranch.getValue(),
        workVal = workingBranch.getValue(),
        resume = ctx.detectReviewResume
          ? await ctx.detectReviewResume(workingBranch).catch(() => null)
          : null,
        existingOpenPr =
          !resume && ctx.detectOpenPullRequest
            ? await ctx.detectOpenPullRequest(workingBranch).catch(() => null)
            : null,
        continuingExistingPr = Boolean(resume || existingOpenPr),
        activePrNumber = resume?.pullRequestNumber ?? existingOpenPr ?? null;
      let resumeDiff = "";
      if (continuingExistingPr) {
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
        expectedRemote = continuingExistingPr
          ? baseSha
          : this.git.remoteBranchSha(workingBranch, { cwd: ctx.cwd }),
        currentIssueBody = ctx.reloadIssueBody
          ? await ctx.reloadIssueBody()
          : issue.body.getValue(),
        fileBundle = this.collectFileBundle(currentIssueBody, config, ctx.cwd),
        contextJson = stringifyWithVo({
          lockKey,
          repository: repo.getValue(),
          issueNumber: num.getValue(),
          baseBranch: baseVal,
          workingBranch: workVal,
          isProjectBranch: baseDec.isProjectBranch,
          baseSha: baseSha.getValue(),
          expectedRemote: expectedRemote?.getValue() ?? null,
          pullRequestNumber: activePrNumber?.getValue() ?? null,
          currentIssueBody,
          resumeDiff,
          fileBundle: fileBundle.getValue(),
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
        pullRequestNumber: activePrNumber,
        contextJson: new TextVo(contextJson),
        fileBundle,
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

  async think(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>> {
    const delegate =
      this.thinkDelegate ??
      new ImplementThinkHandler(
        this.configLogic,
        this.kanbanLogic,
        this.revisionLogic,
        this.claudeRepo,
        this.issuePresenter,
        this.shell,
        this.git,
        this.executionProfileLogic,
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

  async escalateWait(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (!this.applyDelegate)
      return fail(
        ErrorCode.InternalError,
        "IImplementApplyHandler is not bound in this container.",
      );
    return this.applyDelegate.escalateWait(ctx, prepared);
  }

  async failThink(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<ImplementResultDto>> {
    if (!this.applyDelegate)
      return fail(
        ErrorCode.InternalError,
        "IImplementApplyHandler is not bound in this container.",
      );
    return this.applyDelegate.failThink(ctx, prepared, reason);
  }
}
