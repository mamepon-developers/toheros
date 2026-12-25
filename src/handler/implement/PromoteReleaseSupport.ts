import { inject, injectable } from "inversify";
import type {
  PromoteReleaseLatestStateDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import type { IShellExecutor } from "../../../core/entities/utility/index.ts";
import {
  FlagVo,
  GitAuthorVo,
  ItemStateVo,
  type KanbanStatus,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  TextVo,
  TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type {
  AnyPromoteContext,
  IPromoteReleaseSupport,
  PromoteEscalateWaitFn,
} from "../interfaces/IPromoteReleaseSupport.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

/** PromoteReleaseHandler の共通ヘルパー（状態判定・結果組み立て）。 */
@injectable()
export class PromoteReleaseSupport implements IPromoteReleaseSupport {
  constructor(
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.BranchLogic)
    private readonly branchLogic: IBranchLogic,
  ) {}

  targetStatus(
    from?: KanbanStatus | null,
    isProjectIntegration = false,
  ): ReturnType<IStateTransitionLogic["resolveTargetStatus"]> {
    if (!this.stateTransition) {
      throw new AppError(
        ErrorCode.InternalError,
        "IStateTransitionLogic is required.",
      );
    }
    const groupFrom = from?.isGroup()
      ? from
      : isProjectIntegration
        ? this.stateTransition
            .getRulesForStage("approve-release")
            .flatMap((r) => r.from)
            .find((s) => s.isGroup())
        : undefined;
    return this.stateTransition.resolveTargetStatus(
      "approve-release",
      groupFrom,
      new TransitionEventVo("pull_request_review.submitted"),
    );
  }

  failureStatus(): ReturnType<IStateTransitionLogic["resolveFailureStatus"]> {
    if (!this.stateTransition) {
      throw new AppError(
        ErrorCode.InternalError,
        "IStateTransitionLogic is required.",
      );
    }
    return this.stateTransition.resolveFailureStatus("approve-release");
  }

  /** 親 Project 統合 PR（`branches.projectBase` -> ベースブランチ）か判定する。 */
  isProjectIntegrationPr(ctx: AnyPromoteContext): boolean {
    const { pullRequest: pr, config } = ctx,
      tagPattern = config.branches?.tag,
      head = pr.headBranch.getValue();
    if (tagPattern?.extractVersion(head) !== null && tagPattern !== undefined)
      return false;
    const projectPattern = config.branches?.projectBase?.getValue();
    if (!projectPattern) return false;
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      `^${projectPattern.split("{{ISSUE_NUMBER}}").map(esc).join("\\d+")}$`,
    ).test(head);
  }

  /**
   * Policy 4: 既に人間が手動マージした非デフォルトブランチ向け PR
   * （単体 PR -> tag / 子 PR -> projectBase / 親統合 PR -> tag）か判定する。
   */
  isMergedNonDefaultBranchPr(
    ctx: AnyPromoteContext,
    latest?: PromoteReleaseLatestStateDto | null,
  ): boolean {
    const { pullRequest: pr, config } = ctx,
      tagPattern = config.branches?.tag,
      base = pr.baseBranch.getValue(),
      def = ctx.defaultBranch.getValue();
    if (!base || base === def) return false;
    if (
      tagPattern &&
      tagPattern.extractVersion(pr.headBranch.getValue()) !== null
    )
      return false;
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
   * 既に人間が手動マージした親 Project 統合 PR（feature/base-issue-* -> feature/tag-<x.y.z>）か判定する。
   */
  isMergedProjectIntegrationOnTag(
    ctx: AnyPromoteContext,
    latest?: PromoteReleaseLatestStateDto | null,
  ): boolean {
    const { pullRequest: pr, config } = ctx,
      tagPattern = config.branches?.tag,
      base = pr.baseBranch.getValue();
    if (!tagPattern?.extractVersion(base) || !this.isProjectIntegrationPr(ctx))
      return false;
    return this.isMergedNonDefaultBranchPr(ctx, latest);
  }

  unwrap(r: LogicResult<PromoteReleaseResultDto>): PromoteReleaseResultDto {
    return (
      (r.success ? r.data : undefined) ?? {
        outcome: PromoteReleaseOutcomeVo.EscalatedWait,
        rebased: new FlagVo(false),
        explicitlyClosedIssue: new FlagVo(false),
        advancedParent: new FlagVo(false),
      }
    );
  }

  commitAuthorOf(ctx: AnyPromoteContext): GitAuthorVo {
    return ctx.commitAuthor ?? GitAuthorVo.DEFAULT_BOT;
  }

  abortRebase(ctx: AnyPromoteContext): void {
    try {
      this.shell.run("git rebase --abort", { cwd: optStr(ctx.cwd) });
    } catch {
      /* ignore */
    }
  }

  withDirectError(prepared: PromoteReleasePrepareDto, msg: string): string {
    const directErr = prepared.directMergeError.getValue();
    return directErr ? `${msg} (direct merge error: ${directErr})` : msg;
  }

  async failWithWait(
    ctx: AnyPromoteContext,
    prepared: PromoteReleasePrepareDto,
    err: unknown,
    escalateWait: PromoteEscalateWaitFn,
  ): Promise<LogicResult<never>> {
    const msg = err instanceof Error ? err.message : String(err),
      code =
        err instanceof AppError ? err.code : ErrorCode.ExternalServiceError;
    await escalateWait(ctx, this.withDirectError(prepared, msg));
    return fail(code, msg);
  }

  terminal(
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
  async hold(
    ctx: AnyPromoteContext,
    reason: string,
    readOnly: boolean,
    escalateWait: PromoteEscalateWaitFn,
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
    return this.terminal(this.unwrap(await escalateWait(ctx, reason)), extra);
  }

  keysOf(ctx: AnyPromoteContext) {
    if (!this.stateTransition) {
      throw new AppError(
        ErrorCode.InternalError,
        "IStateTransitionLogic is required.",
      );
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
}
