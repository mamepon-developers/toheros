import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_AGENT_WRITE,
  getMessages,
  LABEL_AUTO_RELEASE_BLOCKED,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type MergeEligibleOptionsDto,
  type PatchArtifactDto,
  type PromoteReleaseLatestStateDto,
  type PromoteReleasePrepareDto,
  type PromoteReleaseResultDto,
  type PromoteReleaseStageContextDto,
  serializePatchArtifact,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type IShellExecutor,
  resolvePromoteReleaseArtifactPaths,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  CommitSha,
  FlagVo,
  GitAuthorVo,
  IssueNumber,
  ItemStateVo,
  MergeConflictActionVo,
  PositiveIntVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  stringifyWithVo,
  TemplateVariablesVo,
  TextVo,
  ThinkResultStatusVo,
  TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiffGuardrailLogic } from "../../logic/interfaces/IDiffGuardrailLogic.ts";
import type { IPatchVerificationLogic } from "../../logic/interfaces/IPatchVerificationLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IVersionLogic } from "../../logic/interfaces/IVersionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../../repository/interfaces/IOidcAuthProvider.ts";
import type { IGitPublisher } from "../../workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IPromoteReleaseHandler,
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../interfaces/IPromoteReleaseHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

type AnyPromoteContext =
  | PromoteReleaseContextDto
  | PromoteReleaseStageContextDto;
const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

