import { inject, injectable } from "inversify";
import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  CrossRepoParentTargetDto,
  EvaluateGateThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import { type ILogger, Logger } from "../../../core/entities/utility/index.ts";
import {
  TextVo,
  TRANSITION_EVENT_VALUES,
  type TransitionEventValue,
  TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IAdvanceParentProjectHandler } from "../../handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IAutoMergeGate3Handler } from "../../handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IDecomposeProjectHandler } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IEvaluateGateHandler } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type { IImplementDecideHandler } from "../../handler/interfaces/IImplementDecideHandler.ts";
import type { IImplementHandler } from "../../handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { IResolveCacheHandler } from "../../handler/interfaces/IResolveCacheHandler.ts";
import type { IReviseDecideHandler } from "../../handler/interfaces/IReviseDecideHandler.ts";
import type { IRevisePrHandler } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { ISyncKanbanHandler } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { ITokenScopeHandler } from "../../handler/interfaces/ITokenScopeHandler.ts";
import type { IWriteSpecHandler } from "../../handler/interfaces/IWriteSpecHandler.ts";
import type { IActionOutputPresenter } from "../../presenter/interfaces/IActionOutputPresenter.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type { IWorkflowContextLoader } from "../interfaces/IWorkflowContextLoader.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
  type WorkflowStageName,
} from "../interfaces/IWorkflowRouter.ts";
import { STAGE_HANDLER_REQUIREMENTS } from "./StageHandlerRequirements.ts";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const toOutputStr = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v || null;
  if (typeof v === "number") return String(v);
  if (
    typeof v === "object" &&
    "getValue" in v &&
    typeof (v as { getValue: unknown }).getValue === "function"
  ) {
    const inner = (v as { getValue: () => unknown }).getValue();
    if (inner === null || inner === undefined) return null;
    const str = String(inner);
    return str || null;
  }
  return null;
};