@injectable()
export class PromoteReleaseHandler implements IPromoteReleaseHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
    @inject(DI_TYPES.OidcAuthProvider)
    private readonly oidcAuth: IOidcAuthProvider,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.PullRequestPresenter)
    private readonly prPresenter: IPullRequestPresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly workspace: IGitWorkspace,
    @inject(DI_TYPES.GitPublisher)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    private readonly publisher: IGitPublisher | undefined,
    @inject(DI_TYPES.PatchVerificationLogic)
    // 任意: Decide/Think 用の隔離コンテナには登録されず、Apply 用コンテナのみに登録されるため
    @optional()
    private readonly patchVerifier: IPatchVerificationLogic | undefined,
    @inject(DI_TYPES.VersionLogic)
    private readonly versionLogic: IVersionLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.BranchLogic)
    private readonly branchLogic: IBranchLogic,
  ) {}

  private targetStatus(): ReturnType<
    IStateTransitionLogic["resolveTargetStatus"]
  > {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveTargetStatus(
      "approve-release",
      undefined,
      new TransitionEventVo("pull_request_review.submitted"),
    );
  }

  private failureStatus(): ReturnType<
    IStateTransitionLogic["resolveFailureStatus"]
  > {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    return this.stateTransition.resolveFailureStatus("approve-release");
  }

  /**
   * 既に人間が手動マージした親 Project 統合 PR（feature/base-issue-* -> feature/tag-<x.y.z>）か判定する。
   */
  private isMergedProjectIntegrationOnTag(
    ctx: AnyPromoteContext,
    latest?: PromoteReleaseLatestStateDto | null,
  ): boolean {
    const { pullRequest: pr, config } = ctx,
      tagPattern = config.branches?.tag,
      base = pr.baseBranch.getValue(),
      head = pr.headBranch.getValue();
    if (
      !tagPattern?.extractVersion(base) ||
      tagPattern.extractVersion(head) !== null
    )
      return false;
    const projectPattern = config.branches.projectBase.getValue(),
      esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      isProjectHead = new RegExp(
        `^${projectPattern.split("{{ISSUE_NUMBER}}").map(esc).join("\\d+")}$`,
      ).test(head);
    if (!isProjectHead) return false;
    const state = latest?.prState ?? ctx.prState,
      rawMerged =
        latest?.prMerged !== undefined
          ? latest.prMerged?.getValue()
          : ctx.prMerged instanceof FlagVo
            ? ctx.prMerged.getValue()
            : ctx.prMerged;
    return state.equals(ItemStateVo.Closed) && rawMerged === true;
  }

  /**
   * feature/issue-* / feature/base-issue-* が feature/tag-<x.y.z> にマージされた際、
   * feature/tag-<x.y.z> → デフォルトブランチのリリース候補 PR を作成／更新する（best-effort）。
   * develop へのマージ自体は Gate 3 で自動マージ禁止とし、必ず人間が判断する。
   */
  private async upsertReleaseCandidatePr(
    ctx: AnyPromoteContext,
    options?: { readonly closesLinkedIssue?: boolean },
  ): Promise<void> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      tagPattern = config.branches?.tag,
      version = tagPattern?.extractVersion(pr.baseBranch.getValue());
    if (
      !tagPattern ||
      !version ||
      tagPattern.extractVersion(pr.headBranch.getValue()) !== null ||
      !this.versionLogic ||
      typeof this.prPresenter.createOrUpdateReleaseCandidatePr !== "function"
    )
      return;
    try {
      const bump = this.versionLogic.resolveVersionBumpFromLabels([
        ...pr.labels,
        ...(linkedIssue?.labels ?? []),
      ]);
      await this.prPresenter.createOrUpdateReleaseCandidatePr(pr.repository, {
        version: version.replace(/^v/, ""),
        bump,
        headBranch: pr.baseBranch,
        baseBranch: ctx.defaultBranch,
        includedPullRequests: [
          {
            number: pr.pullRequestNumber.getValue(),
            title: pr.title.getValue(),
          },
        ],
        ...(options?.closesLinkedIssue && linkedIssue
          ? { closesIssueNumbers: [linkedIssue.issueNumber.getValue()] }
          : {}),
        locale: config.locale.getValue(),
        reviewers: config.reviewers.map((r) => r.getValue()).filter(Boolean),
      });
    } catch {
      /* リリース候補 PR の作成失敗はマージ結果に影響させない */
    }
  }

  private async escalateWait(
    ctx: AnyPromoteContext,
    reason: string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    await this.prPresenter.setAutoReleaseGateLabel(
      ctx.pullRequest.repository,
      ctx.pullRequest.pullRequestNumber,
      false,
    );
    const locale = ctx.config.locale.getValue(),
      m = getMessages(locale),
      holdBody = m.promoteHoldWaitReason(
        ctx.pullRequest.pullRequestNumber.getValue(),
        reason,
        m.runLogSuffix(optStr(ctx.runUrl)),
      );
    if (ctx.linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: ctx.pullRequest.repository,
        issueNumber: ctx.linkedIssue.issueNumber,
        ...configuredBoardOption(ctx.config.board),
        status: this.failureStatus(),
      });
      await this.issuePresenter.postWaitComment(
        ctx.pullRequest.repository,
        ctx.linkedIssue.issueNumber,
        holdBody,
        locale,
        WaitReasonCategory.ReleaseHold,
        ctx.config.aiLabel,
      );
    } else {
      await this.prPresenter.postComment?.(
        ctx.pullRequest.repository,
        ctx.pullRequest.pullRequestNumber,
        holdBody,
      );
    }
    return ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.EscalatedWait,
      rebased: new FlagVo(false),
      explicitlyClosedIssue: new FlagVo(false),
      advancedParent: new FlagVo(false),
    });
  }

  private async finalizeMerged(
    ctx: AnyPromoteContext,
    rebased: boolean,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, linkedIssue } = ctx,
      repo = pr.repository;
    let explicitlyClosedIssue = false;
    if (
      pr.labels.some(
        (l) =>
          l.getValue().trim().toLowerCase() ===
          LABEL_AUTO_RELEASE_BLOCKED.toLowerCase(),
      )
    ) {
      await this.prPresenter.setAutoReleaseGateLabel(
        repo,
        pr.pullRequestNumber,
        true,
      );
    }
    await this.upsertReleaseCandidatePr(ctx);
    if (linkedIssue) {
      await this.kanbanPresenter.syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(ctx.config.board),
        status: this.targetStatus(),
      });
      if (
        this.prMergeLogic.shouldExplicitlyCloseLinkedIssueAfterMerge({
          baseBranch: pr.baseBranch,
          defaultBranch: ctx.defaultBranch,
          tagPattern: ctx.config.branches?.tag,
        }) &&
        linkedIssue.state.equals(ItemStateVo.Open)
      ) {
        await this.issuePresenter.closeIssue(repo, linkedIssue.issueNumber);
        explicitlyClosedIssue = true;
      }
    }
    return ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.Merged,
      rebased: new FlagVo(rebased),
      explicitlyClosedIssue: new FlagVo(explicitlyClosedIssue),
      advancedParent: new FlagVo(false),
      parentIssueNumber: linkedIssue?.issueNumber ?? null,
    });
  }

  private unwrap(
    r: LogicResult<PromoteReleaseResultDto>,
  ): PromoteReleaseResultDto {
    return (
      (r.success ? r.data : undefined) ?? {
        outcome: PromoteReleaseOutcomeVo.EscalatedWait,
        rebased: new FlagVo(false),
        explicitlyClosedIssue: new FlagVo(false),
        advancedParent: new FlagVo(false),
      }
    );
  }

  private commitAuthorOf(ctx: AnyPromoteContext): GitAuthorVo {
    return ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT;
  }

  private abortRebase(ctx: AnyPromoteContext): void {
    try {
      this.shell.run("git rebase --abort", { cwd: optStr(ctx.cwd) });
    } catch {
      /* ignore */
    }
  }

  private withDirectError(prepared: PromoteReleasePrepareDto, msg: string) {
    const directErr = prepared.directMergeError.getValue();
    return directErr ? `${msg} (direct merge error: ${directErr})` : msg;
  }

  private async failWithWait(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    err: unknown,
  ): Promise<LogicResult<never>> {
    const msg = err instanceof Error ? err.message : String(err);
    await this.escalateWait(ctx, this.withDirectError(prepared, msg));
    return fail(ErrorCode.ExternalServiceError, msg);
  }

  private terminal(
    result: PromoteReleaseResultDto,
    extra: Partial<PromoteReleasePrepareDto> = {},
  ): LogicResult<PromoteReleasePrepareDto> {
    const outcome = result.outcome.equals(PromoteReleaseOutcomeVo.Merged)
      ? PromoteReleasePrepareOutcomeVo.Merged
      : result.outcome.equals(PromoteReleaseOutcomeVo.EscalatedWait)
        ? PromoteReleasePrepareOutcomeVo.EscalatedWait
        : PromoteReleasePrepareOutcomeVo.Skipped;
    return ok(ErrorCode.Success, {
      outcome,
      directMergeError: new TextVo(""),
      rebaseClean: new FlagVo(true),
      conflictedFiles: [],
      baseSha: null,
      expectedRemote: null,
      result,
      contextJson: new TextVo("{}"),
      ...extra,
    });
  }

  /** readOnly 時は Wait 書き込みを行わず escalated_wait + 理由を返す（書き込みは apply が担う）。 */
  private async hold(
    ctx: AnyPromoteContext,
    reason: string,
    readOnly: boolean,
    extra: Partial<PromoteReleasePrepareDto> = {},
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    if (readOnly)
      return this.terminal(
        {
          outcome: PromoteReleaseOutcomeVo.EscalatedWait,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        },
        { escalationReason: new TextVo(reason), ...this.keysOf(ctx), ...extra },
      );
    return this.terminal(
      this.unwrap(await this.escalateWait(ctx, reason)),
      extra,
    );
  }

  private keysOf(ctx: AnyPromoteContext) {
    if (!this.stateTransition) {
      throw new Error("IStateTransitionLogic is required.");
    }
    const branches = ctx.config.branches;
    const branchIssue = this.branchLogic
      ? this.branchLogic.extractIssueNumberFromBranch(
          ctx.pullRequest.headBranch.getValue(),
          [
            branches?.issue?.getValue() ?? "",
            branches?.childIssue?.getValue() ?? "",
            branches?.projectBase?.getValue() ?? "",
            "ai/issue-{{ISSUE_NUMBER}}",
          ].filter(Boolean),
        )
      : null;
    const resolvedIssueNumber =
      ctx.linkedIssue?.issueNumber ??
      ctx.pullRequest.linkedIssueNumber ??
      branchIssue;
    return {
      lockKey: this.stateTransition.resolveLockKey({
        stage: "approve-release",
        repository: ctx.pullRequest.repository,
        issueNumber: resolvedIssueNumber,
        pullRequestNumber: ctx.pullRequest.pullRequestNumber,
      }),
      parentIssueNumber: ctx.linkedIssue?.issueNumber ?? null,
    };
  }

  private async prepareEligible(
    ctx: PromoteReleaseContextDto,
    opts: MergeEligibleOptionsDto = {},
    readOnly = false,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    const action = this.prMergeLogic.evaluateMergeConflictAction({
      mergeable: ctx.mergeable,
      mergeableState: ctx.mergeableState,
      autoRebaseOnConflict: config.guardrails.autoRebaseOnConflict,
      locale,
    });
    if (action.action.equals(MergeConflictActionVo.EscalateWait))
      return this.hold(ctx, action.reason.getValue(), readOnly);
    // rebase / AI 競合解消 / 品質ゲートは PR ヘッドのコードを実行し得るため、禁止時は直接マージのみ許可する。
    const allowRebase = opts.allowRebase?.getValue() !== false;
    if (
      !allowRebase &&
      !action.action.equals(MergeConflictActionVo.MergeDirect)
    )
      return this.hold(ctx, action.reason.getValue(), readOnly);
    let directMergeError = "";
    if (readOnly && action.action.equals(MergeConflictActionVo.MergeDirect))
      return this.terminal(
        {
          outcome: PromoteReleaseOutcomeVo.Merged,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        },
        {
          outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
          result: null,
          ...this.keysOf(ctx),
        },
      );
    if (action.action.equals(MergeConflictActionVo.MergeDirect)) {
      try {
        await this.prPresenter.squashMerge(repo, prNum);
        return this.terminal(
          this.unwrap(await this.finalizeMerged(ctx, false)),
        );
      } catch (err) {
        directMergeError = err instanceof Error ? err.message : String(err);
        if (!allowRebase || !config.guardrails.autoRebaseOnConflict.getValue())
          return this.terminal(
            this.unwrap(
              await this.escalateWait(
                ctx,
                `${m.promoteDirectMergeFailedNoRebaseReason} (${directMergeError})`,
              ),
            ),
          );
      }
    }
    const base: PromoteReleasePrepareDto = {
      outcome: PromoteReleasePrepareOutcomeVo.Ready,
      directMergeError: new TextVo(directMergeError),
      rebaseClean: new FlagVo(true),
      conflictedFiles: [],
      baseSha: null,
      expectedRemote: null,
      result: null,
      contextJson: new TextVo("{}"),
    };
    const baseRef = pr.baseBranch.getValue(),
      headRef = pr.headBranch.getValue();
    try {
      const author = this.commitAuthorOf(ctx);
      this.shell.run(
        `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())}`,
        { cwd: ctx.cwd },
      );
      this.workspace.checkoutBranch(pr.baseBranch, pr.headBranch, "work", {
        cwd: ctx.cwd,
      });
      const expectedRemote = this.workspace.headSha({ cwd: ctx.cwd });
      const baseSha = CommitSha.of(
        this.shell
          .capture(`git rev-parse ${shellQuote(`origin/${baseRef}`)}`, {
            cwd: ctx.cwd,
          })
          .trim(),
      );
      let rebaseClean = true;
      try {
        this.shell.run(`git rebase ${shellQuote(`origin/${baseRef}`)}`, {
          cwd: ctx.cwd,
        });
      } catch {
        rebaseClean = false;
      }
      let conflicted: string[] = [];
      if (!rebaseClean) {
        conflicted = this.workspace.conflictedFiles({ cwd: ctx.cwd });
        const allow = this.prMergeLogic.canAttemptAiConflictResolution({
          conflictedFiles: conflicted,
          protectedGlobs: config.guardrails.protectedGlobs,
          hasAnthropicAuth:
            ctx.hasAnthropicAuth ??
            this.oidcAuth.hasConfiguredAuth(undefined, config.anthropic?.oidc),
          locale,
        });
        if (!allow.allowed) {
          this.abortRebase(ctx);
          return this.hold(
            ctx,
            this.withDirectError(base, allow.reason),
            readOnly,
            { directMergeError: new TextVo(directMergeError) },
          );
        }
      }
      const contextJson = stringifyWithVo({
        repository: repo.getValue(),
        prNumber: prNum.getValue(),
        prState: ctx.prState.getValue(),
        baseRef,
        headRef,
        prTitle: pr.title.getValue(),
        prBody: pr.body.getValue(),
        prLabels: pr.labels.map((l) => l.getValue()),
        linkedIssue: linkedIssue
          ? {
              issueNumber: linkedIssue.issueNumber.getValue(),
              state: linkedIssue.state.getValue(),
              title: linkedIssue.title.getValue(),
              body: linkedIssue.body.getValue(),
              labels: linkedIssue.labels.map((l) => l.getValue()),
            }
          : null,
        config,
        defaultBranch: ctx.defaultBranch.getValue(),
        mergeable: ctx.mergeable ?? null,
        mergeableState: ctx.mergeableState ?? null,
        prMerged: ctx.prMerged ?? null,
        headCiState: ctx.headCiState ?? null,
        commitAuthor: ctx.commitAuthor ?? null,
        runUrl: ctx.runUrl ?? null,
        directMergeError,
        rebaseClean,
        conflictedFiles: conflicted,
        baseSha: baseSha.getValue(),
        headSha: expectedRemote.getValue(),
      });
      if (ctx.artifactDir) {
        if (!rebaseClean) this.abortRebase(ctx);
        mkdirSync(ctx.artifactDir, { recursive: true });
        writeFileSync(
          resolvePromoteReleaseArtifactPaths(ctx.artifactDir).contextPath,
          contextJson,
          "utf8",
        );
      }
      return ok(ErrorCode.Success, {
        ...base,
        rebaseClean: new FlagVo(rebaseClean),
        conflictedFiles: conflicted.map((f) => new TextVo(f)),
        baseSha,
        expectedRemote,
        contextJson: new TextVo(contextJson),
        ...(readOnly ? this.keysOf(ctx) : {}),
      });
    } catch (err) {
      this.abortRebase(ctx);
      return this.hold(
        ctx,
        this.withDirectError(
          base,
          err instanceof Error ? err.message : String(err),
        ),
        readOnly,
        { directMergeError: new TextVo(directMergeError) },
      );
    }
  }

  private async finishPrepared(
    ctx: PromoteReleaseContextDto,
    prep: LogicResult<PromoteReleasePrepareDto>,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const prepared = prep.success ? prep.data : undefined;
    if (!prepared) return fail(ErrorCode.InternalError, "prepare failed.");
    if (
      !prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.Ready) &&
      prepared.result
    )
      return ok(ErrorCode.Success, prepared.result);
    const escalated = ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.EscalatedWait,
      rebased: new FlagVo(false),
      explicitlyClosedIssue: new FlagVo(false),
      advancedParent: new FlagVo(false),
    });
    const thought = await this.think(ctx, prepared);
    if (!thought.success) return escalated;
    const applied = await this.apply(ctx, prepared, thought.data ?? null);
    return applied.success ? applied : escalated;
  }

  async prepare(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    if (this.isMergedProjectIntegrationOnTag(ctx)) {
      return this.terminal(
        {
          outcome: PromoteReleaseOutcomeVo.Merged,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        },
        {
          outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect,
          result: null,
          ...this.keysOf(ctx),
        },
      );
    }
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      prNum = pr.pullRequestNumber;
    const promo = this.prMergeLogic.evaluateReleasePromotion({
      issueNumber:
        linkedIssue?.issueNumber ?? new IssueNumber(prNum.getValue()),
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      aiLabel: config.aiLabel,
      headCiState: ctx.headCiState ?? null,
      locale,
    });
    if (!promo.shouldPromote.getValue()) {
      const deferPendingCi =
          ctx.headCiState?.getValue() === "pending" &&
          promo.reason.getValue() !== "Skipped.",
        routeToApply = promo.escalateToWait.getValue() || deferPendingCi;
      return this.terminal(
        {
          outcome: routeToApply
            ? PromoteReleaseOutcomeVo.EscalatedWait
            : PromoteReleaseOutcomeVo.Skipped,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        },
        {
          ...this.keysOf(ctx),
          escalationReason: routeToApply ? promo.reason : null,
        },
      );
    }
    return this.prepareEligible(ctx, {}, true);
  }

  /** 従来互換（handle）用: 昇格判定込みで外部書き込みを含む prepare を行う。 */
  private async prepareLegacy(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>> {
    if (this.isMergedProjectIntegrationOnTag(ctx)) {
      await this.upsertReleaseCandidatePr(ctx, { closesLinkedIssue: true });
      return this.terminal({
        outcome: PromoteReleaseOutcomeVo.Merged,
        rebased: new FlagVo(false),
        explicitlyClosedIssue: new FlagVo(false),
        advancedParent: new FlagVo(false),
      });
    }
    const { pullRequest: pr, linkedIssue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      repo = pr.repository,
      prNum = pr.pullRequestNumber;
    const promo = this.prMergeLogic.evaluateReleasePromotion({
      issueNumber:
        linkedIssue?.issueNumber ?? new IssueNumber(prNum.getValue()),
      prState: ctx.prState,
      prLabels: pr.labels,
      linkedIssueLabels: linkedIssue?.labels,
      aiLabel: config.aiLabel,
      headCiState: ctx.headCiState ?? null,
      locale,
    });
    if (!promo.shouldPromote.getValue()) {
      if (promo.escalateToWait.getValue() && linkedIssue) {
        await this.kanbanPresenter.syncIssueLabels({
          repository: repo,
          issueNumber: linkedIssue.issueNumber,
          ...configuredBoardOption(config.board),
          status: this.failureStatus(),
        });
        await this.issuePresenter.postWaitComment(
          repo,
          linkedIssue.issueNumber,
          m.promoteHoldWaitReason(
            prNum.getValue(),
            promo.reason.getValue(),
            m.runLogSuffix(ctx.runUrl),
          ),
          locale,
          WaitReasonCategory.ReleaseHold,
          config.aiLabel,
        );
      }
      return this.terminal({
        outcome: promo.escalateToWait.getValue()
          ? PromoteReleaseOutcomeVo.EscalatedWait
          : PromoteReleaseOutcomeVo.Skipped,
        rebased: new FlagVo(false),
        explicitlyClosedIssue: new FlagVo(false),
        advancedParent: new FlagVo(false),
      });
    }
    return this.prepareEligible(ctx);
  }

  /**
   * 昇格可否判定済みの PR をマージして Release へ進める（人間 Approve 経路と Gate 3 自動マージで共有）。
   */
  async mergeEligible(
    ctx: PromoteReleaseContextDto,
    opts: MergeEligibleOptionsDto = {},
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    return this.finishPrepared(ctx, await this.prepareEligible(ctx, opts));
  }

  /** 競合ファイルの解消のみ Claude で行いパッチ化する。rebase 完了 / commit / push / GitHub 書き込みは行わない。 */
  async think(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>> {
    const cwd = optStr(ctx.cwd),
      artifactDir = optStr(ctx.artifactDir),
      rebaseClean = prepared.rebaseClean.getValue();
    if (!prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.Ready))
      return ok(ErrorCode.Success, null);
    if (rebaseClean && !artifactDir) return ok(ErrorCode.Success, null);
    const { pullRequest: pr, linkedIssue, config } = ctx;
    try {
      if (!prepared.baseSha)
        throw new Error("prepare did not record base SHA.");
      let conflicted = prepared.conflictedFiles.map((f) => f.getValue());
      if (artifactDir) {
        if (!prepared.expectedRemote)
          throw new Error("prepare did not record PR head SHA.");
        const author = this.commitAuthorOf(ctx);
        this.shell.run(
          `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())}`,
          { cwd },
        );
        if (this.workspace.checkoutCommit) {
          this.workspace.checkoutCommit(
            prepared.expectedRemote,
            pr.headBranch,
            { cwd },
          );
        }
        let clean = true;
        try {
          this.shell.run(
            `git rebase ${shellQuote(prepared.baseSha.getValue())}`,
            { cwd },
          );
        } catch {
          clean = false;
        }
        if (!clean) {
          conflicted = this.workspace.conflictedFiles({ cwd });
        }
      }
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd },
      );
      if (!rebaseClean || conflicted.length > 0) {
        await this.claudeRepo.runAgent({
          promptFileName: new TextVo("conflict-resolver.md"),
          allowedTools: new TextVo(CLAUDE_TOOLS_AGENT_WRITE),
          maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.CONFLICT_RESOLVER),
          model: new TextVo(
            config.anthropic?.models?.conflictResolver?.getValue() ??
              CLAUDE_DEFAULT_MODELS.conflictResolver,
          ),
          effort: config.anthropic?.efforts?.conflictResolver,
          maxBudgetUsd: config.anthropic?.maxBudgetUsd?.conflictResolver,
          oidcConfig: config.anthropic?.oidc,
          cwd: cwd !== undefined ? new TextVo(cwd) : undefined,
          variables: TemplateVariablesVo.fromPlain({
            PR_NUMBER: pr.pullRequestNumber.getValue(),
            BASE_BRANCH: pr.baseBranch.getValue(),
            ISSUE_NUMBER: linkedIssue?.issueNumber.getValue() ?? "N/A",
            ISSUE_TITLE: linkedIssue?.title.getValue() || pr.title.getValue(),
            ISSUE_BODY: linkedIssue?.body.getValue() || "",
            CONFLICTED_FILES_LIST: conflicted
              .map((f) => `- \`${f}\``)
              .join("\n"),
            REPO_CONFIG_JSON:
              this.configLogic.buildPromptRepoConfigJson(config),
            OUTPUT_LANGUAGE: config.language.getValue(),
          }),
        });
        const readFn =
          ("readWorkspaceFile" in ctx ? ctx.readWorkspaceFile : undefined) ??
          ((p: string) => readFileSync(p, "utf8"));
        for (const f of conflicted)
          if (this.prMergeLogic.hasUnresolvedConflictMarkers(readFn(f)))
            throw new Error(`Unresolved conflict markers in "${f}".`);
      }
      if (artifactDir) {
        this.shell.runQualityGates(config.commands, { cwd });
      }
      this.shell.run("git add -A", { cwd });
      const artifact = this.workspace.exportPatch(prepared.baseSha, {
        cwd,
      });
      if (artifactDir) {
        this.abortRebase(ctx);
        const thinkResult: ThinkResultDto = {
            schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
            status: ThinkResultStatusVo.Success,
            qualityGates: [
              { name: new TextVo("quality-gates"), passed: new FlagVo(true) },
            ],
            acceptanceCriteria: [],
          },
          paths = resolvePromoteReleaseArtifactPaths(artifactDir);
        mkdirSync(artifactDir, { recursive: true });
        writeFileSync(
          paths.patchPath,
          serializePatchArtifact(artifact),
          "utf8",
        );
        writeFileSync(
          paths.thinkResultPath,
          serializeThinkResult(thinkResult),
          "utf8",
        );
      }
      return ok(ErrorCode.Success, artifact);
    } catch (err) {
      this.abortRebase(ctx);
      if (artifactDir) {
        return fail(
          ErrorCode.ExternalServiceError,
          err instanceof Error ? err.message : String(err),
        );
      }
      return this.failWithWait(ctx, prepared, err);
    }
  }

  private staleResult(
    ctx: AnyPromoteContext,
  ): LogicResult<PromoteReleaseResultDto> {
    return ok(ErrorCode.Success, {
      outcome: PromoteReleaseOutcomeVo.SkippedStaleState,
      rebased: new FlagVo(false),
      explicitlyClosedIssue: new FlagVo(false),
      advancedParent: new FlagVo(false),
      parentIssueNumber: ctx.linkedIssue?.issueNumber ?? null,
    });
  }

  /** 前提（PR Open・Issue Open かつ InReview）が崩れていれば true。再読込手段が無い場合は検証しない。 */
  private isStale(latest: PromoteReleaseLatestStateDto | null): boolean {
    if (!latest) return false;
    if (!latest.prState.equals(ItemStateVo.Open)) return true;
    if (latest.linkedIssue) {
      if (!latest.linkedIssue.state.equals(ItemStateVo.Open)) return true;
      if (!this.stateTransition) {
        throw new Error("IStateTransitionLogic is required.");
      }
      if (
        !this.stateTransition.resolveRule(
          "approve-release",
          undefined,
          new TransitionEventVo("pull_request_review.submitted"),
        ).from[0] ||
        !this.stateTransition
          .resolveRule(
            "approve-release",
            undefined,
            new TransitionEventVo("pull_request_review.submitted"),
          )
          .from.some((f) =>
            latest.linkedIssue?.status
              ? f.equals(latest.linkedIssue.status)
              : false,
          )
      )
        return true;
    }
    return false;
  }

  private async reloadLatest(
    ctx: AnyPromoteContext,
  ): Promise<PromoteReleaseLatestStateDto | null> {
    const reload = (ctx as AnyPromoteContext & PromoteReleaseReloadableContext)
      .reloadLatestState;
    return reload ? reload() : null;
  }

  /** 承認 SHA 不一致: Wait へ落とさず InReview を維持し、通知コメントのみ投稿して正常終了する。 */
  private async skipApprovedShaMismatch(
    ctx: AnyPromoteContext,
    approved: CommitSha | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    if (ctx.linkedIssue && approved) {
      const m = getMessages(ctx.config.locale.getValue());
      await this.issuePresenter.postComment(
        ctx.pullRequest.repository,
        ctx.linkedIssue.issueNumber,
        m.promoteApprovedShaStaleComment(
          ctx.pullRequest.pullRequestNumber.getValue(),
          approved.getValue().slice(0, 7),
        ),
      );
    }
    return this.staleResult(ctx);
  }

  /** ready_direct: 再読込 → 承認 commitId = head.sha 検証 → expectedHeadSha 付き squashMerge。 */
  private async applyDirect(
    ctx: AnyPromoteContext,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const { pullRequest: pr, config } = ctx,
      m = getMessages(config.locale.getValue()),
      latest = await this.reloadLatest(ctx);
    if (this.isMergedProjectIntegrationOnTag(ctx, latest)) {
      await this.upsertReleaseCandidatePr(ctx, { closesLinkedIssue: true });
      return ok(ErrorCode.Success, {
        outcome: PromoteReleaseOutcomeVo.Merged,
        rebased: new FlagVo(false),
        explicitlyClosedIssue: new FlagVo(false),
        advancedParent: new FlagVo(false),
        parentIssueNumber: null,
      });
    }
    if (this.isStale(latest)) return this.staleResult(ctx);
    let expectedHeadSha: CommitSha | undefined;
    if (latest) {
      const approved = latest.approvedCommitId;
      if (!approved) return this.staleResult(ctx);
      if (!latest.headSha || !approved.equals(latest.headSha))
        return this.skipApprovedShaMismatch(ctx, approved);
      expectedHeadSha = approved;
    }
    try {
      await this.prPresenter.squashMerge(
        pr.repository,
        pr.pullRequestNumber,
        undefined,
        expectedHeadSha,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (expectedHeadSha && /409|sha|head branch was modified/i.test(msg))
        return this.staleResult(ctx);
      if (!ctx.linkedIssue) return fail(ErrorCode.ExternalServiceError, msg);
      await this.escalateWait(
        ctx,
        `${m.promoteDirectMergeFailedNoRebaseReason} (${msg})`,
      );
      return fail(ErrorCode.ExternalServiceError, msg);
    }
    return this.finalizeMerged(ctx, false);
  }

  /** prepare が escalate_wait を返した場合に、最新状態を再確認したうえで Wait 退避する（待機中に Gate 2 が合格済みの場合は直接マージへ進む）。 */
  private async applyEscalation(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const reason = prepared.escalationReason?.getValue();
    if (!reason) return this.resultOrFail(prepared);
    const latest = await this.reloadLatest(ctx);
    if (this.isStale(latest)) return this.staleResult(ctx);
    const initialPromo = this.prMergeLogic.evaluateReleasePromotion({
      issueNumber:
        ctx.linkedIssue?.issueNumber ??
        new IssueNumber(ctx.pullRequest.pullRequestNumber.getValue()),
      prState: ctx.prState,
      prLabels: ctx.pullRequest.labels,
      linkedIssueLabels: ctx.linkedIssue?.labels,
      aiLabel: ctx.config.aiLabel,
      headCiState: ctx.headCiState ?? null,
      locale: ctx.config.locale.getValue(),
    });
    // prepare 時点で既に昇格条件を満たしていた場合（競合解消不可・autoRebase 無効等での hold）は直接マージへバイパスしない。
    if (
      !initialPromo.shouldPromote.getValue() &&
      (latest?.prLabels !== undefined ||
        latest?.headCiState !== undefined ||
        ctx.headCiState !== undefined)
    ) {
      const effectiveLabels = latest?.prLabels ?? ctx.pullRequest.labels,
        linked = latest?.linkedIssue ?? ctx.linkedIssue,
        effectiveCiState =
          latest?.headCiState !== undefined
            ? latest.headCiState
            : (ctx.headCiState ?? null),
        promo = this.prMergeLogic.evaluateReleasePromotion({
          issueNumber:
            linked?.issueNumber ??
            new IssueNumber(ctx.pullRequest.pullRequestNumber.getValue()),
          prState: latest?.prState ?? ctx.prState,
          prLabels: effectiveLabels,
          linkedIssueLabels: linked?.labels,
          aiLabel: ctx.config.aiLabel,
          headCiState: effectiveCiState,
          locale: ctx.config.locale.getValue(),
        });
      if (promo.shouldPromote.getValue()) {
        return this.applyDirect({
          ...ctx,
          pullRequest: { ...ctx.pullRequest, labels: effectiveLabels },
        });
      }
      if (!promo.escalateToWait.getValue()) {
        const locale = ctx.config.locale.getValue(),
          m = getMessages(locale),
          holdBody = m.promoteHoldWaitReason(
            ctx.pullRequest.pullRequestNumber.getValue(),
            promo.reason.getValue() || reason,
            m.runLogSuffix(optStr(ctx.runUrl)),
          );
        if (linked) {
          await this.issuePresenter.postComment(
            ctx.pullRequest.repository,
            linked.issueNumber,
            holdBody,
          );
        } else {
          await this.prPresenter.postComment?.(
            ctx.pullRequest.repository,
            ctx.pullRequest.pullRequestNumber,
            holdBody,
          );
        }
        return ok(ErrorCode.Success, {
          outcome: PromoteReleaseOutcomeVo.Skipped,
          rebased: new FlagVo(false),
          explicitlyClosedIssue: new FlagVo(false),
          advancedParent: new FlagVo(false),
        });
      }
      return this.escalateWait(ctx, promo.reason.getValue() || reason);
    }
    return this.escalateWait(ctx, reason);
  }

  private resultOrFail(
    prepared: PromoteReleasePrepareDto,
  ): LogicResult<PromoteReleaseResultDto> {
    return prepared.result
      ? ok(ErrorCode.Success, prepared.result)
      : fail(ErrorCode.ValidationError, "prepare is not ready.");
  }

  /** 検証（パッチ適用検証・品質ゲート・guardrails）に通った場合のみ push / merge する。 */
  async apply(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    if (prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.ReadyDirect))
      return this.applyDirect(ctx);
    if (prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.EscalatedWait))
      return this.applyEscalation(ctx, prepared);
    if (
      !prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.Ready) ||
      !prepared.expectedRemote
    )
      return this.resultOrFail(prepared);
    const { pullRequest: pr, linkedIssue, config } = ctx,
      m = getMessages(config.locale.getValue()),
      baseRef = pr.baseBranch.getValue(),
      cwd = optStr(ctx.cwd),
      artifactDir = optStr(ctx.artifactDir),
      rebaseClean = prepared.rebaseClean.getValue();
    // Apply は書き込みトークンを持つため、リポジトリコードを実行しうる非 artifact 経路は非破壊で拒否する。
    if (!artifactDir)
      return fail(
        ErrorCode.ValidationError,
        "apply requires a verified patch artifact; non-artifact apply is rejected.",
      );
    try {
      if (!this.publisher) throw new Error("IGitPublisher is not available.");
      const latest = await this.reloadLatest(ctx);
      if (this.isStale(latest)) return this.staleResult(ctx);
      if (latest) {
        if (latest.headSha && !latest.headSha.equals(prepared.expectedRemote))
          return this.staleResult(ctx);
        // 承認対象コミットと prepare 時点の PR ヘッドが一致しなければ自動マージを見送る。
        if (!latest.approvedCommitId?.equals(prepared.expectedRemote))
          return this.skipApprovedShaMismatch(ctx, latest.approvedCommitId);
      }
      const author = this.commitAuthorOf(ctx);
      this.abortRebase(ctx);
      this.shell.run(
        `git config user.name ${shellQuote(author.name.getValue())} && git config user.email ${shellQuote(author.email.getValue())}`,
        { cwd },
      );
      if (!patch || !prepared.baseSha)
        throw new Error("Rebased patch artifact is missing.");
      if (this.patchVerifier && ctx.thinkResult) {
        const verified = this.patchVerifier.verify({
          expectedBaseSha: prepared.baseSha,
          artifact: patch,
          thinkResult: ctx.thinkResult,
          guardrails: config.guardrails,
        });
        if (!verified.success)
          throw new Error(verified.message ?? "Patch verification failed.");
        if (
          !verified.data?.thinkResult.status.equals(ThinkResultStatusVo.Success)
        )
          throw new Error("Think stage did not complete with success status.");
      }
      this.workspace.fetchBase(pr.baseBranch, { cwd });
      if (this.workspace.checkoutCommit) {
        this.workspace.checkoutCommit(prepared.baseSha, pr.headBranch, {
          cwd,
        });
      } else {
        this.workspace.checkoutBranch(pr.baseBranch, pr.headBranch, "base", {
          cwd,
        });
      }
      this.publisher.applyVerified(patch, prepared.baseSha, {
        cwd,
        author,
        message: rebaseClean
          ? `chore: rebase #${pr.pullRequestNumber.getValue()} onto ${baseRef}`
          : `fix: resolve merge conflicts with ${baseRef} on #${pr.pullRequestNumber.getValue()}`,
      });
      const gr = this.diffGuardrailLogic.evaluate({
        numstatOutput: this.workspace.numstatAgainst(pr.baseBranch, {
          cwd,
        }),
        rawDiffOutput: this.workspace.diffAgainst(
          pr.baseBranch,
          Number.POSITIVE_INFINITY,
          { cwd },
        ),
        guardrails: config.guardrails,
      });
      if (!gr.passed.getValue())
        throw new Error(
          `Post-rebase diff violated guardrails: ${gr.violations.map((v) => v.getValue()).join("; ")}`,
        );
      try {
        this.publisher.push(pr.headBranch, prepared.expectedRemote, { cwd });
      } catch (pushErr) {
        // lease 不一致（他者による更新）は現在状態を維持して非破壊終了する。
        if (/stale info|force-with-lease|\[rejected\]/i.test(String(pushErr)))
          return this.staleResult(ctx);
        throw pushErr;
      }
      const newHeadSha = this.workspace.headSha({ cwd });
      await this.prPresenter.squashMerge(
        pr.repository,
        pr.pullRequestNumber,
        undefined,
        newHeadSha,
      );
      if (linkedIssue)
        await this.issuePresenter.postComment(
          pr.repository,
          linkedIssue.issueNumber,
          m.promoteAutoRebaseMergedComment(
            pr.pullRequestNumber.getValue(),
            baseRef,
          ),
        );
      return this.finalizeMerged(ctx, true);
    } catch (err) {
      this.abortRebase(ctx);
      return this.failWithWait(ctx, prepared, err);
    }
  }

  async failThink(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    const msg = reason instanceof TextVo ? reason.getValue() : reason;
    return this.failWithWait(ctx, prepared, new Error(msg));
  }

  /** 互換パス: prepare → think → apply を直列実行し従来と同一の結果を返す。 */
  async handle(
    ctx: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>> {
    return this.finishPrepared(ctx, await this.prepareLegacy(ctx));
  }
}