const extractIssueFromBranch = (
  config: AiLoopConfigDto | undefined,
  branch: string,
): number | null => {
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = config
    ? [
        config.branches.issue.getValue(),
        config.branches.childIssue.getValue(),
        config.branches.projectBase.getValue(),
      ]
    : [];
  for (const pattern of [...patterns, "ai/issue-{{ISSUE_NUMBER}}"]) {
    const m = new RegExp(
      `^${pattern.split("{{ISSUE_NUMBER}}").map(esc).join("(\\d+)")}$`,
    ).exec(branch);
    const n = Number(m?.[1]);
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return null;
};

const resolvePrepareLockKey = (
  ctx: unknown,
  rawLockKey: unknown,
): string | null => {
  const candidate = toOutputStr(rawLockKey);
  if (candidate?.startsWith("toheros-")) return candidate;
  if (isObj(ctx)) {
    const issue = ctx.issue;
    if (isObj(issue)) {
      const slug = toOutputStr(issue.repository),
        num = toOutputStr(issue.issueNumber);
      if (slug && num) return `toheros-${slug}-issue-${num}`;
    }
    const pr = ctx.pullRequest;
    if (isObj(pr)) {
      const slug = toOutputStr(pr.repository),
        prNum = toOutputStr(pr.pullRequestNumber),
        linked = isObj(ctx.linkedIssue) ? ctx.linkedIssue : null,
        headBranch = toOutputStr(pr.headBranch) ?? "",
        cfg = isObj(ctx.config)
          ? (ctx.config as unknown as AiLoopConfigDto)
          : undefined,
        branchIssue = headBranch
          ? extractIssueFromBranch(cfg, headBranch)
          : null,
        issueNum =
          toOutputStr(linked?.issueNumber) ??
          toOutputStr(pr.linkedIssueNumber) ??
          (branchIssue ? String(branchIssue) : null);
      if (slug && issueNum) return `toheros-${slug}-issue-${issueNum}`;
      if (slug && prNum) return `toheros-${slug}-pr-${prNum}`;
    }
  }
  return candidate;
};

type ParentAdvanceBearer = {
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  readonly loadParentAdvanceContext?: () => Promise<AdvanceParentProjectContextDto | null>;
  readonly loadCrossRepoParentTarget?: () => Promise<CrossRepoParentTargetDto | null>;
};

/** Handler コンテキストから親統合リゾルバを切り離し、ジョブ出力 `parent-issue-number` / Cross-Repo 親解決用関数を返す。 */
const detachInProcessParentAdvance = <T>(
  ctx: T,
): {
  readonly context: T;
  readonly hasParentResolver: boolean;
  readonly resolveParentIssueNumber: () => Promise<string | null>;
  readonly resolveCrossRepoParentTarget: () => Promise<CrossRepoParentTargetDto | null>;
} => {
  if (!isObj(ctx)) {
    return {
      context: ctx,
      hasParentResolver: false,
      resolveParentIssueNumber: async () => null,
      resolveCrossRepoParentTarget: async () => null,
    };
  }
  const bearer = ctx as unknown as ParentAdvanceBearer;
  const origCtx = bearer.parentAdvanceContext;
  const origLoader = bearer.loadParentAdvanceContext;
  const origCrossLoader = bearer.loadCrossRepoParentTarget;
  const hasParentResolver =
    origCtx !== undefined || typeof origLoader === "function";
  const hasCrossResolver = typeof origCrossLoader === "function";
  if (!hasParentResolver && !hasCrossResolver) {
    return {
      context: ctx,
      hasParentResolver: false,
      resolveParentIssueNumber: async () => null,
      resolveCrossRepoParentTarget: async () => null,
    };
  }
  const clean = {
    ...(ctx as Record<string, unknown>),
    parentAdvanceContext: null,
    loadParentAdvanceContext: undefined,
    loadCrossRepoParentTarget: undefined,
  } as unknown as T;
  return {
    context: clean,
    hasParentResolver,
    resolveParentIssueNumber: async () => {
      const adv =
        origCtx ??
        (typeof origLoader === "function" ? await origLoader() : null);
      return toOutputStr(adv?.hierarchy?.parent.issueNumber);
    },
    resolveCrossRepoParentTarget: async () =>
      typeof origCrossLoader === "function" ? await origCrossLoader() : null,
  };
};

const isUntrustedReviewError = (err: unknown): string | null => {
  const msg = err instanceof Error ? err.message : String(err);
  return /^Ignored review by untrusted author /.test(msg) ? msg : null;
};

const isWorkflowStage = (stage: string): stage is WorkflowStageName =>
  Object.hasOwn(STAGE_HANDLER_REQUIREMENTS, stage);

const formatHandlerInterfaceName = (token: symbol): string =>
  `I${(token.description ?? String(token)).replace(/^DI\./, "")}`;

@injectable()
export class WorkflowRouter implements IWorkflowRouter {
  private readonly handlersByToken: ReadonlyMap<symbol, unknown>;

  constructor(
    @inject(DI_TYPES.WorkflowContextLoader)
    private readonly loader: IWorkflowContextLoader,
    @inject(DI_TYPES.SyncKanbanHandler)
    private readonly syncKanban: ISyncKanbanHandler,
    @inject(DI_TYPES.ResolveCacheHandler)
    private readonly resolveCache: IResolveCacheHandler,
    @inject(DI_TYPES.DecomposeProjectHandler)
    private readonly decomposeProject: IDecomposeProjectHandler,
    @inject(DI_TYPES.WriteSpecHandler)
    private readonly writeSpec: IWriteSpecHandler,
    @inject(DI_TYPES.ImplementHandler)
    private readonly implement: IImplementHandler,
    @inject(DI_TYPES.EvaluateGateHandler)
    private readonly evaluateGate: IEvaluateGateHandler,
    @inject(DI_TYPES.RevisePrHandler)
    private readonly revisePr: IRevisePrHandler,
    @inject(DI_TYPES.PromoteReleaseHandler)
    private readonly promoteRelease: IPromoteReleaseHandler,
    @inject(DI_TYPES.AutoMergeGate3Handler)
    private readonly autoMergeGate3: IAutoMergeGate3Handler,
    @inject(DI_TYPES.DeployAndDiscoverHandler)
    private readonly deployAndDiscover: IDeployAndDiscoverHandler,
    @inject(DI_TYPES.ActionOutputPresenter)
    private readonly actionOutputs: IActionOutputPresenter,
    @inject(DI_TYPES.GitWorkspace)
    private readonly git: IGitWorkspace | undefined,
    @inject(DI_TYPES.AdvanceParentProjectHandler)
    private readonly advanceParent: IAdvanceParentProjectHandler,
    @inject(DI_TYPES.ProcessEnv)
    private readonly env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.ImplementDecideHandler)
    private readonly implementDecide: IImplementDecideHandler,
    @inject(DI_TYPES.ReviseDecideHandler)
    private readonly reviseDecide: IReviseDecideHandler,
    @inject(DI_TYPES.TokenScopeHandler)
    private readonly tokenScope: ITokenScopeHandler,
    @inject(DI_TYPES.RouterRequiredStages)
    requiredStages: readonly WorkflowStageName[] = WORKFLOW_STAGES,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
  ) {
    this.handlersByToken = new Map<symbol, unknown>([
      [DI_TYPES.SyncKanbanHandler, this.syncKanban],
      [DI_TYPES.ResolveCacheHandler, this.resolveCache],
      [DI_TYPES.TokenScopeHandler, this.tokenScope],
      [DI_TYPES.AdvanceParentProjectHandler, this.advanceParent],
      [DI_TYPES.DecomposeProjectHandler, this.decomposeProject],
      [DI_TYPES.WriteSpecHandler, this.writeSpec],
      [DI_TYPES.ImplementHandler, this.implement],
      [DI_TYPES.ImplementDecideHandler, this.implementDecide],
      [DI_TYPES.EvaluateGateHandler, this.evaluateGate],
      [DI_TYPES.RevisePrHandler, this.revisePr],
      [DI_TYPES.ReviseDecideHandler, this.reviseDecide],
      [DI_TYPES.PromoteReleaseHandler, this.promoteRelease],
      [DI_TYPES.AutoMergeGate3Handler, this.autoMergeGate3],
      [DI_TYPES.DeployAndDiscoverHandler, this.deployAndDiscover],
    ]);
    this.assertRequiredStageHandlers(requiredStages);
  }
  private findMissingHandlerToken(stage: WorkflowStageName): symbol | null {
    for (const token of STAGE_HANDLER_REQUIREMENTS[stage]) {
      if (!this.handlersByToken.get(token)) return token;
    }
    return null;
  }
  private assertRequiredStageHandlers(
    stages: readonly WorkflowStageName[],
  ): void {
    for (const stage of stages) {
      const missing = this.findMissingHandlerToken(stage);
      if (missing) {
        throw new Error(
          `${formatHandlerInterfaceName(missing)} is not bound in this container (required for stage "${stage}").`,
        );
      }
    }
  }
  /** 外部ユーザーのレビューで起動された場合は何もせず正常終了する（多層防御: ワークフローの if: 条件と併用）。 */
  private skipUntrusted(
    stage: string,
    reason: string,
  ): LogicResult<{ outcome: "skipped_untrusted"; reason: string }> {
    this.logger.warn(`[${stage}] ${reason}`);
    return ok(ErrorCode.Success, { outcome: "skipped_untrusted", reason });
  }
  private writeNonEmptyOutputs(
    entries: Readonly<Record<string, string | null | undefined>>,
  ): void {
    const filtered: Record<string, string> = {};
    let count = 0;
    for (const [k, v] of Object.entries(entries)) {
      if (typeof v === "string" && v.length > 0) {
        filtered[k] = v;
        count += 1;
      }
    }
    if (count > 0) this.actionOutputs.writeOutputs(filtered);
  }
  private resolveTransitionEvent(): TransitionEventVo {
    const allowed = TRANSITION_EVENT_VALUES as readonly string[];
    const explicit = (this.env.STAGE_TRANSITION_EVENT ?? "").trim();
    if (allowed.includes(explicit)) {
      return new TransitionEventVo(explicit as TransitionEventValue);
    }
    const evName = (this.env.STAGE_EVENT_NAME ?? "").trim();
    const evAction = (this.env.STAGE_EVENT_ACTION ?? "").trim();
    if (evName && evAction && allowed.includes(`${evName}.${evAction}`)) {
      return new TransitionEventVo(
        `${evName}.${evAction}` as TransitionEventValue,
      );
    }
    if (evName && allowed.includes(evName)) {
      return new TransitionEventVo(evName as TransitionEventValue);
    }
    return new TransitionEventVo("workflow_dispatch");
  }
  async run(stage: WorkflowStageName | string): Promise<LogicResult<unknown>> {
    if (!isWorkflowStage(stage)) {
      return fail(
        ErrorCode.ValidationError,
        `Unknown workflow stage: "${stage}"`,
      );
    }
    const missingHandler = this.findMissingHandlerToken(stage);
    if (missingHandler) {
      return fail(
        ErrorCode.InternalError,
        `${formatHandlerInterfaceName(missingHandler)} is not bound in this container.`,
      );
    }
    switch (stage) {
      case "sync-kanban": {
        const res = await this.syncKanban.handle(
          await this.loader.loadSyncKanbanContext(),
        );
        if (res.success && isObj(res.data)) {
          const cross = isObj(res.data.crossRepoParentTarget)
            ? res.data.crossRepoParentTarget
            : null;
          this.writeNonEmptyOutputs({
            outcome: toOutputStr(res.data.outcome),
            "parent-issue-number": toOutputStr(res.data.parentIssueNumber),
            "parent-repository": toOutputStr(res.data.parentRepository),
            "cross-parent-repository": toOutputStr(cross?.parentRepository),
            "cross-parent-issue-number": toOutputStr(cross?.parentIssueNumber),
          });
        }
        return res;
      }
      case "resolve-cache":
        return this.resolveCache.handle(
          await this.loader.loadResolveCacheContext(),
        );
      case "resolve-token-scope":
        return this.tokenScope.resolveTokenScope(
          await this.loader.loadResolveTokenScopeContext(),
        );
      case "verify-app-repos":
        return this.tokenScope.verifyAppRepos(
          await this.loader.loadVerifyAppReposContext(),
        );
      case "resolve-dispatch-scope":
        return this.tokenScope.resolveDispatchScope(
          await this.loader.loadResolveDispatchScopeContext(),
        );
      case "dispatch-cross-parent":
        return this.tokenScope.dispatchCrossParent(
          await this.loader.loadDispatchCrossParentContext(),
        );
      case "resolve-lock": {
        const targetStage = (this.env.STAGE_TARGET_STAGE ?? "").trim();
        const acc = await this.loader.resolveAcceptance({
          stage: targetStage,
          event: this.resolveTransitionEvent(),
        });
        if (isObj(acc)) {
          const outcome = toOutputStr(acc.outcome);
          if (targetStage === "review-gate" && outcome !== "skipped_untrusted")
            await this.loader.persistEvaluateGateContextBundle?.();
          this.writeNonEmptyOutputs({
            outcome,
            "lock-key": toOutputStr(acc.lockKey),
          });
        }
        return ok(ErrorCode.Success, acc);
      }
      case "advance-parent": {
        const res = await this.advanceParent.handle(
          await this.loader.loadAdvanceParentContext(),
        );
        if (res.success && isObj(res.data)) {
          this.writeNonEmptyOutputs({
            outcome:
              toOutputStr(res.data.action) ??
              toOutputStr((res.data as Record<string, unknown>).outcome),
          });
        }
        return res;
      }
      case "decompose-project":
        return this.decomposeProject.handle(
          await this.loader.loadDecomposeProjectContext(),
        );
      case "split-parent-project":
        return this.decomposeProject.splitParent(
          await this.loader.loadDecomposeProjectContext(),
        );
      case "write-spec":
        return this.writeSpec.handle(await this.loader.loadWriteSpecContext());
      case "implement-prepare": {
        const ctx = await this.loader.loadImplementContext();
        const res = await this.implement.prepare(ctx);
        if (res.success && isObj(res.data)) {
          const outcome = toOutputStr(res.data.outcome);
          if (outcome === "escalated_wait") {
            this.loader.persistDirectApplyBundle?.({
              kind: "implement",
              context: ctx,
              prepared: res.data,
            });
          }
          this.writeNonEmptyOutputs({
            outcome,
            "lock-key": resolvePrepareLockKey(ctx, res.data.lockKey),
          });
        }
        return res;
      }
      case "implement-decide": {
        const { context, prepared } =
          await this.loader.loadImplementDecideInput();
        const res = await this.implementDecide.decide(context, prepared);
        if (res.success && isObj(res.data)) {
          this.writeNonEmptyOutputs({
            outcome: toOutputStr(res.data.outcome),
          });
        }
        return res;
      }
      case "implement-think": {
        const { context, prepared } =
          await this.loader.loadImplementThinkInput();
        if (prepared.baseSha?.isValid() && this.git?.checkoutCommit) {
          this.git.checkoutCommit(
            prepared.baseSha,
            prepared.workingBranch?.getValue() ?? null,
            { cwd: context.cwd },
          );
        }
        return this.implement.think(context, prepared);
      }
      case "implement-apply": {
        const input = await this.loader.loadImplementApplyInput();
        const prepOutcome = toOutputStr(input.prepared?.outcome);
        if (!input.thought && prepOutcome !== "escalated_wait") {
          const reason = input.thinkFailedReason ?? "Think stage failed.";
          if (this.implement.failThink)
            return this.implement.failThink(
              input.context,
              input.prepared,
              reason,
            );
          return fail(ErrorCode.ExternalServiceError, reason);
        }
        const res = await this.implement.apply(
          input.context,
          input.prepared,
          input.thought as NonNullable<typeof input.thought>,
        );
        if (res.success && isObj(res.data)) {
          this.writeNonEmptyOutputs({
            outcome: toOutputStr(res.data.outcome),
          });
        }
        return res;
      }
      case "evaluate-gate-think": {
        const context = await this.loader.loadEvaluateGateThinkInput();
        const pr = context?.pullRequest;
        if (pr?.headSha?.isValid() && this.git?.checkoutCommit) {
          this.git.checkoutCommit(pr.headSha, pr.headBranch.getValue(), {
            cwd: context.cwd,
          });
        }
        const canUseLocalBase =
          Boolean(pr?.baseBranch) &&
          (context.numstatOutput === undefined ||
            context.rawDiffOutput === undefined) &&
          this.git?.remoteBranchSha?.(pr.baseBranch, { cwd: context.cwd }) !==
            null &&
          this.git?.remoteBranchSha !== undefined;
        const thinkContext =
          canUseLocalBase && pr && this.git
            ? {
                ...context,
                numstatOutput:
                  context.numstatOutput ??
                  new TextVo(
                    this.git.numstatAgainst(pr.baseBranch, {
                      cwd: context.cwd,
                    }),
                  ),
                rawDiffOutput:
                  context.rawDiffOutput ??
                  new TextVo(
                    this.git.diffAgainst(
                      pr.baseBranch,
                      Number.POSITIVE_INFINITY,
                      { cwd: context.cwd },
                    ),
                  ),
              }
            : context;
        const res = await this.evaluateGate.think(thinkContext);
        if (res.success && isObj(res.data) && "verdict" in res.data) {
          this.loader.persistEvaluateGateThinkResult?.(
            res.data as unknown as EvaluateGateThinkResultDto,
          );
          this.writeNonEmptyOutputs({
            outcome: "evaluated",
            verdict: toOutputStr(res.data.verdict),
          });
        } else if (res.success && res.data === null) {
          this.writeNonEmptyOutputs({ outcome: "skipped" });
        }
        return res;
      }
      case "evaluate-gate-apply": {
        const { context, artifact } =
          await this.loader.loadEvaluateGateApplyInput();
        const res = await this.evaluateGate.apply(context, artifact);
        if (res.success && isObj(res.data)) {
          this.writeNonEmptyOutputs({
            outcome: toOutputStr(res.data.outcome),
          });
        }
        return res;
      }
      case "revise-pr-prepare": {
        let ctx: Awaited<
          ReturnType<IWorkflowContextLoader["loadRevisePrContext"]>
        >;
        try {
          ctx = await this.loader.loadRevisePrContext();
        } catch (err) {
          const untrusted = isUntrustedReviewError(err);
          if (untrusted) {
            this.writeNonEmptyOutputs({ outcome: "skipped_untrusted" });
            return this.skipUntrusted(stage, untrusted);
          }
          throw err;
        }
        const res = await this.revisePr.prepare(ctx);
        if (res.success && isObj(res.data)) {
          const outcome = toOutputStr(res.data.outcome);
          if (outcome === "escalated_wait") {
            this.loader.persistDirectApplyBundle?.({
              kind: "revise-pr",
              context: ctx,
              prepared: res.data,
            });
          }
          this.writeNonEmptyOutputs({
            outcome,
            "lock-key": resolvePrepareLockKey(ctx, res.data.lockKey),
          });
        }
        return res;
      }
      case "revise-pr-decide": {
        let input: Awaited<
          ReturnType<IWorkflowContextLoader["loadReviseDecideInput"]>
        >;
        try {
          input = await this.loader.loadReviseDecideInput();
        } catch (err) {
          const untrusted = isUntrustedReviewError(err);
          if (untrusted) {
            this.writeNonEmptyOutputs({ outcome: "skipped_untrusted" });
            return this.skipUntrusted(stage, untrusted);
          }
          throw err;
        }
        const res = await this.reviseDecide.decide(
          input.context,
          input.prepared,
        );
        if (res.success && isObj(res.data)) {
          this.writeNonEmptyOutputs({
            outcome: toOutputStr(res.data.outcome),
          });
        }
        return res;
      }
      case "revise-pr-think": {
        const { context, prepared } =
          await this.loader.loadRevisePrThinkInput();
        if (prepared.expectedRemote?.isValid() && this.git?.checkoutCommit) {
          this.git.checkoutCommit(
            prepared.expectedRemote,
            context.pullRequest.headBranch.getValue(),
            { cwd: context.cwd },
          );
        }
        return this.revisePr.think(context, prepared);
      }
      case "revise-pr-apply": {
        const input = await this.loader.loadRevisePrApplyInput();
        const prepOutcome = toOutputStr(input.prepared?.outcome);
        if (!input.patch && prepOutcome !== "escalated_wait") {
          const reason = input.thinkFailedReason ?? "Think stage failed.";
          if (this.revisePr.failThink)
            return this.revisePr.failThink(input.context, reason);
          return fail(ErrorCode.ExternalServiceError, reason);
        }
        const res = await this.revisePr.apply(
          input.context,
          input.prepared,
          input.patch as NonNullable<typeof input.patch>,
        );
        if (res.success && isObj(res.data)) {
          this.writeNonEmptyOutputs({
            outcome: toOutputStr(res.data.outcome),
          });
        }
        return res;
      }
      case "promote-release-prepare": {
        let ctx: Awaited<
          ReturnType<IWorkflowContextLoader["loadPromoteReleaseContext"]>
        >;
        try {
          ctx = await this.loader.loadPromoteReleaseContext();
        } catch (err) {
          const untrusted = isUntrustedReviewError(err);
          if (untrusted) {
            this.writeNonEmptyOutputs({ outcome: "skipped_untrusted" });
            return this.skipUntrusted(stage, untrusted);
          }
          throw err;
        }
        const res = await this.promoteRelease.prepare(ctx);
        if (res.success && isObj(res.data)) {
          const outcome = toOutputStr(res.data.outcome);
          if (outcome === "ready_direct" || outcome === "escalated_wait") {
            this.loader.persistDirectApplyBundle?.({
              kind: "promote-release",
              context: ctx,
              prepared: res.data,
            });
          }
          this.writeNonEmptyOutputs({
            outcome,
            "lock-key": resolvePrepareLockKey(ctx, res.data.lockKey),
          });
        }
        return res;
      }
      case "promote-release-think": {
        const { context, prepared } =
          await this.loader.loadPromoteReleaseThinkInput();
        return this.promoteRelease.think(context, prepared);
      }
      case "promote-release-apply": {
        const input = await this.loader.loadPromoteReleaseApplyInput();
        const prepOutcome = toOutputStr(input.prepared?.outcome);
        const directBypass =
          prepOutcome === "ready_direct" || prepOutcome === "escalated_wait";
        const {
          context,
          hasParentResolver,
          resolveParentIssueNumber,
          resolveCrossRepoParentTarget,
        } = detachInProcessParentAdvance(input.context);
        if (!input.patch && !directBypass) {
          const reason = input.thinkFailedReason ?? "Think stage failed.";
          if (this.promoteRelease.failThink)
            return this.promoteRelease.failThink(
              context,
              input.prepared,
              reason,
            );
          return fail(ErrorCode.ExternalServiceError, reason);
        }
        const res = await this.promoteRelease.apply(
          context,
          input.prepared,
          input.patch,
        );
        if (res.success && isObj(res.data)) {
          const outcome = toOutputStr(res.data.outcome);
          const parentIssueNumber = hasParentResolver
            ? outcome === "merged"
              ? await resolveParentIssueNumber()
              : null
            : toOutputStr(res.data.parentIssueNumber);
          const crossParent =
            outcome === "merged" && !parentIssueNumber
              ? await resolveCrossRepoParentTarget()
              : null;
          this.writeNonEmptyOutputs({
            outcome,
            "parent-issue-number": parentIssueNumber,
            "cross-parent-repository": toOutputStr(
              crossParent?.parentRepository,
            ),
            "cross-parent-issue-number": toOutputStr(
              crossParent?.parentIssueNumber,
            ),
          });
        }
        return res;
      }
      case "auto-merge-gate3": {
        const rejected = await this.loader.rejectUntrustedLabelTrigger();
        if (rejected) {
          this.writeNonEmptyOutputs({ outcome: "skipped_untrusted" });
          return this.skipUntrusted(stage, rejected);
        }
        const rawCtx = await this.loader.loadAutoMergeGate3Context();
        const {
          context,
          hasParentResolver,
          resolveParentIssueNumber,
          resolveCrossRepoParentTarget,
        } = detachInProcessParentAdvance(rawCtx);
        const res = await this.autoMergeGate3.handle(context);
        if (res.success && isObj(res.data)) {
          const outcome = toOutputStr(res.data.outcome);
          const fallbackParent =
            toOutputStr(
              (res.data as Record<string, unknown>).parentIssueNumber,
            ) ??
            (isObj(res.data.release)
              ? toOutputStr(res.data.release.parentIssueNumber)
              : null);
          const parentIssueNumber = hasParentResolver
            ? outcome === "merged"
              ? await resolveParentIssueNumber()
              : null
            : fallbackParent;
          const crossParent =
            outcome === "merged" && !parentIssueNumber
              ? await resolveCrossRepoParentTarget()
              : null;
          this.writeNonEmptyOutputs({
            outcome,
            "parent-issue-number": parentIssueNumber,
            "cross-parent-repository": toOutputStr(
              crossParent?.parentRepository,
            ),
            "cross-parent-issue-number": toOutputStr(
              crossParent?.parentIssueNumber,
            ),
          });
        }
        return res;
      }
      case "deploy-and-discover": {
        const res = await this.deployAndDiscover.handle(
          await this.loader.loadDeployAndDiscoverContext(),
        );
        if (
          res.success &&
          isObj(res.data) &&
          Array.isArray(res.data.crossRepoParentTargets) &&
          res.data.crossRepoParentTargets.length > 0
        ) {
          const targets = res.data.crossRepoParentTargets.filter(isObj);
          const repos = targets
            .map((t) => toOutputStr(t.parentRepository))
            .filter((v): v is string => Boolean(v));
          const nums = targets
            .map((t) => toOutputStr(t.parentIssueNumber))
            .filter((v): v is string => Boolean(v));
          if (repos.length > 0 && repos.length === nums.length) {
            this.writeNonEmptyOutputs({
              "cross-parent-repository": repos.join(","),
              "cross-parent-issue-number": nums.join(","),
            });
          }
        }
        return res;
      }
      default: {
        const exhaustive: never = stage;
        return fail(
          ErrorCode.ValidationError,
          `Unknown workflow stage: "${String(exhaustive)}"`,
        );
      }
    }
  }
}
